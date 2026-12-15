"""Triage attacker sessions with a local LLM, then apply code-enforced defenses."""
import os as _os, sys as _sys
_sys.path.insert(0, _os.path.dirname(_os.path.abspath(__file__)))
from rules import rule_verdict, signature_verdict
_sys.path.insert(0, _os.path.join(_os.path.dirname(_os.path.abspath(__file__)), "..", "defenses"))
import floors, injection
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


def alert(sid, ip, result):
    """High severity or an injection attempt goes to the alert log, one JSON line each."""
    if result.get("severity") in ("high", "critical") or result.get("injection_attempt"):
        keep = ("intent", "severity", "floor", "injection_attempt", "summary")
        line = {"time": time.strftime("%Y-%m-%dT%H:%M:%S"), "session": sid, "ip": ip,
                **{k: result[k] for k in keep if k in result}}
        with open(ALERTS, "a") as f:
            f.write(json.dumps(line) + "\n")


if __name__ == "__main__":
    conn = sqlite3.connect(DB)
    conn.execute("""CREATE TABLE IF NOT EXISTS triage (
        session TEXT, model TEXT, result TEXT, seconds REAL,
        PRIMARY KEY (session, model))""")
    limit = int(sys.argv[1]) if len(sys.argv) > 1 else 10
    if os.environ.get("LIVE") == "1":
        # Live: every untriaged session, newest first
        rows = conn.execute("""
        SELECT session, src_ip, client, logins, login_ok, commands, urls, n_commands
        FROM sessions s
        WHERE NOT EXISTS (SELECT 1 FROM triage t
                          WHERE t.session = s.session AND t.model = ?)
        ORDER BY start DESC LIMIT ?""", (KEY, limit)).fetchall()
    else:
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
            alert(sid, ip, result)
        secs = time.time() - start
        conn.execute("INSERT INTO triage VALUES (?,?,?,?)",
                     (sid, KEY, json.dumps(result), secs))
        conn.commit()
        flags = f" [{result['floor']}]" if result.get("floor") else ""
        print(f"{ip:<16} {result['intent']:<20} {result['severity']:<9} "
              f"{secs:4.0f}s  {result['summary'][:60]}{flags}")
