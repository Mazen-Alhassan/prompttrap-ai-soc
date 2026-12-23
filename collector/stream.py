"""Follow the honeypot log over SSH so events arrive within seconds. The laptop always connects out."""
import os, queue, subprocess, threading, time
import machines, store

HOST = os.environ.get("HONEYPOT", "prompttrap")
LOG = "/home/cowrie/cowrie/var/log/cowrie/cowrie.json"
SSH = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=10",
       "-o", "ServerAliveCountMax=3", HOST, f"echo READY; exec sudo tail -n 500 -F {LOG}"]
STATUS_EVERY = 10


def read(pipe, q):
    for line in pipe:
        q.put(line)
    q.put(None)


def follow(conn):
    proc = subprocess.Popen(SSH, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                            text=True, encoding="utf-8", errors="replace")
    q = queue.Queue(maxsize=5000)
    threading.Thread(target=read, args=(proc.stdout, q), daemon=True).start()
    online, last = False, 0
    try:
        while True:
            lines, ended = [], False
            try:
                lines.append(q.get(timeout=1))
                while len(lines) < 500:
                    lines.append(q.get_nowait())
            except queue.Empty:
                pass
            if None in lines:
                ended = True
                lines.remove(None)
            if not online and lines and lines[0].strip() == "READY":
                online, last = True, 0
                lines.pop(0)
                print("connected", flush=True)
            if lines:
                store.add_lines(conn, lines)
            if ended:
                return
            if online and time.time() - last >= STATUS_EVERY:
                store.emit(conn, "device_status", data={**health.read(), "device": "honeypot", "online": True})
                conn.commit()
                last = time.time()
    finally:
        proc.kill()
        proc.wait()


if __name__ == "__main__":
    conn, health = store.connect(), machines.Remote(HOST)
    while True:
        follow(conn)
        store.emit(conn, "device_status", data={"device": "honeypot", "online": False})
        conn.commit()
        print("disconnected, retrying", flush=True)
        time.sleep(5)
