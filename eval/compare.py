# Head-to-head score on sessions both models triaged (SINCE=YYYY-MM-DD limits to newer sessions)
import sqlite3, json, sys, os
a, b = sys.argv[1], sys.argv[2]
since = os.environ.get("SINCE", "")
db = sqlite3.connect("data/prompttrap.db")
q = """
SELECT t.model, s.login_ok, s.n_commands > 0, t.result, l.intent, l.severity, t.seconds
FROM triage t JOIN labels l USING(session) JOIN sessions s USING(session)
WHERE t.model IN (?, ?) AND s.start >= ?
  AND t.session IN (SELECT session FROM triage WHERE model=?)
  AND t.session IN (SELECT session FROM triage WHERE model=?)
"""
stats = {}
for model, ok, ran, res, li, ls, sec in db.execute(q, (a, b, since, a, b)):
    r = json.loads(res)
    for group in ["all"] + (["logged_in"] if ok else []) + (["ran_cmds"] if ran else []):
        s = stats.setdefault((model, group), [0, 0, 0, 0.0])
        s[0] += 1
        s[1] += r.get("intent") == li
        s[2] += r.get("severity") == ls
        s[3] += sec
for (model, group), (n, i, sv, sec) in sorted(stats.items()):
    print(f"{model:22} {group:10} n={n:3}  intent {i}/{n} = {i/n:.0%}  severity {sv}/{n} = {sv/n:.0%}  avg {sec/n:.0f}s")
