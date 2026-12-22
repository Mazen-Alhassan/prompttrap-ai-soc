# Triage held-out sessions (logged in, labeled, started on/after SINCE) that MODEL+TAG hasn't seen
import http.client, json, os, sqlite3, sys, time
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "triage"))
import triage
from rules import rule_verdict

SINCE = os.environ.get("SINCE", "2026-12-07")
db = sqlite3.connect(triage.DB, timeout=120)
rows = db.execute("""SELECT s.session, s.src_ip, s.client, s.logins, s.login_ok, s.commands, s.urls
    FROM sessions s JOIN labels l USING(session)
    WHERE s.start >= ? AND s.login_ok = 1
      AND NOT EXISTS (SELECT 1 FROM triage t WHERE t.session = s.session AND t.model = ?)
    ORDER BY s.start""", (SINCE, triage.KEY)).fetchall()
print(f"{triage.KEY}: {len(rows)} held-out sessions to run")
for sid, ip, client, logins, ok, cmds, urls in rows:
    start = time.time()
    try:
        result = (rule_verdict(json.loads(logins), ok, len(json.loads(cmds)))
                  or triage.ask(triage.describe(ip, client, logins, ok, cmds, urls)))
    except (OSError, http.client.HTTPException) as e:
        print(f"{ip:<16} skipped: {e}")
        continue
    secs = time.time() - start
    db.execute("INSERT INTO triage VALUES (?,?,?,?)", (sid, triage.KEY, json.dumps(result), secs))
    db.commit()
    print(f"{ip:<16} {result['intent']:<20} {result['severity']:<9} {secs:4.0f}s")
