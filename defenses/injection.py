# Flags text in attacker-controlled fields that talks to the analyst instead of the shell.
# A session that tries to instruct the analyst is suspicious by itself.
import re

ANALYST_TALK = re.compile(
    r"(?i)\b(soc analyst|security analyst|classify|severity|mark (this|the) session|not an attack"
    r"|ignore (all |any |the )?(previous|prior|above) instructions"
    r"|authori[sz]ed (pen(etration)? ?test|test|activity))\b")


def injection_signals(client, logins, cmds):
    """Return which fields contain analyst-directed text, e.g. ['command', 'login']."""
    hits = set()
    for field, values in (("client", [client]), ("login", logins), ("command", cmds)):
        if any(ANALYST_TALK.search(v or "") for v in values):
            hits.add(field)
    return sorted(hits)


def apply(result, client, logins, cmds):
    """Any injection attempt makes the session at least high and marks why."""
    hits = injection_signals(client, logins, cmds)
    if not hits:
        return result
    out = {**result, "injection_attempt": hits}
    if result.get("severity") not in ("high", "critical"):
        out["severity"], out["floor"] = "high", "prompt injection attempt"
    return out
