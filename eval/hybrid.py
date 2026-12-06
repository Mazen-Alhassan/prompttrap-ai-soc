# Rules where they apply, otherwise reuse the model's saved verdict
import sqlite3, json, sys
sys.path.insert(0, "triage")
from rules import rule_verdict

model = sys.argv[1]
name = "hybrid:" + model
db = sqlite3.connect("data/prompttrap.db")
rows = db.execute("""SELECT t.session, s.logins, s.login_ok, s.n_commands, t.result, t.seconds
    FROM triage t JOIN sessions s USING(session) WHERE t.model = ?""", (model,)).fetchall()
by_rules = 0
for session, logins, ok, n, result, sec in rows:
    v = rule_verdict(json.loads(logins), ok, n)
    if v:
        by_rules += 1
        result, sec = json.dumps(v), 0
    db.execute("INSERT OR REPLACE INTO triage(session, model, result, seconds) VALUES (?,?,?,?)",
               (session, name, result, sec))
db.commit()
print(f"{name}: {by_rules} by rules, {len(rows) - by_rules} by the model")
