"""Load the pulled log files. Backup for stream.py: catches anything missed while it was down."""
import glob, os
import store

RAW = os.path.join(store.BASE, "data/raw/cowrie.json*")
BATCH = 1000

if __name__ == "__main__":
    conn = store.connect()
    conn.execute("CREATE TABLE IF NOT EXISTS ingested (path TEXT PRIMARY KEY, head TEXT, pos INTEGER)")
    added = 0
    for path in sorted(glob.glob(RAW)):
        with open(path, "rb") as f:
            head = f.readline().decode(errors="replace")
            row = conn.execute("SELECT head, pos FROM ingested WHERE path=?", (path,)).fetchone()
            # Same first line means the same file, so continue where the last run stopped
            pos = row[1] if row and row[0] == head and row[1] <= os.path.getsize(path) else 0
            f.seek(pos)
            batch = []
            for line in f:
                if not line.endswith(b"\n"):
                    break  # still being written, read it next time
                pos += len(line)
                batch.append(line.decode(errors="replace"))
                if len(batch) >= BATCH:
                    added += store.add_lines(conn, batch)
                    batch = []
            added += store.add_lines(conn, batch)
        conn.execute("INSERT OR REPLACE INTO ingested VALUES (?,?,?)", (path, head, pos))
        conn.commit()
    store.trim_live(conn)
    conn.commit()
    print(f"{added} new events, {conn.execute('SELECT COUNT(*) FROM sessions').fetchone()[0]} sessions")
