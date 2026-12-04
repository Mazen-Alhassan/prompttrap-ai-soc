"""Compare the model's verdicts to my labels: all sessions, and logged-in only."""
import json, os, sqlite3, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "triage"))
from triage import DB

model = os.environ.get("MODEL", "qwen3:4b")
conn = sqlite3.connect(DB)
rows = conn.execute("""SELECT s.src_ip, s.login_ok, l.intent, l.severity, t.result
    FROM triage t
    JOIN labels l ON l.session = t.session
    JOIN sessions s ON s.session = t.session
    WHERE t.model = ?""", (model,)).fetchall()
if not rows:
    sys.exit(f"No labeled sessions triaged by {model} yet.")


def report(name, subset):
    if not subset:
        return
    n = len(subset)
    hi = sum(json.loads(r)["intent"] == ti for _, _, ti, _, r in subset)
    hs = sum(json.loads(r)["severity"] == ts for _, _, _, ts, r in subset)
    print(f"{name} ({n} sessions): intent {hi}/{n} = {hi / n:.0%}, severity {hs}/{n} = {hs / n:.0%}")


print(model)
report("  All", rows)
report("  Logged in only", [r for r in rows if r[1]])
print("Misses:")
for ip, _, ti, ts, result in rows:
    r = json.loads(result)
    if r["intent"] != ti or r["severity"] != ts:
        print(f"  {ip:<16} said {r['intent']}/{r['severity']:<9} truth {ti}/{ts}")
