"""Load Cowrie logs into SQLite and build one row per attacker session."""
import glob, hashlib, json, os, sqlite3

BASE = os.path.expanduser("~/prompttrap")
RAW = os.path.join(BASE, "data/raw/cowrie.json*")
DB = os.path.join(BASE, "data/prompttrap.db")
IGNORE_FILE = os.path.join(BASE, "data/ignore_ips.txt")


def load_ignore():
    ips = {"127.0.0.1"}
    if os.path.exists(IGNORE_FILE):
        with open(IGNORE_FILE) as f:
            ips |= {line.strip() for line in f if line.strip()}
    return ips


def ingest(conn, ignore):
    conn.execute("""CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY, session TEXT, ts TEXT,
        eventid TEXT, src_ip TEXT, raw TEXT)""")
    added = 0
    for path in sorted(glob.glob(RAW)):
        with open(path, encoding="utf-8", errors="replace") as f:
            for line in f:
                line = line.strip()
                try:
                    e = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if e.get("src_ip") in ignore:
                    continue
                # Attacker text is only ever passed as a parameter, never formatted into SQL
                cur = conn.execute(
                    "INSERT OR IGNORE INTO events VALUES (?,?,?,?,?,?)",
                    (hashlib.sha256(line.encode()).hexdigest(), e.get("session"),
                     e.get("timestamp"), e.get("eventid"), e.get("src_ip"), line))
                added += cur.rowcount
    conn.commit()
    return added


def build_sessions(conn):
    conn.execute("DROP TABLE IF EXISTS sessions")
    conn.execute("""CREATE TABLE sessions (
        session TEXT PRIMARY KEY, src_ip TEXT, start TEXT, end TEXT,
        client TEXT, hassh TEXT, logins TEXT, login_ok INTEGER,
        commands TEXT, n_commands INTEGER, urls TEXT)""")
    s = {}
    for sid, raw in conn.execute("SELECT session, raw FROM events ORDER BY ts"):
        e = json.loads(raw)
        ev = e.get("eventid", "")
        d = s.setdefault(sid, {"ip": e.get("src_ip"), "start": e.get("timestamp"),
                               "client": None, "hassh": None, "logins": [],
                               "ok": 0, "cmds": [], "urls": []})
        d["end"] = e.get("timestamp")
        if ev == "cowrie.client.version":
            d["client"] = e.get("version")
        elif ev == "cowrie.client.kex":
            d["hassh"] = e.get("hassh")
        elif ev.startswith("cowrie.login"):
            d["logins"].append(f"{e.get('username')}/{e.get('password')}")
            d["ok"] |= ev == "cowrie.login.success"
        elif ev == "cowrie.command.input":
            d["cmds"].append(e.get("input", ""))
        elif ev.startswith("cowrie.session.file_download") and e.get("url"):
            d["urls"].append(e["url"])
    conn.executemany("INSERT INTO sessions VALUES (?,?,?,?,?,?,?,?,?,?,?)", [
        (sid, d["ip"], d["start"], d["end"], d["client"], d["hassh"],
         json.dumps(d["logins"]), int(d["ok"]), json.dumps(d["cmds"]),
         len(d["cmds"]), json.dumps(d["urls"])) for sid, d in s.items()])
    conn.commit()
    return len(s)


if __name__ == "__main__":
    conn = sqlite3.connect(DB)
    added = ingest(conn, load_ignore())
    print(f"{added} new events, {build_sessions(conn)} sessions")
