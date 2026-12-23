"""Shared storage: raw events, one row per session, and the live event log the dashboard reads."""
import hashlib, json, os, sqlite3
from datetime import datetime, timedelta, timezone

BASE = os.path.expanduser("~/prompttrap")
DB = os.path.join(BASE, "data/prompttrap.db")
IGNORE_FILE = os.path.join(BASE, "data/ignore_ips.txt")
TESTS_FILE = os.path.join(BASE, "data/red_team.txt")
RECENT = timedelta(minutes=10)  # older events are history, not live news
KEEP_LIVE = timedelta(days=2)


def now():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def connect():
    conn = sqlite3.connect(DB, timeout=60)
    conn.execute("PRAGMA journal_mode=WAL")  # the dashboard can read while this writes
    conn.execute("PRAGMA synchronous=NORMAL")
    conn.execute("""CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY, session TEXT, ts TEXT, eventid TEXT, src_ip TEXT, raw TEXT)""")
    conn.execute("CREATE INDEX IF NOT EXISTS events_session ON events(session)")
    conn.execute("""CREATE TABLE IF NOT EXISTS live_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, type TEXT, session TEXT, data TEXT)""")
    fresh = not conn.execute("SELECT 1 FROM sqlite_master WHERE name='sessions'").fetchone()
    conn.execute("""CREATE TABLE IF NOT EXISTS sessions (
        session TEXT PRIMARY KEY, src_ip TEXT, start TEXT, end TEXT,
        client TEXT, hassh TEXT, logins TEXT, login_ok INTEGER,
        commands TEXT, n_commands INTEGER, urls TEXT,
        closed INTEGER DEFAULT 0, red_team INTEGER DEFAULT 0)""")
    have = {r[1] for r in conn.execute("PRAGMA table_info(sessions)")}
    for col in {"closed", "red_team"} - have:
        try:
            conn.execute(f"ALTER TABLE sessions ADD COLUMN {col} INTEGER DEFAULT 0")
        except sqlite3.OperationalError as e:
            if "duplicate" not in str(e):  # another service added it first
                raise
    if fresh:
        rebuild(conn, [r[0] for r in conn.execute("SELECT DISTINCT session FROM events")])
    conn.commit()
    return conn


def emit(conn, kind, session=None, data=None, at=None):
    conn.execute("INSERT INTO live_events (at, type, session, data) VALUES (?,?,?,?)",
                 (at or now(), kind, session, json.dumps(data or {})))


def trim_live(conn):
    cut = (datetime.now(timezone.utc) - KEEP_LIVE).strftime("%Y-%m-%dT%H:%M:%SZ")
    conn.execute("DELETE FROM live_events WHERE at < ?", (cut,))


def load_ignore():
    ips = {"127.0.0.1"}
    if os.path.exists(IGNORE_FILE):
        with open(IGNORE_FILE) as f:
            ips |= {line.strip() for line in f if line.strip()}
    return ips


def load_tests():
    """My own attacks: one 'ip start end' per line, UTC. See redteam/start_test.py."""
    if not os.path.exists(TESTS_FILE):
        return []
    with open(TESTS_FILE) as f:
        return [tuple(p) for p in (line.split() for line in f) if len(p) == 3]


def is_test(ip, ts, tests):
    return any(ip == t_ip and start <= (ts or "")[:19] <= end for t_ip, start, end in tests)


def live_event(e):
    """Turn a Cowrie event into (type, data) for the dashboard, or None if it isn't shown."""
    ev = e.get("eventid", "")
    cut = lambda k: str(e.get(k) or "")[:500]
    if ev == "cowrie.session.connect":
        return "session_started", {"telnet": True} if e.get("protocol") == "telnet" else {}
    if ev in ("cowrie.login.success", "cowrie.login.failed"):
        return "login_tried", {"user": cut("username"), "password": cut("password"),
                               "worked": ev == "cowrie.login.success"}
    if ev == "cowrie.command.input":
        return "command_typed", {"text": cut("input")}
    if ev == "cowrie.session.closed":
        return "session_ended", {}
    return None


def add_lines(conn, lines):
    """Store raw log lines and update the sessions they belong to. Safe to call twice with the same line."""
    ignore, tests = load_ignore(), load_tests()
    recent = (datetime.now(timezone.utc) - RECENT).strftime("%Y-%m-%dT%H:%M:%S")
    touched, added = {}, 0
    for line in lines:
        line = line.strip()
        try:
            e = json.loads(line)
        except json.JSONDecodeError:
            continue
        if not isinstance(e, dict):
            continue
        ip, ts, sid = e.get("src_ip"), e.get("timestamp") or "", e.get("session")
        test = is_test(ip, ts, tests)
        if ip in ignore and not test:
            continue
        # Attacker text is only ever passed as a parameter, never formatted into SQL
        cur = conn.execute("INSERT OR IGNORE INTO events VALUES (?,?,?,?,?,?)",
                           (hashlib.sha256(line.encode()).hexdigest(), sid, ts, e.get("eventid"), ip, line))
        if not cur.rowcount:
            continue
        added += 1
        touched[sid] = True
        live = live_event(e) if ts[:19] >= recent else None
        if live:
            emit(conn, live[0], sid, {"ip": ip, "red_team": test, **live[1]}, ts)
    rebuild(conn, touched, tests)
    conn.commit()
    return added


def rebuild(conn, sids, tests=None):
    tests = load_tests() if tests is None else tests
    for sid in sids:
        d = {"ip": None, "start": None, "end": None, "client": None, "hassh": None,
             "logins": [], "ok": 0, "cmds": [], "urls": [], "closed": 0}
        for (raw,) in conn.execute("SELECT raw FROM events WHERE session IS ? ORDER BY ts", (sid,)):
            e = json.loads(raw)
            ev = e.get("eventid", "")
            d["ip"] = d["ip"] or e.get("src_ip")
            d["start"] = d["start"] or e.get("timestamp")
            d["end"] = e.get("timestamp")
            if ev == "cowrie.session.connect" and e.get("protocol") == "telnet":
                d["client"] = "Telnet"  # Telnet programs never say what they are
            elif ev == "cowrie.client.version":
                d["client"] = e.get("version")
            elif ev == "cowrie.client.kex":
                d["hassh"] = e.get("hassh")
            elif ev.startswith("cowrie.login"):
                d["logins"].append(f"{e.get('username')}/{e.get('password')}")
                d["ok"] |= ev == "cowrie.login.success"
            elif ev == "cowrie.command.input":
                d["cmds"].append(e.get("input", ""))
            elif ev.startswith("cowrie.session.file_download") and e.get("url"):
                d["urls"].append(e["url"])
            elif ev == "cowrie.session.closed":
                d["closed"] = 1
        conn.execute("""INSERT OR REPLACE INTO sessions
            (session, src_ip, start, end, client, hassh, logins, login_ok,
             commands, n_commands, urls, closed, red_team) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (sid, d["ip"], d["start"], d["end"], d["client"], d["hassh"], json.dumps(d["logins"]),
             int(d["ok"]), json.dumps(d["cmds"]), len(d["cmds"]), json.dumps(d["urls"]),
             d["closed"], int(is_test(d["ip"], d["start"], tests))))
