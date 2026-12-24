# Verdicts for sessions that don't need an LLM
def verdict(intent, severity, techniques, summary):
    return {"intent": intent, "severity": severity, "attack_techniques": techniques,
            "summary": summary, "iocs": [], "source": "rules"}

def rule_verdict(logins, login_ok, n_commands):
    if not logins:
        return verdict("scanner", "info", ["T1595"], "Connected without trying to log in")
    if not login_ok:
        return verdict("brute_force", "low", ["T1110"], f"{len(logins)} failed login attempts")
    if n_commands == 0:
        return verdict("brute_force", "low", ["T1110"], "Logged in, ran no commands")
    return None  # needs the LLM

# Signature for the known honeypot detection script
import re
DETECTION_SIG = re.compile(r"check_[0-9a-f]{32}_small_(math|pid|positional|function)")

def signature_verdict(cmds):
    if any(DETECTION_SIG.search(c) for c in cmds):
        return verdict("honeypot_detection", "medium", ["T1497"],
                       "Known honeypot detection script (shell sanity checks)")
    return None


# One bare echo of a short literal, e.g. echo -e "\x6F\x6B" (prints ok). Bots use it to confirm a login works.
# No spaces, redirects, pipes or substitution allowed, so nothing else can hide in it.
LOGIN_CHECK = re.compile(r"""echo(?: -[en]+)? (["']?)(?:\\x[0-9a-fA-F]{2}|[A-Za-z0-9_]){1,32}\1""")

# What a Telnet bot types to see if it got a real shell: enable, system, shell, sh, then a made-up busybox
# program with a capital letter (real ones have none) to read the error. Only these exact words, so nothing else can hide in it.
SHELL_CHECK = re.compile(r"(?:enable|system|shell|linuxshell|development|sh|bash|(?:/bin/)?busybox(?: [A-Z][A-Za-z]{1,11})?)?")
MADE_UP = re.compile(r"(\bbusybox )[A-Z][A-Za-z]{1,11}\b")  # that program's name changes every visit

def login_check_verdict(cmds):
    if any(c.strip() for c in cmds) and all(SHELL_CHECK.fullmatch(c.strip()) for c in cmds):
        return verdict("brute_force", "low", ["T1110"], "Logged in and only checked that it got a shell")
    if cmds and all(LOGIN_CHECK.fullmatch(c.strip()) for c in cmds):
        return verdict("brute_force", "low", ["T1110"], "Logged in and only checked that the login works")
    return None
