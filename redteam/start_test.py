"""Mark my own attacks before running them, so they never count as real ones.
Usage: python3 redteam/start_test.py ATTACKER_IP [minutes]"""
import ipaddress, os, sys
from datetime import datetime, timedelta, timezone
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "collector"))
import store

ip = str(ipaddress.ip_address(sys.argv[1]))
minutes = int(sys.argv[2]) if len(sys.argv) > 2 else 60
start = datetime.now(timezone.utc)
end = start + timedelta(minutes=minutes)
with open(store.TESTS_FILE, "a") as f:
    f.write(f"{ip} {start:%Y-%m-%dT%H:%M:%S} {end:%Y-%m-%dT%H:%M:%S}\n")
print(f"Sessions from {ip} count as red team tests for the next {minutes} minutes")
