"""Readings from each machine: processor, memory, temperature, battery and uptime.
Only numbers are kept from the honeypot and the phone, so neither can send text to the dashboard.
The phone's model number is only used to look its name up in the list below."""
import glob, os, re, shutil, subprocess, threading, time

SSH = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=10", "-o", "ServerAliveCountMax=3"]
# Runs on the other machine every 10 seconds. What it can't read is left out
SCRIPT = r"""while :; do
echo "S $(head -n1 /proc/stat 2>/dev/null | cut -d' ' -f2-)"
echo "U $(cut -d' ' -f1 /proc/uptime 2>/dev/null)"
grep -E '^(MemTotal|MemAvailable):' /proc/meminfo 2>/dev/null
echo "D $(df -Pk "$HOME" 2>/dev/null | tail -n1 | tr -s ' ' | cut -d' ' -f5)"
echo "N $(nproc 2>/dev/null)"
b=/sys/class/power_supply/battery
echo "B $(cat $b/capacity 2>/dev/null)"
echo "T $(cat $b/temp 2>/dev/null)"
echo "C $(cat $b/status 2>/dev/null)"
echo "M $(/system/bin/getprop ro.product.model 2>/dev/null)"
echo "A $(/system/bin/getprop ro.build.version.release 2>/dev/null)"
echo E; sleep 10; done"""

PHONES = {"SM-G780": "Samsung Galaxy S20 FE", "SM-G781": "Samsung Galaxy S20 FE 5G"}  # by the start of the model number


def number(text):
    try:
        return round(float(text), 1)
    except (TypeError, ValueError):
        return None


def busy(stat, last):
    """Processor use between two readings of /proc/stat, as (percent, reading to compare with next time)."""
    try:
        now = [int(x) for x in stat.split()[:8]]
    except ValueError:
        return None, last
    if len(now) < 5:
        return None, last
    total, idle = sum(now), now[3] + now[4]
    if not last or total <= last[0]:
        return None, (total, idle)
    return round(100 * (1 - (idle - last[1]) / (total - last[0]))), (total, idle)


def parse(lines, last):
    out, mem = {}, {}
    for line in lines:
        key, _, rest = line.strip().partition(" ")
        rest = rest.strip()
        if key == "S":
            out["cpu"], last = busy(rest, last)
        elif key == "U":
            out["up"] = number(rest)
        elif key in ("MemTotal:", "MemAvailable:"):
            mem[key] = number(rest.split()[0]) if rest else None
        elif key == "D":
            out["disk"] = number(rest.rstrip("%"))
        elif key == "N":
            out["cores"] = number(rest)
        elif key == "B":
            out["battery"] = number(rest)
        elif key == "T":  # Android counts in tenths of a degree
            out["temp"] = round(number(rest) / 10, 1) if number(rest) else None
        elif key == "C" and rest:
            out["charging"] = rest in ("Charging", "Full", "Not charging")  # plugged in, whether or not it needs power
        elif key == "M" and rest[:7] in PHONES:
            out["name"] = PHONES[rest[:7]]
        elif key == "A" and re.fullmatch(r"\d{1,2}(\.\d)?(\.\d)?", rest):
            out["android"] = int(rest.split(".")[0])
    if mem.get("MemTotal:") and mem.get("MemAvailable:"):
        out["mem_total"] = round(mem["MemTotal:"] / 1048576, 1)
        out["mem"] = round((mem["MemTotal:"] - mem["MemAvailable:"]) / 1048576, 1)
    return {k: v for k, v in out.items() if v is not None}, last


class Remote:
    """Keeps the newest readings from another machine over one SSH connection."""

    def __init__(self, host):
        self.host, self.values, self.at = host, {}, 0
        threading.Thread(target=self.run, daemon=True).start()

    def run(self):
        while True:
            last, lines = None, []
            proc = subprocess.Popen(SSH + [self.host, SCRIPT], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                    stderr=subprocess.DEVNULL, text=True, errors="replace")
            for line in proc.stdout:
                if line.strip() == "E":
                    self.values, last = parse(lines, last)
                    self.at, lines = time.time(), []
                elif len(lines) < 50:
                    lines.append(line[:2000])
            proc.wait()
            time.sleep(15)

    def read(self):
        return self.values if time.time() - self.at < 45 else {}


def first(paths):
    for path in paths:
        try:
            with open(path) as f:
                return f.read().strip()
        except OSError:
            pass
    return None


class Local:
    """The laptop this runs on."""

    def __init__(self):
        self.last = None
        self.name = (first(["/sys/class/dmi/id/product_name"]) or "Laptop")[:40]
        chips = {first([p]): os.path.dirname(p) for p in glob.glob("/sys/class/hwmon/*/name")}
        self.heat = next((f"{chips[c]}/temp1_input" for c in ("k10temp", "coretemp", "zenpower", "acpitz") if c in chips), None)
        self.battery = next(iter(glob.glob("/sys/class/power_supply/BAT*")), None)

    def read(self):
        lines = ["S " + (first(["/proc/stat"]) or "").split("\n")[0].removeprefix("cpu").strip(),
                 "U " + (first(["/proc/uptime"]) or "").split(" ")[0]]
        lines += [x for x in (first(["/proc/meminfo"]) or "").split("\n") if x.startswith(("MemTotal", "MemAvailable"))]
        out, self.last = parse(lines, self.last)
        disk = shutil.disk_usage(os.path.expanduser("~"))
        out.update(name=self.name, cores=os.cpu_count(), disk=round(100 * disk.used / disk.total))
        heat = number(first([self.heat])) if self.heat else None
        if heat:
            out["temp"] = round(heat / 1000, 1)
        if self.battery:
            out["battery"] = number(first([self.battery + "/capacity"]))
            out["charging"] = first([self.battery + "/status"]) != "Discharging"
        return {k: v for k, v in out.items() if v is not None}
