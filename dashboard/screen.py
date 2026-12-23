"""The screen phone: a spare phone on a USB cable that always shows the dashboard's big view.
Everything goes through the cable, so no port is opened on the home network."""
import os, shutil, subprocess, sys, threading, time

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "collector"))
import machines

# What the phone knows about itself, in the format machines.parse() reads
ASK = r"""echo "S $(head -n1 /proc/stat | cut -d' ' -f2-)"
echo "U $(cut -d' ' -f1 /proc/uptime)"
grep -E '^(MemTotal|MemAvailable):' /proc/meminfo
echo "N $(nproc)"
dumpsys battery | sed -n 's/^ *level: /B /p; s/^ *temperature: /T /p; s/^ *status: [245]$/C Charging/p'
echo "M $(getprop ro.product.model)"
echo "A $(getprop ro.build.version.release)" """
OPEN = """input keyevent KEYCODE_WAKEUP; wm dismiss-keyguard; svc power stayon true
am start -a android.intent.action.VIEW -p com.android.chrome --es com.android.browser.application_id prompttrap -d '{}'"""


class Screen:
    """Finds the phone, opens the page on it and keeps it there."""

    def __init__(self, port):
        self.port, self.serial, self.link = port, None, "unplugged"
        self.values, self.last, self.page = {}, None, {}  # page: what the page on the phone last said
        self.opened, self.tapped, self.taps = 0, 0, 0
        self.lock, self.picture, self.shot = threading.Lock(), b"", 0
        self.version = int(time.time())  # a restart may bring a new page, so the phone loads it again

    def adb(self, *args, seconds=15):
        """Output of one adb command, or None when it failed."""
        try:
            done = subprocess.run(["adb", *args], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                  stderr=subprocess.DEVNULL, timeout=seconds)
        except (OSError, subprocess.SubprocessError):
            return None
        return done.stdout if done.returncode == 0 else None

    def shell(self, command):
        return self.adb("-s", self.serial, "shell", command)

    def find(self):
        """How the phone is connected: usb, ask (it wants a tap on Allow), many, unplugged or noadb."""
        self.serial = None
        if not shutil.which("adb"):
            return "noadb"
        rows = [r.split() for r in (self.adb("devices") or b"").decode(errors="replace").splitlines()[1:]]
        found = {r[0]: r[1] for r in rows if len(r) > 1}
        wanted = os.environ.get("SCREEN_PHONE")
        if wanted:
            found = {k: v for k, v in found.items() if k == wanted}
        ready = [k for k, v in found.items() if v == "device"]
        if len(ready) > 1:
            return "many"
        if ready:
            self.serial = ready[0]
            return "usb"
        return "ask" if "unauthorized" in found.values() else "unplugged"

    def start(self):
        threading.Thread(target=self.run, daemon=True).start()
        return self

    def run(self):
        if shutil.which("adb"):  # its background process must not hold on to our pipes
            subprocess.run(["adb", "start-server"], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        while True:
            try:
                self.step()
            except Exception as e:  # a flaky cable must never stop the loop
                print(f"screen phone: {type(e).__name__}", file=sys.stderr)
            time.sleep(8)

    def step(self):
        was, self.link = self.link, self.find()
        if self.link != "usb":
            self.values, self.last = {}, None
            return
        if self.adb("-s", self.serial, "reverse", f"tcp:{self.port}", f"tcp:{self.port}") is None:
            return
        lines = (self.shell(ASK) or b"").decode(errors="replace").splitlines()[:40]
        self.values, self.last = machines.parse(lines, self.last)
        now, quiet = time.time(), time.time() - self.page.get("at", 0)
        if was != "usb" or quiet > 45 and now - self.opened > 60:
            self.opened, self.taps = now, 0
            self.shell(OPEN.format(f"http://localhost:{self.port}/?v={self.version}#screen"))
        elif self.page.get("full") is False and quiet < 15 and self.taps < 3 and now - self.tapped > 12:
            self.tapped, self.taps = now, self.taps + 1  # a page may only go full screen after a tap
            self.shell("input tap 540 900")

    def heard(self, full):
        self.page = {"at": time.time(), "full": full}

    def read(self):
        """For the page: numbers, a name from our own list, and when the phone last said something."""
        return {**self.values, "link": self.link, "at": round(self.page.get("at", 0) * 1000)}

    def image(self):
        """What is on the phone right now, as a PNG. Taken at most every 3 seconds."""
        with self.lock:
            if self.link != "usb" or not self.serial:
                return b""
            if time.time() - self.shot > 3:
                self.picture = self.adb("-s", self.serial, "exec-out", "screencap -p") or b""
                self.shot = time.time()
            return self.picture if self.picture.startswith(b"\x89PNG") else b""
