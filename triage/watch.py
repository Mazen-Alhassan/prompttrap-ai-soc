"""Triage each session as soon as it ends, and report how the laptop and the AI phone are doing."""
import json, os, sys, threading, time, urllib.request
from collections import Counter
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "collector"))
import machines, store, triage

LIVE = triage.KEY.endswith("+live")
# Ended, or silent for 10 minutes. Sessions any live model already judged are never redone.
READY = """(s.closed = 1 OR s.end < strftime('%Y-%m-%dT%H:%M:%S', 'now', '-10 minutes'))"""
DONE = "t.model LIKE '%+live'"


def ai_status():
    try:
        with urllib.request.urlopen(triage.OLLAMA + "/api/tags", timeout=10) as r:
            return any(m["name"] == triage.MODEL for m in json.loads(r.read())["models"])
    except (OSError, ValueError, KeyError):
        return False


state = {}  # last "analyzing" state sent per session, so waiting sessions aren't announced twice


def emit(conn, kind, sid, data):
    if kind == "analyzing":
        if state.get(sid) == data["state"]:
            return
        state[sid] = data["state"]
    elif kind == "verdict":
        state.pop(sid, None)
    store.emit(conn, kind, sid, data)


def report():
    conn, laptop, phone = store.connect(), machines.Local(), machines.Remote(os.environ.get("AI_PHONE", "phone1"))
    while True:
        store.emit(conn, "device_status", data={**laptop.read(), "device": "laptop", "online": True})
        store.emit(conn, "device_status", data={**phone.read(), "device": "ai_phone", "online": ai_status(), "model": triage.MODEL})
        conn.commit()
        time.sleep(10)


if __name__ == "__main__":
    if not LIVE:
        sys.exit("Set TAG=+live")
    conn = store.connect()
    conn.execute("""CREATE TABLE IF NOT EXISTS triage (
        session TEXT, model TEXT, result TEXT, seconds REAL, PRIMARY KEY (session, model))""")
    conn.commit()
    threading.Thread(target=report, daemon=True).start()
    known = triage.load_known(conn)
    print(f"watching with {triage.KEY}", flush=True)
    fails, up = Counter(), True
    while True:
        # One model call per pass, so the newest session is always next in line.
        # With the phone down, code still handles what it can and the rest waits.
        waiting, failed = triage.live(conn, 1 if up else 0, known, emit, READY, DONE, True, fails)
        if failed or not up:
            up = ai_status()
            if not up:
                fails.clear()  # an outage isn't the session's fault
                time.sleep(5)
        time.sleep(1 if waiting else 2)
