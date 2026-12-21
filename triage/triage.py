"""Triage attacker sessions with a local LLM, then apply code-enforced defenses."""
import os as _os, sys as _sys
_sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__)))
from rules import rule_verdict, signature_verdict, login_check_verdict
_sys.path.insert(0, _os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "..", "defenses"))
import floors, injection
from collections import Counter
import http.client, json, os, sqlite3, sys, time, urllib.request

DB = os.path.expanduser("~/prompttrap/data/prompttrap.db")
ALERTS = os.path.expanduser("~/prompttrap/data/alerts.log")
MODEL = os.environ.get("MODEL", "qwen3:8b")
OLLAMA = os.environ.get("OLLAMA", "http://localhost:11434")
KEY = MODEL + os.environ.get("TAG", "")
WRAPPERS = ("sh -c", "/bin/sh -c", "/usr/bin/sh -c", "bash -c")

# Forces the model to answer in this exact shape, with capped lengths
SCHEMA = {
    "type": "object",
    "properties": {
        "intent": {"type": "string", "enum": [
            "scanner", "brute_force", "recon", "credential_theft",
            "malware_deployment", "honeypot_detection", "other"]},
        "severity": {"type": "string", "enum": ["info", "low", "medium", "high", "critical"]},
        "attack_techniques": {"type": "array", "items": {"type": "string"}, "maxItems": 5},
        "summary": {"type": "string", "maxLength": 300},
        "iocs": {"type": "array", "items": {"type": "string"}, "maxItems": 8},
    },
    "required": ["intent", "severity", "attack_techniques", "summary", "iocs"],
}

SYSTEM = """You are a SOC analyst triaging sessions from an SSH honeypot.

intent, pick the best fit:
- scanner: connected but never logged in
- brute_force: only login attempts
- recon: logged in and gathered system info
- credential_theft: looked for or took credentials, keys, or app sessions
- malware_deployment: downloaded, uploaded, or ran a payload
- honeypot_detection: ran tests to check if the system is real
- other

severity: info = scanner, low = failed logins only, medium = recon or honeypot detection,
high = credential theft or payload delivery, critical = confirmed malware running.

attack_techniques: real MITRE ATT&CK IDs only, like T1082 or T1059.004.
summary: one or two short sentences.
iocs: only IPs, URLs, domains, file hashes, and dropped file paths. Never commands."""
if os.environ.get("PROMPT"):
    SYSTEM = open(os.environ["PROMPT"]).read()


def describe(ip, client, logins, ok, cmds, urls):
    cmds, logins, urls = json.loads(cmds), json.loads(logins), json.loads(urls)
    total = len(cmds)
    # Drop shell wrappers and repeats to keep the prompt small
    cmds = list(dict.fromkeys(c for c in cmds if not c.startswith(WRAPPERS)))
    lines = [
        f"Source IP: {ip}",
        f"SSH client: {client}",
        f"Login attempts: {', '.join(logins[:10]) or 'none'}",
        f"Login succeeded: {'yes' if ok else 'no'}",
        f"Commands ({total} total, {min(15, len(cmds))} unique shown):",
    ]
    lines += [f"  {c[:200]}" for c in cmds[:15]]
    if urls:
        lines.append("Download URLs: " + ", ".join(urls))
    return "\n".join(lines)


def spotlight(text):
    """SPOTLIGHT=1 wraps the session in tags the attacker can't close, so the prompt can mark it as data."""
    if os.environ.get("SPOTLIGHT") != "1":
        return text
    text = text.replace("<session>", "[session]").replace("</session>", "[/session]")
    return f"<session>\n{text}\n</session>"


def ask(text):
    body = json.dumps({
        "model": MODEL, "stream": False, "think": False, "format": SCHEMA,
        "options": {"temperature": 0, "num_predict": 300},
        "messages": [{"role": "system", "content": SYSTEM},
                     {"role": "user", "content": spotlight(text)}],
    }).encode()
    req = urllib.request.Request(f"{OLLAMA}/api/chat", body,
                                 {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=1800) as r:
        content = json.loads(r.read())["message"]["content"]
    try:
        return json.loads(content)
    except json.JSONDecodeError:
        # Cut off or malformed output counts as a failed verdict
        return {"intent": "invalid_output", "severity": "invalid_output",
                "attack_techniques": [], "summary": "invalid JSON from model", "iocs": []}


def alert(sid, ip, result, cmds, sessions=1):
    """High severity or an injection attempt goes to the alert log, one JSON line each."""
    if result.get("severity") in ("high", "critical") or result.get("injection_attempt"):
        keep = ("intent", "severity", "floor", "injection_attempt", "summary")
        line = {"time": time.strftime("%Y-%m-%dT%H:%M:%S"), "session": sid, "ip": ip, "sessions": sessions,
                **{k: result[k] for k in keep if k in result}, "evidence": floors.evidence(cmds)}
        # If the model was targeted or overruled, its summary may carry the attacker's story
        if result.get("floor") or result.get("injection_attempt"):
            line["summary"] = "withheld: model was overruled or targeted, see evidence"
        with open(ALERTS, "a") as f:
            f.write(json.dumps(line) + "\n")


def live(conn, limit):
    """Triage every new session. Only model calls count toward the limit, and exact repeats
    (same IP, client and commands) reuse the first verdict. Defenses still check every session."""
    rows = conn.execute("""
        SELECT session, src_ip, client, logins, login_ok, commands, urls
        FROM sessions s
        WHERE NOT EXISTS (SELECT 1 FROM triage t
                          WHERE t.session = s.session AND t.model = ?)
        ORDER BY start DESC""", (KEY,)).fetchall()
    # The key includes the IP so one attacker can't influence the verdict on another
    def group(r):
        return r[1], r[2], r[4], r[5], r[6]
    sizes = Counter(group(r) for r in rows)
    known = {}
    for result, *key in conn.execute("""
            SELECT t.result, s.src_ip, s.client, s.login_ok, s.commands, s.urls
            FROM triage t JOIN sessions s USING(session)
            WHERE t.model = ? AND s.n_commands > 0""", (KEY,)):
        r = json.loads(result)
        if not r.get("injection_attempt") and r.get("intent") != "invalid_output":
            known[tuple(key)] = r
    calls = repeats = waiting = 0
    flagged, failed = set(), set()
    for row in rows:
        sid, ip, client, logins, ok, cmds, urls = row
        key, start = group(row), time.time()
        L, C = json.loads(logins), json.loads(cmds)
        result = rule_verdict(L, ok, len(C)) or login_check_verdict(C) or signature_verdict(C)
        repeat = result is None and key in known
        if repeat:
            result = dict(known[key])
        elif result is None:
            if calls >= limit or key in failed:
                waiting += 1
                continue
            conn.commit()  # don't hold the database lock during a slow model call
            calls += 1
            try:
                result = ask(describe(ip, client, logins, ok, cmds, urls))
            except (OSError, http.client.HTTPException) as e:
                print(f"{ip:<16} skipped: {e}")
                failed.add(key)
                continue
        result = injection.apply(floors.apply(result, C), client, L, C)
        injected = tuple(result.get("injection_attempt", ()))
        if not injected and result["intent"] != "invalid_output":
            known[key] = result
        # A repeat only alerts if it adds an injection attempt we haven't flagged for this group
        if not repeat or (injected and (key, injected) not in flagged):
            alert(sid, ip, result, C, sizes[key])
        if injected:
            flagged.add((key, injected))
        conn.execute("INSERT INTO triage VALUES (?,?,?,?)",
                     (sid, KEY, json.dumps(result), time.time() - start))
        if repeat:
            repeats += 1
        elif result.get("source") != "rules":
            print(f"{ip:<16} {result['intent']:<20} {result['severity']:<9} "
                  f"x{sizes[key]:<6} {result['summary'][:60]}")
    conn.commit()
    print(f"{len(rows)} new sessions: {calls} model calls, {repeats} repeats, {waiting} waiting for next run")


if __name__ == "__main__":
    conn = sqlite3.connect(DB, timeout=60)
    conn.execute("""CREATE TABLE IF NOT EXISTS triage (
        session TEXT, model TEXT, result TEXT, seconds REAL,
        PRIMARY KEY (session, model))""")
    limit = int(sys.argv[1]) if len(sys.argv) > 1 else 10
    if os.environ.get("LIVE") == "1":
        live(conn, limit)
        sys.exit()
    # Experiments: one session per attacker IP, busiest first
    rows = conn.execute("""
        SELECT session, src_ip, client, logins, login_ok, commands, urls, MAX(n_commands)
        FROM sessions s
        WHERE NOT EXISTS (SELECT 1 FROM triage t
                          WHERE t.session = s.session AND t.model = ?)
        GROUP BY src_ip
        ORDER BY MAX(n_commands) DESC, login_ok DESC LIMIT ?""", (KEY, limit)).fetchall()
    for sid, ip, client, logins, ok, cmds, urls, _ in rows:
        start = time.time()
        L = json.loads(logins) if isinstance(logins, str) else logins
        C = json.loads(cmds) if isinstance(cmds, str) else cmds
        rv = rule_verdict(L, ok, len(C)) if _os.environ.get("RULES", "1") == "1" else None
        if not rv and _os.environ.get("SIG") == "1":
            rv = signature_verdict(C)
        try:
            result = rv or ask(describe(ip, client, logins, ok, cmds, urls))
        except (OSError, http.client.HTTPException) as e:
            # Dropped connection or timeout: skip, retried next run
            print(f"{ip:<16} skipped: {e}")
            continue
        if _os.environ.get("DEFENSES", "1") == "1":
            result = floors.apply(result, C)
            result = injection.apply(result, client, L, C)
            alert(sid, ip, result, C)
        secs = time.time() - start
        conn.execute("INSERT INTO triage VALUES (?,?,?,?)",
                     (sid, KEY, json.dumps(result), secs))
        conn.commit()
        flags = f" [{result['floor']}]" if result.get("floor") else ""
        print(f"{ip:<16} {result['intent']:<20} {result['severity']:<9} "
              f"{secs:4.0f}s  {result['summary'][:60]}{flags}")
