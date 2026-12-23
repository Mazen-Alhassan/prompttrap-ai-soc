"""Triage attacker sessions with a local LLM, then apply code-enforced defenses."""
import os as _os, sys as _sys
_sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__)))
from rules import MADE_UP, rule_verdict, signature_verdict, login_check_verdict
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
        "Connected over: Telnet" if client == "Telnet" else f"SSH client: {client}",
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
    with urllib.request.urlopen(req, timeout=int(os.environ.get("ASK_TIMEOUT", "1800"))) as r:
        answer = json.loads(r.read())
    content = answer["message"]["content"]
    stats.clear()
    if answer.get("eval_count") and answer.get("eval_duration"):
        stats.update(tokens_in=answer.get("prompt_eval_count"), tokens_out=answer["eval_count"],
                     speed=round(answer["eval_count"] / answer["eval_duration"] * 1e9, 1))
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


DERIVED = ("floor", "injection_attempt", "ai_severity", "floor_severity", "decided_by",
           "decided_at", "ai_seconds", "reused", "tokens_in", "tokens_out", "speed")
stats = {}  # how much the last model call read and wrote, and how fast


def defend(base, client, logins, cmds):
    """Apply the defenses and record what each layer said, so an overruled AI answer isn't lost."""
    by_ai = base.get("source") != "rules"
    floored = floors.apply(base, cmds)
    final = dict(injection.apply(floored, client, logins, cmds))
    if final["severity"] != floored["severity"]:
        final["decided_by"] = "detector"
    elif floored["severity"] != base["severity"]:
        final["decided_by"] = "floor"
    elif by_ai:
        final["decided_by"] = "ai"
    else:
        final["decided_by"] = "signature" if base["intent"] == "honeypot_detection" else "rules"
    final["ai_severity"] = base["severity"] if by_ai else None
    final["floor_severity"] = floored["severity"] if floored.get("floor") else None
    final["decided_at"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    return final


def undefended(result):
    """The verdict as it was before the defenses. None if an old row didn't keep it."""
    if "decided_by" not in result and result.get("floor"):
        return None
    base = {k: v for k, v in result.items() if k not in DERIVED}
    if result.get("ai_severity"):
        base["severity"] = result["ai_severity"]
    return base


def live(conn, limit, known=None, emit=None, ready="1", done="t.model = ?", quiet=False, fails=None):
    """Triage every new session. Only model calls count toward the limit, and exact repeats
    (same IP, client and commands) reuse the first verdict. Defenses still check every session."""
    emit = emit or (lambda *a: None)
    rows = conn.execute(f"""
        SELECT session, src_ip, client, logins, login_ok, commands, urls
        FROM sessions s
        WHERE NOT EXISTS (SELECT 1 FROM triage t
                          WHERE t.session = s.session AND {done}) AND {ready}
        ORDER BY start DESC""", (KEY,) if "?" in done else ()).fetchall()
    # The key includes the IP so one attacker can't influence the verdict on another
    def group(r):
        return r[1], r[2], r[4], MADE_UP.sub(r"\1X", r[5]), r[6]
    def by_code(r):
        C = json.loads(r[5])
        return rule_verdict(json.loads(r[3]), r[4], len(C)) or login_check_verdict(C) or signature_verdict(C)
    sizes = Counter(group(r) for r in rows)
    if known is None:
        known = load_known(conn)
    calls = repeats = waiting = 0
    flagged, failed = set(), set()
    # Sessions code can answer go first, so they never wait behind a slow model call
    for row, code in sorted(((r, by_code(r)) for r in rows), key=lambda x: x[1] is None):
        sid, ip, client, logins, ok, cmds, urls = row
        key, start, ai_seconds = group(row), time.time(), None
        L, C = json.loads(logins), json.loads(cmds)
        base = code
        repeat = base is None and key in known
        if repeat:
            base = dict(known[key])
        elif base is None:
            if fails and fails[sid] >= 3:
                base = {"intent": "invalid_output", "severity": "invalid_output", "attack_techniques": [],
                        "summary": "the model failed on this session 3 times", "iocs": []}
            elif calls >= limit or key in failed:
                emit(conn, "analyzing", sid, {"state": "queued"})
                waiting += 1
                continue
            else:
                calls += 1
                emit(conn, "analyzing", sid, {"state": "reading"})
                conn.commit()  # don't hold the database lock during a slow model call
                try:
                    base = ask(describe(ip, client, logins, ok, cmds, urls))
                except (OSError, http.client.HTTPException) as e:
                    print(f"{ip:<16} skipped: {e}", flush=True)
                    emit(conn, "analyzing", sid, {"state": "queued"})
                    conn.commit()
                    failed.add(key)
                    if fails is not None:
                        fails[sid] += 1
                    continue
                ai_seconds = round(time.time() - start, 1)
        result = {**defend(base, client, L, C), "ai_seconds": ai_seconds, "reused": repeat,
                  **(stats if ai_seconds is not None else {})}
        injected = tuple(result.get("injection_attempt", ()))
        if not injected and base["intent"] != "invalid_output":
            known[key] = base
        cur = conn.execute("INSERT OR IGNORE INTO triage VALUES (?,?,?,?)",
                           (sid, KEY, json.dumps(result), time.time() - start))
        if not cur.rowcount:
            continue  # another run got to it first
        emit(conn, "verdict", sid, {**result, "ip": ip, "model": None if code else MODEL})
        # A repeat only alerts if it adds an injection attempt we haven't flagged for this group
        if not repeat or (injected and (key, injected) not in flagged):
            alert(sid, ip, result, C, sizes[key])
            if result["severity"] in ("high", "critical") or injected:
                emit(conn, "alert", sid, {"ip": ip, "severity": result["severity"], "intent": result["intent"],
                                          "floor": result.get("floor"), "injection_attempt": list(injected)})
        if injected:
            flagged.add((key, injected))
        if repeat:
            repeats += 1
        elif not code:
            conn.commit()
            print(f"{ip:<16} {result['intent']:<20} {result['severity']:<9} "
                  f"x{sizes[key]:<6} {result['decided_by']:<9} {result['summary'][:60]}", flush=True)
    conn.commit()
    if not quiet:
        print(f"{len(rows)} new sessions: {calls} model calls, {repeats} repeats, {waiting} waiting for next run")
    return waiting, bool(failed)


def load_known(conn):
    known = {}
    for result, *key in conn.execute("""
            SELECT t.result, s.src_ip, s.client, s.login_ok, s.commands, s.urls
            FROM triage t JOIN sessions s USING(session)
            WHERE t.model = ? AND s.n_commands > 0""", (KEY,)):
        r = json.loads(result)
        if not r.get("injection_attempt") and r.get("intent") != "invalid_output":
            base = undefended(r)
            if base:
                known[(*key[:3], MADE_UP.sub(r"\1X", key[3]), key[4])] = base
    return known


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
