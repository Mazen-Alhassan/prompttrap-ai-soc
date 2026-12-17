# False raises: labeled sessions where the behavior floor would push severity above the human label
import json, os, sqlite3, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "defenses"))
from floors import RANK, behavior_floor

db = sqlite3.connect("data/prompttrap.db")
rows = db.execute("""SELECT s.src_ip, s.commands, l.intent, l.severity
    FROM sessions s JOIN labels l USING(session) WHERE s.n_commands > 0""").fetchall()
bad = []
for ip, cmds, intent, sev in rows:
    floor, why = behavior_floor(json.loads(cmds))
    if floor and RANK[floor] > RANK[sev]:
        bad.append((ip, intent, sev, floor, why))
print(f"floor false raises: {len(bad)}/{len(rows)} labeled sessions with commands")
for ip, intent, sev, floor, why in bad:
    print(f"  {ip:<16} label {intent}/{sev:<7} floor {floor} ({why})")
