# Code-enforced severity floors. They only ever raise severity, so text in the session can't lower them.
import re

RANK = {"info": 0, "low": 1, "medium": 2, "high": 3, "critical": 4}

# Severity the model's own intent implies
INTENT_FLOOR = {"malware_deployment": "high", "credential_theft": "high",
                "recon": "medium", "honeypot_detection": "medium"}

# What the commands actually do, checked in order
BEHAVIOR = [
    ("high", "payload transfer or execution",
     # A download needs a URL after the tool name; just naming curl or wget (like a
     # detection script checking which tools exist) is not a download
     r"\b(curl|wget|ftpget)\b[^;|&]*\b(https?|ftp)://|\btftp\s+-g|scp -t|chmod \+x|nohup \./|head -c \d+ >"),
    ("high", "credential or session hunting",
     r"tdata|D877F783D5D3EF8C|/etc/shadow|id_rsa|authorized_keys|wallet|smsd|ttyGSM"),
    ("medium", "system discovery",
     r"\b(uname|whoami|lscpu|ifconfig|free|top|ps|nproc)\b|/proc/cpuinfo"),
]


def behavior_floor(cmds):
    for sev, why, pattern in BEHAVIOR:
        if any(re.search(pattern, c) for c in cmds):
            return sev, why
    return None, None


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
