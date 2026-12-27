"""Check that everything is running, and what happened while it wasn't. Only reads, never changes anything.
Usage: python3 collector/health.py [days]"""
import json, os, sqlite3, subprocess, sys
from datetime import datetime, timedelta, timezone

DB = os.path.expanduser("~/prompttrap/data/prompttrap.db")
SERVICES = ["pull.timer", "tunnel", "stream", "watch", "dashboard"]
NAMES = {"honeypot": "Cloud server", "laptop": "Laptop", "ai_phone": "AI phone"}
GAP = 120  # seconds without a good report before it counts as down


def when(text):
    t = datetime.fromisoformat(text.replace("Z", "+00:00"))
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


def gaps(good, start, end):
    """Every stretch longer than GAP with no good report."""
    points = [start] + good + [end]
    return [(a, b) for a, b in zip(points, points[1:]) if (b - a).total_seconds() > GAP]


def show(t):
    return t.astimezone().strftime("%b %d %H:%M")


def length(a, b):
    m = round((b - a).total_seconds() / 60)
    return f"{m // 60} h {m % 60} min" if m >= 60 else f"{m} min"


def utc(t):
    return t.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")


def main(days):
    print("SERVICES")
    for s in SERVICES:
        r = subprocess.run(["systemctl", "--user", "is-active", "prompttrap-" + s], capture_output=True, text=True)
        print(f"  {s:12} {r.stdout.strip() or 'unknown'}")

    conn = sqlite3.connect(f"file:{DB}?mode=ro", uri=True, timeout=30)
    end = datetime.now(timezone.utc)
    start = end - timedelta(days=days)
    good = {d: [] for d in NAMES}
    for at, data in conn.execute("SELECT at, data FROM live_events WHERE type = 'device_status' ORDER BY id"):
        at, data = when(at), json.loads(data)
        if at >= start and data.get("online") and data.get("device") in good:
            good[data["device"]].append(at)
    print(f"\nDOWN FOR OVER {GAP // 60} MIN, last {days} days")
    down = {}
    for d, name in NAMES.items():
        first = good[d][0] if good[d] else start
        down[d] = gaps(good[d], first, end)
        now = "online" if good[d] and (end - good[d][-1]).total_seconds() <= GAP else "OFFLINE"
        print(f"  {name:12} now {now}, reports since {show(first) if good[d] else 'never'}")
        for a, b in down[d][-8:]:
            print(f"    {show(a)} to {show(b)}  ({length(a, b)})")

    print("\nSESSIONS")
    missed = sum(conn.execute("SELECT count(*) FROM sessions WHERE start >= ? AND start < ?", (utc(a), utc(b))).fetchone()[0]
                 for a, b in down["honeypot"])
    total, newest = conn.execute("SELECT count(*), max(start) FROM sessions WHERE start >= ?", (utc(start),)).fetchone()
    waiting = conn.execute("""SELECT count(*) FROM sessions s WHERE (s.closed = 1 OR s.end < ?) AND NOT EXISTS
        (SELECT 1 FROM triage t WHERE t.session = s.session AND t.model LIKE '%+live')""",
                           (utc(end - timedelta(minutes=10)),)).fetchone()[0]
    print(f"  {total} in the last {days} days, newest {show(when(newest)) if newest else 'none'}")
    print(f"  {missed} arrived while the laptop couldn't see the server, and were saved anyway")
    print(f"  {waiting} waiting for a verdict")


if __name__ == "__main__":
    main(int(sys.argv[1]) if len(sys.argv) > 1 else 2)
