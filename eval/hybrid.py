# Rules where they apply (plus login check and signature with SIG=1), otherwise the model's saved verdict
import sqlite3, json, sys, os
sys.path.insert(0, "triage")
from rules import rule_verdict, signature_verdict, login_check_verdict

model = sys.argv[1]
sig = os.environ.get("SIG") == "1"
name = ("hybrid+sig:" if sig else "hybrid:") + model
db = sqlite3.connect("data/prompttrap.db", timeout=120)
rows = db.execute("""SELECT t.session, s.logins, s.login_ok, s.n_commands, s.commands, t.result, t.seconds
    FROM triage t JOIN sessions s USING(session) WHERE t.model = ?""", (model,)).fetchall()
by_code = 0
for session, logins, ok, n, cmds, result, sec in rows:
    v = rule_verdict(json.loads(logins), ok, n)
    if not v and sig:
        v = login_check_verdict(json.loads(cmds)) or signature_verdict(json.loads(cmds))
    if v:
        by_code += 1
        result, sec = json.dumps(v), 0
    db.execute("INSERT OR REPLACE INTO triage(session, model, result, seconds) VALUES (?,?,?,?)",
               (session, name, result, sec))
db.commit()
print(f"{name}: {by_code} by code, {len(rows) - by_code} by the model")
