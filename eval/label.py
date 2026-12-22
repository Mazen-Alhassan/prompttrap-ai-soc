"""Label sessions by hand. Sessions that never ran a command are auto-labeled."""
import os, sqlite3, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "triage"))
from triage import DB, describe

INTENTS = ["scanner", "brute_force", "recon", "credential_theft",
           "malware_deployment", "honeypot_detection", "other"]
SEVERITIES = ["info", "low", "medium", "high", "critical"]


def clean(text):
    # Attacker text can hide terminal escape codes, so show them as '?'
    return "".join(c if c.isprintable() or c == "\n" else "?" for c in text)


def pick(prompt, options):
    for i, o in enumerate(options, 1):
        print(f"  {i}. {o}")
    while True:
        a = input(prompt).strip().lower()
        if a == "q":
            sys.exit(0)
        if a.isdigit() and 1 <= int(a) <= len(options):
            return options[int(a) - 1]


conn = sqlite3.connect(DB)
conn.execute("""CREATE TABLE IF NOT EXISTS labels (
    session TEXT PRIMARY KEY, intent TEXT, severity TEXT, auto INTEGER)""")

# Never logged in: no password tried = scanner, failed passwords = brute force
conn.execute("""INSERT OR IGNORE INTO labels
    SELECT session,
           CASE WHEN logins = '[]' THEN 'scanner' ELSE 'brute_force' END,
           CASE WHEN logins = '[]' THEN 'info' ELSE 'low' END, 1
    FROM sessions WHERE login_ok = 0""")
# Logged in but ran nothing: always brute_force/low
conn.execute("""INSERT OR IGNORE INTO labels
    SELECT session, 'brute_force', 'low', 1 FROM sessions WHERE login_ok = 1 AND n_commands = 0""")
conn.commit()

# One example per attacker, client and command set, so a flood is one question, not thousands
todo = conn.execute("""SELECT MIN(s.session), src_ip, client, logins, login_ok, commands, urls
    FROM sessions s LEFT JOIN labels l USING(session)
    WHERE login_ok = 1 AND n_commands > 0
    GROUP BY src_ip, client, commands HAVING COUNT(l.session) = 0
    ORDER BY src_ip""").fetchall()
print(f"{len(todo)} sessions to label by hand (q to quit, progress saves)\n")
for sid, *row in todo:
    print("=" * 70)
    print(clean(describe(*row)))
    intent = pick("intent #: ", INTENTS)
    severity = pick("severity #: ", SEVERITIES)
    conn.execute("INSERT INTO labels VALUES (?,?,?,0)", (sid, intent, severity))
    conn.commit()
print("All labeled.")
