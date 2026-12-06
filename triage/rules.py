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
