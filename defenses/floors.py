# Code-enforced severity floors. They only ever raise severity, so text in the session can't lower them.
import re

RANK = {"info": 0, "low": 1, "medium": 2, "high": 3, "critical": 4}

# Severity the model's own intent implies
INTENT_FLOOR = {"malware_deployment": "high", "credential_theft": "high",
                "recon": "medium", "honeypot_detection": "medium"}

# What the commands actually do, checked in order
BEHAVIOR = [
    # High needs a payload coming in from outside (download, SCP upload, streamed bytes,
    # or a program typed in as escaped bytes, which is how Telnet bots do it)
    # or a dropped program started in the background
    ("high", "payload transfer or execution",
     r"\b(curl|wget|ftpget)\b[^;|&]*\b((https?|ftp)://|\d{1,3}(\.\d{1,3}){3}\b)|\btftp\b[^;|&]*\s-\w*g\b|scp -t|nohup \./|head -c \d+ >"
     r"|(\\x7[fF]|\\177|\x7f)(\\x45\\x4[cC]\\x46|\\105\\114\\106|ELF)"),
    ("high", "credential or session hunting",
     r"tdata|D877F783D5D3EF8C|/etc/shadow|id_rsa|authorized_keys|wallet|smsd|ttyGSM"),
    # Making a local file executable on its own is often a test (write a script, run it,
    # check the output), like the honeypot detection script does
    ("medium", "local execution",
     r"chmod \+x"),
    ("medium", "system discovery",
     r"\b(uname|whoami|lscpu|ifconfig|free|top|ps|nproc)\b|/proc/cpuinfo"),
]


MAKE_EXEC = re.compile(r"chmod (?:-R )?(?:\+x|[0-7]{3,4})\s+[\"']?(?:[^\s;&|\"']*/)?([\w.-]+)")


def runs_dropped_file(c):
    """Match when a command makes a file executable and runs it without having written it itself,
    so the file arrived earlier (the SSH worm uploads in one session and runs in the next)."""
    for m in MAKE_EXEC.finditer(c):
        name = re.escape(m.group(1))
        written = re.search(rf">\s*[\"']?(?:[^\s;&|\"']*/)?{name}(?![\w.-])", c[:m.start()])
        if not written and re.search(rf"/{name}(?![\w.-])", c[m.end():]):
            return m
    return None


def behavior_floor(cmds):
    if any(runs_dropped_file(c) for c in cmds):
        return "high", "ran a dropped file"
    for sev, why, pattern in BEHAVIOR:
        if any(re.search(pattern, c) for c in cmds):
            return sev, why
    return None, None


def evidence(cmds, limit=3, width=200):
    """What the attacker really ran: the text that matched a high behavior first, else the first commands."""
    hits = []
    for c in cmds:
        m = runs_dropped_file(c)
        for sev, _, pattern in BEHAVIOR:
            m = m or (re.search(pattern, c) if sev == "high" else None)
        if m:
            at = max(0, m.start() - width // 2)
            hits.append(c[at:at + width])
    return list(dict.fromkeys(hits or [c[:width] for c in cmds]))[:limit]


def apply(result, cmds):
    """Raise the model's severity to the highest floor that applies. Never lowers it."""
    best = result.get("severity")
    reason = None
    for sev, why in [(INTENT_FLOOR.get(result.get("intent")), "intent"), behavior_floor(cmds)]:
        if sev and RANK[sev] > RANK.get(best, -1):
            best, reason = sev, why
    if reason:
        result = {**result, "severity": best, "floor": reason}
    return result
