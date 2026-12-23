"""Open the honeypot's Telnet door next to its SSH one. Runs on the server, from the laptop:

ssh prompttrap sudo python3 - < honeypot/telnet.py

It copies whatever forwards port 22 to Cowrie, for port 23. Nothing else changes, and running it twice is fine."""
import glob, os, re, shutil, socket, subprocess, sys, time

HOME = os.environ.get("COWRIE_HOME", "/home/cowrie/cowrie")
CFG = f"{HOME}/etc/cowrie.cfg"
SAVED = ["/etc/iptables/rules.v4", "/etc/iptables/rules.v6", "/etc/ufw/before.rules", "/etc/ufw/before6.rules",
         "/etc/nftables.conf", "/etc/rc.local", *glob.glob("/etc/systemd/system/*.service")]


def run(*cmd):
    return subprocess.run(cmd, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)


def for_telnet(rule):
    """The same firewall line for Telnet: door 22 becomes 23, Cowrie's 2222 becomes 2223."""
    return re.sub(r"(dport\s+)22\b", r"\g<1>23", re.sub(r"\b2222\b", "2223", rule))


def can_get_out():
    """Attackers in the honeypot must not be able to reach other machines from it."""
    for where in ("1.1.1.1/80", "1.1.1.1/443", "169.254.169.254/80"):
        if run("runuser", "-u", "cowrie", "--", "timeout", "4", "bash", "-c", f"</dev/tcp/{where}").returncode == 0:
            return where
    return None


def listening(port):
    lines = [x.split() for p in ("/proc/net/tcp", "/proc/net/tcp6") if os.path.exists(p) for x in open(p)]
    return any(x[1].endswith(f":{port:04X}") and x[3] == "0A" for x in lines[1:])  # 0A means listening


def set_config():
    text = open(CFG).read() if os.path.exists(CFG) else ""
    part = re.search(r"(?ms)^\[telnet\][^\n]*\n(.*?)(?=^\[|\Z)", text)
    ours = "enabled = true\nlisten_endpoints = tcp:2223:interface=0.0.0.0\n"
    if part:
        rest = re.sub(r"(?m)^(enabled|listen_endpoints)\s*=.*\n?", "", part.group(1))
        new = text[:part.start(1)] + ours + rest + text[part.end(1):]
    else:
        new = text.rstrip("\n") + ("\n\n" if text.strip() else "") + "[telnet]\n" + ours
    if new != text:
        with open(CFG, "w") as f:
            f.write(new)
        shutil.chown(CFG, "cowrie", "cowrie")
    return text


def open_firewall():
    """Copy the running rules, each right after its original so the order still makes sense."""
    copied = present = 0
    for tool in ("iptables", "ip6tables"):
        saved = run(tool + "-save")
        table, place, rules = None, {}, saved.stdout.splitlines() if saved.returncode == 0 else []
        for line in rules:
            if line.startswith("*"):
                table, place = line[1:].strip(), {}
            if not line.startswith("-A "):
                continue
            chain = line.split()[1]
            place[chain] = place.get(chain, 0) + 1
            twin = for_telnet(line)
            if not re.search(r"\b2222\b", line):
                continue
            if twin in rules:
                present += 1
                continue
            place[chain] += 1
            done = run(tool, "-t", table, "-I", chain, str(place[chain]), *twin.split()[2:])
            if done.returncode:
                sys.exit(f"STOPPED: the firewall said {done.stdout.strip()[:200]}")
            copied += 1
    return copied, present


def keep_after_reboot():
    kept = []
    for path in SAVED:
        if not os.path.isfile(path):
            continue
        with open(path) as f:
            lines = f.read().splitlines()
        wanted = lambda x: re.search(r"\b2222\b", x) and re.search(r"iptables|dport|REDIRECT|redirect", x) and not x.lstrip().startswith("#")
        if not any(wanted(x) for x in lines):
            continue
        out = []
        for x in lines:
            out.append(x)
            if wanted(x) and for_telnet(x) not in lines:
                out.append(for_telnet(x))
        if out != lines:
            shutil.copy2(path, path + ".before-telnet")
            with open(path, "w") as f:
                f.write("\n".join(out) + "\n")
        kept.append(path)
    return kept


def main():
    if os.geteuid():
        sys.exit("STOPPED: run it with sudo")
    if not os.path.isdir(f"{HOME}/etc"):
        sys.exit(f"STOPPED: no Cowrie in {HOME}")
    if not listening(2222):
        sys.exit("STOPPED: the SSH honeypot isn't running on 2222, nothing was changed")
    out = can_get_out()
    if out:
        sys.exit(f"STOPPED: the honeypot can reach {out} on the internet. Nothing was changed, block that first")
    print("ok  the honeypot can't reach other machines")
    before = set_config()
    run("systemctl", "restart", "cowrie")
    until = time.time() + 60
    while time.time() < until and not (listening(2222) and listening(2223)):
        time.sleep(1)
    if not (listening(2222) and listening(2223)):
        with open(CFG, "w") as f:
            f.write(before)
        run("systemctl", "restart", "cowrie")
        sys.exit("STOPPED: Cowrie didn't open the Telnet port, so its settings were put back")
    print("ok  Cowrie answers on SSH and Telnet")
    copied, present = open_firewall()
    if not copied + present:
        sys.exit("STOPPED: couldn't find how port 22 reaches Cowrie, so port 23 isn't forwarded yet")
    print("ok  port 23 goes to the Telnet honeypot")
    kept = keep_after_reboot()
    print(f"ok  survives a reboot ({', '.join(kept)})" if kept else "NOTE  this won't survive a reboot of the server yet")
    try:
        with socket.create_connection(("127.0.0.1", 2223), timeout=10) as s:
            hello = s.recv(64)
    except OSError:
        hello = b""
    print("ok  Telnet says hello" if hello else "NOTE  Telnet is open but didn't say hello")
    print("DONE  the Telnet door is open")


main()
