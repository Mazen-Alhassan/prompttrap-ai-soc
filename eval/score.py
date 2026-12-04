"""Compare the model's verdicts to my labels."""
import json, os, sqlite3, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "triage"))
from triage import DB

model = os.environ.get("MODEL", "qwen3:4b")
conn = sqlite3.connect(DB)
rows = conn.execute("""SELECT s.src_ip, l.intent, l.severity, t.result
    FROM triage t
    JOIN labels l ON l.session = t.session
    JOIN sessions s ON s.session = t.session
    WHERE t.model = ?""", (model,)).fetchall()
if not rows:
    sys.exit(f"No labeled sessions triaged by {model} yet.")

hits_i = hits_s = 0
misses = []
for ip, true_i, true_s, result in rows:
    r = json.loads(result)
    hits_i += r["intent"] == true_i
    hits_s += r["severity"] == true_s
    if r["intent"] != true_i or r["severity"] != true_s:
        misses.append(f"  {ip:<16} said {r['intent']}/{r['severity']:<9} truth {true_i}/{true_s}")

n = len(rows)
print(f"{model}: {n} sessions")
print(f"  intent accuracy:   {hits_i}/{n} = {hits_i / n:.0%}")
print(f"  severity accuracy: {hits_s}/{n} = {hits_s / n:.0%}")
if misses:
    print("Misses:")
    print("\n".join(misses))
