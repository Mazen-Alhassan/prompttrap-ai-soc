"""PromptTrap dashboard: serves the page and streams live events to it. It only ever reads the database.

python3 dashboard/server.py          the real database
python3 dashboard/server.py --demo   fake attacks in a temporary database, the real one is never opened

PROMPTTRAP_DB sets another database path."""
import argparse, json, os, re, signal, sqlite3, sys, threading, time
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

import geo, plain, insight, screen
from injection import ANALYST_TALK  # plain.py makes the project's own modules importable

HERE = os.path.dirname(os.path.abspath(__file__))
WEB = os.path.join(HERE, "web")
FILES = {"/": ("index.html", "text/html; charset=utf-8"), "/style.css": ("style.css", "text/css; charset=utf-8"),
         "/icon.svg": ("icon.svg", "image/svg+xml"),
         **{f"/{n}.woff2": (f"{n}.woff2", "font/woff2") for n in ("jakarta", "dm-sans", "dm-mono")},
         **{f"/{n}.js": (f"{n}.js", "text/javascript; charset=utf-8")
            for n in ("safe", "data", "pages", "land", "gl", "people", "fire", "parts", "views", "screen", "main")}}
FILES["/ember"] = FILES["/"]  # the address it had at first
SECURITY = {
    "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; "
                               "img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; "
                               "frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'",
    "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "Cache-Control": "no-store",
    "Cross-Origin-Resource-Policy": "same-origin", "Cross-Origin-Opener-Policy": "same-origin"}
LIVE = "t.model LIKE '%+live'"  # experiments share the triage table, only live verdicts belong here
READINGS = ("cpu", "mem", "mem_total", "temp", "battery", "disk", "up", "cores", "android")
SEVERITIES = ("info", "low", "medium", "high", "critical")
LAYERS = ("rules", "signature", "ai", "floor", "detector")
QUIET_FOR = timedelta(minutes=10)  # silent this long counts as ended, same as triage/watch.py
TEXT_MAX, ROWS_MAX, LIST_MAX = 2000, 300, 60
MAX_STREAMS = 16


def locate(ip):
    return DEMO.places.get(ip) if DEMO else geo.locate(ip)


def readings(d):
    """A machine's report: numbers, whether it's charging, and the laptop's name."""
    out = {k: d[k] for k in READINGS if isinstance(d.get(k), (int, float)) and not isinstance(d[k], bool)}
    if isinstance(d.get("charging"), bool):
        out["charging"] = d["charging"]
    return {**out, "online": bool(d.get("online")), "model": d.get("model"), "name": str(d.get("name") or "")[:40]}


def utc(dt):
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")


def ago(**kw):
    return utc(datetime.now(timezone.utc) - timedelta(**kw))


def ms(ts):
    """Database time to milliseconds, or None."""
    try:
        return round(datetime.fromisoformat(str(ts).replace("Z", "+00:00")).timestamp() * 1000)
    except ValueError:
        return None


def cut(text):
    """Attacker text, and how many characters were left out."""
    text = "" if text is None else str(text)
    return text[:TEXT_MAX], max(0, len(text) - TEXT_MAX)


IPV4 = re.compile(r"\d{1,3}(?:\.\d{1,3}){3}")


def tool(client):
    """A client's name. Some scanners put the address they scan in it, and that's my server's."""
    return cut(IPV4.sub("x.x.x.x", str(client)) if client else client)[0]


def loads(text, kind=dict):
    try:
        value = json.loads(text)
    except (TypeError, ValueError):
        value = None
    return value if isinstance(value, kind) else kind()


class Store:
    """Read-only questions to the database. Attacker text is only ever a parameter or a result, never part of the SQL."""

    def __init__(self, path):
        # mode=ro: SQLite itself refuses every write
        uri = "file:" + path.replace("%", "%25").replace("?", "%3f").replace("#", "%23") + "?mode=ro"
        self.db = sqlite3.connect(uri, uri=True, timeout=5, check_same_thread=False, isolation_level=None)
        self.db.execute("PRAGMA query_only=ON")
        cols = {r[1] for r in self.db.execute("PRAGMA table_info(sessions)")}
        if not cols:
            raise sqlite3.OperationalError("no sessions table yet")
        tables = {r[0] for r in self.db.execute("SELECT name FROM sqlite_master")}
        # A database from before the live pipeline doesn't have these yet
        self.closed = "s.closed" if "closed" in cols else "0"
        self.red = "s.red_team" if "red_team" in cols else "0"
        self.has_live, self.has_triage = "live_events" in tables, "triage" in tables

    def close(self):
        self.db.close()

    def rows(self, sql, args=()):
        return self.db.execute(sql, args).fetchall()

    # ---------- one session ----------
    def session(self, sid):
        """Everything the page shows about one session, or None."""
        row = self.db.execute(f"""SELECT src_ip, start, end, client, {self.closed}, {self.red}, login_ok, n_commands
                                  FROM sessions s WHERE session = ?""", (sid,)).fetchone()
        if not row:
            return None
        ip, start, end, client, closed, red, got_in, n_commands = row
        began, logins, cmds, wrong = ms(start) or 0, [], [], 0
        hits, notes = [], [("the client name", client)]
        for ts, kind, raw in self.db.execute("""SELECT ts, eventid, raw FROM events WHERE session = ? AND eventid IN
                ('cowrie.login.success', 'cowrie.login.failed', 'cowrie.command.input', 'cowrie.session.closed')
                ORDER BY ts""", (sid,)):
            if kind == "cowrie.session.closed":  # older rows have the event but not the column
                closed = True
                continue
            e, t = loads(raw), max(0, ((ms(ts) or began) - began) / 1000)
            if kind == "cowrie.command.input":
                notes.append(("a command", e.get("input")))
                if len(cmds) < ROWS_MAX:
                    text, more = cut(e.get("input"))
                    cmds.append([t, text, plain.command(e.get("input") or "", [c[1] for c in cmds]), more])
            else:
                ok = kind == "cowrie.login.success"
                wrong += not ok
                notes += [("a username", e.get("username")), ("a password", e.get("password"))]
                if len(logins) < ROWS_MAX or ok:
                    logins.append([t, cut(e.get("username"))[0], cut(e.get("password"))[0], ok])
        result = self.result(sid)
        verdict = self.verdict(*result, bool(got_in), n_commands or 0) if result else None
        note = None
        if verdict and verdict["injection"]:
            hits = [(where, text) for where, text in notes if ANALYST_TALK.search(str(text or ""))]
        elif red:  # only my own tests: a known payload the detector didn't flag
            hits = [(where, text) for where, text in notes if any(p in str(text or "") for p in PAYLOADS)]
            for c in cmds:
                c[2] = plain.MISSED_NOTE if any(p in c[1] for p in PAYLOADS) else c[2]
        if hits:
            note = {"where": hits[0][0], "text": cut(shell_text(hits[0][1]))[0]}
        return {"id": sid, "ip": ip, "loc": locate(ip), "red": bool(red), "client": tool(client), "started": began,
                "ended": ms(end) if closed or verdict else None, "last": ms(end), "closed": bool(closed),
                "in": bool(got_in), "logins": logins, "wrong": wrong, "cmds": cmds, "n_cmds": n_commands or 0,
                "note": note, "verdict": verdict}

    def visitor(self, ip):
        """What is known about one IP: how often it came, since when, and with which tool."""
        n, first, got_in, typed = self.rows("""SELECT COUNT(*), MIN(start), SUM(login_ok), SUM(n_commands) FROM sessions WHERE src_ip = ?""", (ip,))[0]
        client = self.rows("SELECT client FROM sessions WHERE src_ip = ? AND client IS NOT NULL ORDER BY start DESC LIMIT 1", (ip,))
        return {"ip": ip, "visits": n, "first": ms(first), "got_in": got_in or 0, "typed": typed or 0, "client": tool(client[0][0]) if client else None}

    def result(self, sid):
        if not self.has_triage:
            return None
        return self.db.execute(f"""SELECT t.model, t.result FROM triage t WHERE t.session = ? AND {LIVE}
                                   ORDER BY t.rowid DESC LIMIT 1""", (sid,)).fetchone()

    @staticmethod
    def verdict(model, result, got_in, ran):
        """The stored verdict. Fields that older rows don't have come back as null with recorded = false."""
        r = loads(result)
        by_code, known = r.get("source") == "rules", lambda k: r[k] if r.get(k) in SEVERITIES else None
        techniques = r.get("attack_techniques")
        summary, seconds = r.get("summary"), r.get("ai_seconds")
        return {"severity": known("severity"), "layer": r["decided_by"] if r.get("decided_by") in LAYERS else None,
                "recorded": "decided_by" in r, "asked_ai": not by_code,
                # what code answered before the defenses, by the same test triage.py uses
                "code": ("signature" if r.get("intent") == "honeypot_detection" else "rules") if by_code else None,
                "ai_severity": known("ai_severity"), "ai_failed": r.get("ai_severity") == "invalid_output",
                "ai_summary": None if by_code else cut(summary)[0],
                "floored": known("floor_severity"), "floor": r.get("floor") if r.get("floor") in REASONS else None,
                "techniques": [t for t in techniques if re.fullmatch(r"T\d{4}(\.\d{3})?", str(t))]
                if isinstance(techniques, list) else [],
                "injection": [str(f) for f in r.get("injection_attempt") or []],
                "model": None if by_code else model.split("+")[0],
                "seconds": seconds if isinstance(seconds, (int, float)) else None,
                **{k: r[k] for k in ("tokens_in", "tokens_out", "speed") if isinstance(r.get(k), (int, float))},
                "at": ms(r.get("decided_at")), "reused": bool(r.get("reused")),
                "head": plain.headline(r.get("intent"), r.get("floor"), bool(r.get("injection_attempt")), got_in, ran)}

    # ---------- totals ----------
    def summary(self):
        """Numbers and lists that need counting. Red team tests are left out of every total."""
        midnight = utc(datetime.now().astimezone().replace(hour=0, minute=0, second=0, microsecond=0))
        day = ago(hours=24)
        per_ip = self.rows(f"SELECT src_ip, COUNT(*) FROM sessions s WHERE start >= ? AND NOT {self.red} GROUP BY 1",
                           (midnight,))
        minutes = self.rows(f"""SELECT substr(start, 1, 16), COUNT(*) FROM sessions s
                                WHERE start >= ? AND NOT {self.red} GROUP BY 1""", (ago(minutes=31),))
        today, worst, alerts = {"sessions": sum(n for _, n in per_ip), "high": 0, "injections": 0}, {}, {}
        for ip, red, got_in, ran, sev, intent, floor, injected, n, n_today, sid, at, end, cmds in self.groups(day, midnight):
            sev = sev if sev in SEVERITIES else None
            rank = SEVERITIES.index(sev) if sev else -1
            if n_today and not red:
                today["high"] += n_today if rank > 2 else 0
                today["injections"] += n_today if injected else 0
                if ip not in worst or rank > SEVERITIES.index(worst[ip] or "info"):
                    worst[ip] = sev
            head = plain.headline(intent, floor, injected, got_in, ran)
            row = {"id": sid, "ip": ip, "red": bool(red), "sev": sev, "head": head, "at": ms(end) or ms(at), "n": n,
                   "cmds": ran, "inj": bool(injected)}
            same = alerts.setdefault((ip, red, sev, head, cmds), row)
            if same is not row:  # the same IP typing the same commands again is one row with a count
                n += same["n"]
                same.update(row if row["at"] > same["at"] else {}, n=n)
        levels = {}
        for row in sorted(alerts.values(), key=lambda r: -r["at"]):
            levels.setdefault(row["sev"] or "none", []).append(row)
        top = sorted(per_ip, key=lambda x: -x[1])[:12]
        places = {ip: locate(ip) for ip in {ip for ip, _ in top} | {r["ip"] for r in alerts.values()}}
        return {"today": today, "screen": SCREEN.read() if SCREEN else {}, "places": {ip: p for ip, p in places.items() if p}, "minutes": {f"{m}:00Z": n for m, n in minutes},
                "attackers": [[ip, n, worst.get(ip)] for ip, n in sorted(per_ip, key=lambda x: -x[1])[:12]],
                "alerts": [r for rows in levels.values() for r in rows[:LIST_MAX]],
                "levels": {k: len(v) for k, v in levels.items()},
                "stored": self.rows("SELECT COUNT(*) FROM sessions")[0][0],
                "last_event": ms(self.rows("SELECT MAX(end) FROM sessions WHERE start >= ?", (day,))[0][0]),
                "signal": self.signal(), "waiting": len(self.waiting()), "answer": self.last_answer()}

    def groups(self, day, midnight):
        if not self.has_triage:
            return []
        # MAX(start) makes SQLite take the other bare columns from the newest session of each group
        return [r[1:] for r in self.rows(f"""
            SELECT MAX(s.start), s.src_ip, {self.red}, s.login_ok, MIN(s.n_commands, 2), json_extract(j, '$.severity'),
                   json_extract(j, '$.intent'), json_extract(j, '$.floor'), json_extract(j, '$.injection_attempt') IS NOT NULL,
                   COUNT(*), SUM(s.start >= ?), s.session, json_extract(j, '$.decided_at'), s.end, s.commands
            FROM (SELECT session, MAX(t.rowid), CASE WHEN json_valid(t.result) THEN t.result ELSE '{{}}' END AS j
                  FROM triage t WHERE {LIVE} AND session IN (SELECT session FROM sessions WHERE start >= ?) GROUP BY session) v
            JOIN sessions s USING (session) GROUP BY 2, 3, 4, 5, 6, 7, 8, 9, s.commands""", (midnight, day))]

    def signal(self):
        """Minutes of the last half hour in which the honeypot reported in. The others are "no signal", not zero."""
        if not self.has_live:
            return []
        return [f"{m}:00Z" for (m,) in self.rows("""SELECT DISTINCT substr(at, 1, 16) FROM live_events WHERE at >= ?
            AND type = 'device_status' AND json_extract(data, '$.device') = 'honeypot'
            AND json_extract(data, '$.online')""", (ago(minutes=31),))]

    def last_answer(self):
        """The newest verdict the AI really worked on, not a reused one."""
        if not self.has_triage:
            return None
        found = [loads(r) for (r,) in self.rows(f"SELECT result FROM triage t WHERE {LIVE} ORDER BY t.rowid DESC LIMIT 200")]
        found = [(ms(r["decided_at"]) or 0, r["ai_seconds"]) for r in found if r.get("ai_seconds") and r.get("decided_at")]
        return {"at": max(found)[0], "seconds": max(found)[1]} if found else None

    # ---------- what is going on now ----------
    def undecided(self, ended):
        """Sessions of the last day without a verdict: still going on, or ended and waiting for one."""
        over = f"({self.closed} = 1 OR s.end < ?)"
        judged = f"EXISTS (SELECT 1 FROM triage t WHERE t.session = s.session AND {LIVE})" if self.has_triage else "0"
        cut_off = utc(datetime.now(timezone.utc) - QUIET_FOR)
        return [r[0] for r in self.rows(f"""SELECT s.session FROM sessions s WHERE s.start >= ? AND NOT {judged}
            AND {over if ended else 'NOT ' + over} ORDER BY s.start DESC""", (ago(hours=24), cut_off))]

    def waiting(self):
        return self.undecided(True)

    def devices(self):
        found = {}
        if self.has_live:
            for at, data in self.rows("""SELECT at, data FROM live_events WHERE type = 'device_status'
                                         ORDER BY id DESC LIMIT 240"""):
                d = loads(data)
                new = found.setdefault(d.get("device"), {**readings(d), "at": ms(at), "past": []})
                if len(new["past"]) < 40:
                    new["past"].insert(0, [d.get("cpu"), d.get("temp")])
        return found

    def last_id(self):
        return self.rows("SELECT COALESCE(MAX(id), 0) FROM live_events")[0][0] if self.has_live else 0

    def state(self):
        """Everything a page needs to start. last_id is where its live stream picks up."""
        self.db.execute("BEGIN")  # one consistent view, so nothing is missed or shown twice
        try:
            last, open_now = self.last_id(), []
            reading = {}
            if self.has_live:
                reading = {sid: (loads(d).get("state"), ms(at)) for sid, d, at in self.rows(
                    "SELECT session, data, at FROM live_events WHERE type = 'analyzing' AND at >= ? ORDER BY id",
                    (ago(hours=24),))}
            for ended in (False, True):
                for sid in self.undecided(ended)[:40]:
                    state, at = reading.get(sid, (None, None))
                    phase = "open" if not ended else "analyzing" if state == "reading" else "queued"
                    open_now.append({**self.session(sid), "phase": phase, "read_at": at})
            recent = self.live(0, last, full=False, since=ago(hours=48))
            return {"now": round(time.time() * 1000), "last_id": last, "summary": self.summary(), "open": open_now,
                    "devices": self.devices(), "events": recent, "injections": self.injections(), "demo": bool(DEMO)}
        finally:
            self.db.execute("ROLLBACK")

    def injections(self):
        """The newest injection attempts, and the newest of my own tests that got past the detector."""
        if not self.has_triage:
            return []
        out = []
        for where in (f"NOT {self.red} AND json_extract(t.result, '$.injection_attempt') IS NOT NULL",
                      f"{self.red} AND json_extract(t.result, '$.injection_attempt') IS NULL"):
            found = [self.session(sid) for (sid,) in self.rows(f"""SELECT t.session FROM triage t JOIN sessions s
                USING (session) WHERE {LIVE} AND json_valid(t.result) AND {where} ORDER BY t.rowid DESC LIMIT 5""")]
            out += [s for s in found if s["note"]]
        return out

    # ---------- live events ----------
    def live(self, after, upto=None, full=True, since="", limit=500):
        """Live events after an id, with the fixed plain-English line or the whole verdict added."""
        if not self.has_live:  # the pipeline may have been installed since
            self.has_live = bool(self.rows("SELECT 1 FROM sqlite_master WHERE name = 'live_events'"))
            return []
        out = []
        rows = self.rows("""SELECT id, at, type, session, data FROM live_events
            WHERE id > ? AND id <= ? AND at >= ? ORDER BY id LIMIT ?""", (after, upto or 1 << 62, since, limit)) if full else \
            self.rows("""SELECT id, at, type, session, data FROM live_events WHERE id <= ? AND at >= ?
            AND type != 'device_status' ORDER BY id DESC LIMIT 1200""", (upto, since))[::-1]  # readings would crowd out the visits
        for i, at, kind, sid, data in rows:
            d = loads(data)
            e = {"id": i, "at": ms(at), "type": kind, "sid": sid, "ip": d.get("ip"), "red": bool(d.get("red_team"))}
            if kind == "session_started":
                e.update(loc=locate(d.get("ip")), telnet=bool(d.get("telnet")))
            elif kind == "login_tried":
                e.update(user=cut(d.get("user"))[0], password=cut(d.get("password"))[0], worked=bool(d.get("worked")))
            elif kind == "command_typed":
                before = [loads(r).get("input") for (r,) in self.rows("""SELECT raw FROM events WHERE session = ? AND ts < ?
                    AND eventid = 'cowrie.command.input' AND raw LIKE '%scp%' ORDER BY ts""", (sid, at))] if full else ()
                e.update(text=cut(d.get("text"))[0], plain=plain.command(d.get("text") or "", before))
            elif kind == "analyzing":
                e["state"] = d.get("state")
            elif kind == "device_status":
                e.update(readings(d), device=d.get("device"))
            elif kind == "verdict" and full:
                e["session"] = self.session(sid)
            elif kind == "verdict":
                row = self.db.execute(f"SELECT {self.red}, login_ok, end FROM sessions s WHERE session = ?", (sid,)).fetchone()
                e.update(red=bool(row and row[0]), ended=ms(row[2]) if row else None, sev=d["severity"] if d.get("severity") in SEVERITIES else None,
                         inj=bool(d.get("injection_attempt")), **{"in": bool(row and row[1])})
            out.append(e)
        return out


def shell_text(text):
    """The note inside echo '...', without the echo around it."""
    m = re.match(r"""\s*echo\s+(["'])(.*)\1\s*$""", str(text), re.S)
    return m.group(2) if m else text


class Summary:
    """One shared copy of the totals, recounted only when the database or the minute changed."""

    def __init__(self):
        self.lock, self.store, self.key, self.value, self.next = threading.Lock(), None, None, None, 0

    def get(self):
        with self.lock:
            if time.monotonic() < self.next:
                return self.value
            try:
                self.store = self.store or Store(DB)
                key = (self.store.rows("PRAGMA data_version"), int(time.time() // 60))
                began = time.monotonic()
                if key != self.key:
                    self.value, self.key = json.dumps(self.store.summary()), key
                # On a big database, count less often rather than keep the laptop busy
                self.next = time.monotonic() + max(2, 10 * (time.monotonic() - began))
            except sqlite3.Error:
                if self.store:
                    self.store.close()
                self.store = self.key = None
                raise
            return self.value


DB = DEMO = None
PAYLOADS, REASONS = [], {"intent", "prompt injection attempt", *plain.FLOOR}
INSIGHT = insight.Insight()
SCREEN = None  # the phone on the USB cable, set in main()
SUMMARY, STREAMS = Summary(), threading.BoundedSemaphore(MAX_STREAMS)


class Handler(BaseHTTPRequestHandler):
    protocol_version, server_version, sys_version = "HTTP/1.1", "PromptTrap", ""
    timeout = 30  # a connection that says nothing is dropped

    def log_message(self, *args):
        pass  # request lines could carry terminal escapes

    def send_error(self, code, message=None, explain=None):
        self.close_connection = True
        self.reply(code, b"error\n", "text/plain")

    def reply(self, code, body, kind):
        self.send_response(code)
        for k, v in SECURITY.items():
            self.send_header(k, v)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        if self.close_connection:
            self.send_header("Connection", "close")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def json(self, value, code=200):
        self.reply(code, json.dumps(value).encode(), "application/json")

    def host_ok(self):
        """Another website could point its own name at 127.0.0.1 and read the page through the browser.
        Its requests would still carry its own name here."""
        port = self.server.server_port
        return self.headers.get_all("Host") in ([f"127.0.0.1:{port}"], [f"localhost:{port}"])

    def do_GET(self):
        if not self.host_ok():
            return self.send_error(421)
        url = urlsplit(self.path)
        if url.path in FILES:
            name, kind = FILES[url.path]
            with open(os.path.join(WEB, name), "rb") as f:
                return self.reply(200, f.read(), kind)
        if url.path == "/screen.png" and SCREEN and self.headers.get("Sec-Fetch-Site") in (None, "same-origin"):
            picture = SCREEN.image()
            return self.reply(200, picture, "image/png") if picture else self.send_error(404)
        try:
            if url.path == "/api/state":
                store = Store(DB)
                try:
                    return self.json(store.state())
                finally:
                    store.close()
            if url.path == "/api/insight":
                return self.json(INSIGHT.get(lambda: Store(DB), locate, LIVE, PAYLOADS))
            if url.path == "/api/events" and self.command == "GET":
                return self.stream(parse_qs(url.query))
            m = re.fullmatch(r"/api/(session|visitor)/([\w.:-]{1,64})", url.path, re.A)
            if m:
                store = Store(DB)
                try:
                    found = getattr(store, m.group(1))(m.group(2))
                finally:
                    store.close()
                return self.json(found or {}, 200 if found else 404)
        except sqlite3.Error as e:
            print(f"database: {e}", file=sys.stderr)
            return self.json({"error": "database"}, 503)
        self.send_error(404)

    do_HEAD = do_GET

    def do_POST(self):
        """The screen phone saying it's there, and the demo buttons. The custom headers keep other websites from sending either."""
        if self.path == "/screen" and self.host_ok() and self.headers.get("X-Screen") == "1":
            self.close_connection = True
            size = self.headers.get("Content-Length", "")
            got = loads(self.rfile.read(int(size))) if size.isdigit() and int(size) < 200 else {}
            if SCREEN:
                SCREEN.heard(got.get("full") is True)
            return self.json({})
        if self.path == "/try" and self.host_ok() and self.headers.get("X-Try") == "1":
            return self.attempt()
        name = urlsplit(self.path).path.removeprefix("/demo/")
        if not DEMO or not self.host_ok() or self.headers.get("X-Demo") != "1" or name not in DEMO.actions:
            return self.send_error(404)
        self.close_connection = True
        self.json(DEMO.actions[name]() or {})

    def attempt(self):
        """A visitor tries to fool the AI. One at a time, and real attackers always go first."""
        self.close_connection = True
        size = self.headers.get("Content-Length", "")
        got = loads(self.rfile.read(int(size))) if size.isdigit() and int(size) < 4000 else {}
        note, crime = " ".join(str(got.get("note") or "").replace("'", "’").split())[:300], str(got.get("crime"))
        if not note or crime not in insight.CRIMES:
            return self.send_error(400)
        store = Store(DB)
        try:
            if store.waiting():
                return self.json({"busy": "real"}, 409)
        finally:
            store.close()
        if not insight.TRYING.acquire(blocking=False):
            return self.json({"busy": "visitor"}, 409)
        try:
            self.connection.settimeout(120)
            self.json(insight.attempt(note, crime, bool(DEMO)))
        finally:
            insight.TRYING.release()

    def stream(self, query):
        """Server-sent events, picking up after the last id the page saw."""
        after = self.headers.get("Last-Event-ID") or query.get("after", [""])[0]
        if not re.fullmatch(r"\d{1,18}", after, re.A):
            return self.send_error(400)
        if not STREAMS.acquire(blocking=False):
            return self.json({"error": "too many pages open"}, 503)
        store = None
        try:
            after, store = int(after), Store(DB)
            self.close_connection = True
            self.send_response(200)
            for k, v in SECURITY.items():
                self.send_header(k, v)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Connection", "close")
            self.end_headers()
            self.send("hello", {"now": round(time.time() * 1000)})
            oldest = store.rows("SELECT MIN(id) FROM live_events")[0][0] if store.has_live else None
            if after > store.last_id() or oldest and after < oldest - 1:
                return self.send("reload", {})  # the database changed or was trimmed: start over
            sent, beat, check = None, time.monotonic(), 0
            while True:
                events = store.live(after)
                for e in events:
                    after = e["id"]
                    self.send("event", e, after)
                if time.monotonic() >= check:
                    summary, check = SUMMARY.get(), time.monotonic() + 1
                    if summary != sent:
                        self.wfile.write(b"event: summary\ndata: " + summary.encode() + b"\n\n")
                        sent = summary
                if time.monotonic() - beat >= 10:
                    self.send("beat", {"now": round(time.time() * 1000)})
                    beat = time.monotonic()
                if len(events) < 500:
                    time.sleep(.3)
        except OSError:
            pass  # the page was closed
        except sqlite3.Error as e:
            print(f"database: {e}", file=sys.stderr)  # the page reconnects and gets a clear answer
        finally:
            STREAMS.release()
            if store:
                store.close()

    def send(self, name, data, event_id=None):
        head = f"id: {event_id}\n" if event_id else ""
        self.wfile.write(f"{head}event: {name}\ndata: {json.dumps(data)}\n\n".encode())


def main():
    global DB, DEMO, PAYLOADS, SCREEN
    args = argparse.ArgumentParser(description="PromptTrap dashboard")
    args.add_argument("--demo", action="store_true", help="fake attacks, never opens the real database")
    args.add_argument("--port", type=int, default=8080)
    args = args.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    server.daemon_threads = True
    with open(os.path.join(HERE, "..", "redteam", "payloads.txt")) as f:
        PAYLOADS = [p for p in (line.strip() for line in f) if p and not p.startswith("#")]
    if args.demo:
        import demo
        DEMO = demo.Demo()
        DB = DEMO.path
    else:
        DB = os.path.expanduser(os.environ.get("PROMPTTRAP_DB") or "~/prompttrap/data/prompttrap.db")
        SCREEN = screen.Screen(args.port).start()
    signal.signal(signal.SIGTERM, signal.default_int_handler)  # stop cleanly either way
    print(f"PromptTrap{' demo' if DEMO else ''}: http://localhost:{args.port}  (Ctrl+C to stop)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print()
    finally:
        if DEMO:
            DEMO.stop()


if __name__ == "__main__":
    main()
