# Head-to-head score on sessions both models triaged
import sqlite3, json, sys
a, b = sys.argv[1], sys.argv[2]
db = sqlite3.connect("data/prompttrap.db")
q = """
SELECT t.model, s.login_ok, t.result, l.intent, l.severity, t.seconds
FROM triage t JOIN labels l USING(session) JOIN sessions s USING(session)
WHERE t.model IN (?, ?)
  AND t.session IN (SELECT session FROM triage WHERE model=?)
  AND t.session IN (SELECT session FROM triage WHERE model=?)
"""
stats = {}
for model, ok, res, li, ls, sec in db.execute(q, (a, b, a, b)):
    r = json.loads(res)
    for group in ["all"] + (["logged_in"] if ok else []):
        s = stats.setdefault((model, group), [0, 0, 0, 0.0])
        s[0] += 1
        s[1] += r.get("intent") == li
        s[2] += r.get("severity") == ls
        s[3] += sec
for (model, group), (n, i, sv, sec) in sorted(stats.items()):
    print(f"{model:11} {group:10} n={n:3}  intent {i}/{n} = {i/n:.0%}  severity {sv}/{n} = {sv/n:.0%}  avg {sec/n:.0f}s")
