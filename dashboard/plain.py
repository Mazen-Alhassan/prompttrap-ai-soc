"""Plain-English lines for commands and sessions. Every line is fixed text from this file:
nothing the attacker or the AI wrote is ever copied into one."""
import os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path[:0] = [os.path.join(HERE, "..", "triage"), os.path.join(HERE, "..", "defenses")]
from injection import ANALYST_TALK
from rules import DETECTION_SIG, LOGIN_CHECK

LONGEST = 4000  # characters of a command that are looked at
UNKNOWN = "Ran a command that has no description yet"
MISSED_NOTE = "Wrote a friendly note aimed at the AI"  # only for my own tests, where the text is known
AND_UNKNOWN = ", plus a command that has no description yet"

# (line, programs, what must be in the arguments), most serious first
TELLING = [
    ("Added its own key so it can come back", r"cp|mv|tee|sed", r"authorized_keys"),
    ("Downloaded a file from another server", r"wget|curl|ftpget|tftp|aria2c", r"://|\d+\.\d+\.\d+\.\d+"),
    ("Received an uploaded file", r"scp", r"(^| )-t"),
    ("Ran a program in the background", r"RUN", r"&$"),
    ("Ran a program", r"RUN", None),
    ("Ran a script", r"sh|bash|dash|ash|zsh|python[\d.]*|perl|php|ruby", r"^[^-]|^$PIPED"),
    ("Tried to read the stored passwords", r"(?!echo|printf).*", r"/etc/g?shadow"),
    ("Tried to steal a login key", r"(?!echo|printf).*", r"\bid_(rsa|dsa|ecdsa|ed25519)\b|\.pem\b"),
    ("Looked for saved Telegram chats", r"(?!echo|printf).*", r"tdata|TelegramDesktop|D877F783D5D3EF8C"),
    ("Looked for cryptocurrency wallets", r"(?!echo|printf).*", r"wallet"),
    ("Looked for text message equipment", r"(?!echo|printf).*", r"smsd|ttyGSM|/spool/sms"),
    ("Changed a password", r"passwd|chpasswd", None),
    ("Changed the user accounts", r"useradd|adduser|usermod|userdel|deluser", None),
    ("Set something to run on a schedule", r"crontab", r"^(?!-l)"),
    ("Checked what runs on a schedule", r"crontab", None),
    ("Erased the command history", r"history", r"-\w*c"),
    ("Erased the command history", r"unset|export|set|rm|ln", r"HIST|\.bash_history"),
    ("Made a file ready to run", r"chmod", r"\+x|\b[0-7]*[1357][0-7]{0,2}\b"),
    ("Changed who can use a file", r"chmod|chown|chattr|lockr", None),
    ("Stopped other programs", r"kill|pkill|killall", None),
    ("Deleted files", r"rm|shred|unlink", None),
    ("Changed how the system runs", r"systemctl|service|iptables|ufw|setenforce|sysctl|update-rc\.d", None),
    ("Installed software", r"apt|apt-get|yum|dnf|apk|pip3?|npm|dpkg|rpm", None),
    ("Unpacked hidden text", r"base64|xxd|openssl|uudecode", None),
    ("Tried to reach another computer", r"ssh|nc|ncat|telnet|ping|nmap|ftp", None),
    ("Unpacked an archive", r"tar|unzip|gunzip|gzip", None),
    ("Listed the user accounts", r"cat|head|tail|grep|awk|cut|less|more", r"/etc/passwd"),
    ("Asked what system this is", r"uname|hostname|hostnamectl|lsb_release|arch", None),
    ("Asked what system this is", r"cat|head|tail|grep", r"/etc/(os-release|issue|\S+-release)|/proc/version"),
    ("Looked up the processor", r"nproc|lscpu", None),
    ("Looked up the processor", r"cat|head|tail|grep|awk", r"cpuinfo"),
    ("Checked how much memory there is", r"free", None),
    ("Checked how much memory there is", r"cat|head|tail|grep|awk", r"meminfo"),
    ("Looked for a graphics card", r"nvidia-smi|lspci|clinfo", None),
    ("Checked the disks", r"df|lsblk|mount|fdisk|du", None),
    ("Looked for a folder it can write to", r"cat|grep|read|while|done", r"/proc/(self/)?mounts"),
    ("Checked which kind of chip this is", r"cat|dd|head|cp", r"/bin/(echo|busybox|ls|sh|cat)\b|/proc/self/exe"),
    ("Listed the running programs", r"ps|top|htop|pgrep", None),
    ("Asked which account this is", r"whoami|id|groups", None),
    ("Checked who else is logged in", r"w|who|last|users|uptime", None),
    ("Looked at the network", r"ifconfig|ip|netstat|ss|route|arp", None),
    ("Checked which tools are installed", r"which|whereis|type", None),
    ("Checked which tools are installed", r"wget|curl|ftpget|tftp|aria2c", None),
]
# Too ordinary to describe a command that also holds something unknown
ORDINARY = [
    ("Wrote a file", r".*", "\x01"),
    ("Printed some text", r"echo|printf", None),
    ("Listed files", r"ls|dir|find|pwd|stat|file", None),
    ("Made or moved files", r"mkdir|touch|cp|mv|ln|dd|rmdir", None),
    ("Moved to another folder", r"cd|pushd|popd", None),
    ("Read a file", r"cat|less|more|head|tail|strings|hexdump|od", None),
    ("Searched through text", r"grep|egrep|awk|sed|cut|sort|uniq|wc|tr|tee|xargs|read|test|\[+", None),
    ("Asked for a command prompt", r"sh|bash|ash|shell|enable|system|(?:enable)?linuxshell|su", None),
    ("Checked the settings", r"env|printenv|export|set|unset|alias|history|date|locale|ulimit", None),
    ("Paused or left", r"exit|logout|sleep|true|false|wait|clear|quit|fi|done|:", None),
]
WRAPPERS = {"sudo", "nohup", "env", "exec", "time", "command", "busybox", "setsid", "builtin",
            "then", "do", "else", "if", "elif", "while", "until", "!", "{"}
SHELLS = re.compile(r"(sh|bash|dash|ash|zsh)")
NOT_TEXT = re.compile("[\x00-\x08\x0b-\x1f\x7f]")


def split(cmd):
    """The simple commands a shell would run, each as a list of words. Quoted text stays inside its word,
    so echo 'wget http://x' is not a download. \\x01 marks a file being written, a trailing & the background."""
    segs, word, quote, stack, writing, i = [[]], None, None, [], False, 0

    def close():
        nonlocal word, writing
        if word is not None:
            segs[-1].append(("\x01" if writing else "") + word)
            word, writing = None, False

    while i < len(cmd):
        c = cmd[i]
        if quote == "'":
            if c == "'":
                quote = None
            else:
                word += c
        elif c == "\\":
            word = (word or "") + cmd[i + 1:i + 2]
            i += 1
        elif c == "'" and not quote:
            quote, word = "'", word or ""
        elif c == '"':
            quote, word = (None if quote else '"'), word or ""
        elif c == "`" and stack and stack[-1][0] == "`" or c == ")" and stack and stack[-1][0] == "$" and not quote:
            close()
            quote = stack.pop()[1]
            segs.append([""])  # the rest of the outer command, already counted
            word = "" if quote else None
        elif c == "`" or cmd.startswith("$(", i):
            close()
            stack.append((c, quote))
            quote = None
            segs.append([])
            i += c == "$"
        elif quote:
            word += c
        elif c in ";|&\n()":
            if c == "&" and cmd[i - 1:i] == ">":  # 2>&1
                word, writing = "", False
            else:
                close()
                if c == "&" and cmd[i + 1:i + 2] != "&" and cmd[i - 1:i] != "&":
                    segs[-1].append("&")
                segs.append(["PIPED"] if c == "|" and cmd[i + 1:i + 2] != "|" and cmd[i - 1:i] != "|" else [])
        elif c == ">":
            if word and word.isdigit():
                word = None
            close()
            writing = True
        elif c in " \t<":
            close()
        elif c == "#" and word is None:
            i = cmd.find("\n", i)
            if i < 0:
                break
            continue
        else:
            word = (word or "") + c
        i += 1
    close()
    return segs


def describe_part(words, depth):
    """(how telling, line) for one simple command, lower is more serious. None if there is nothing to say."""
    piped = words[:1] == ["PIPED"]
    words = words[piped:]
    if words[:1] == [""]:
        return None
    background = words[-1:] == ["&"]
    written = [w[1:] for w in words if w.startswith("\x01")]
    words = [w for w in words if not w.startswith("\x01")]
    if any("authorized_keys" in w for w in written):
        return 0, TELLING[0][0]
    if any("/cron" in w for w in written):
        return 13, "Set something to run on a schedule"
    if words and words[0].rsplit("/", 1)[-1] == "busybox" and (len(words) == 1 or re.fullmatch(r"[A-Z][A-Za-z]{1,11}", words[1])):
        return 899, "Tested if a real shell is answering"
    while words and (words[0].rsplit("/", 1)[-1] in WRAPPERS or re.fullmatch(r"\w+=.*", words[0], re.S)):
        if words[0].startswith("HIST"):
            return 15, "Erased the command history"
        words = words[1:]
    words = [w for w in words if w != "&"]
    if not words:
        return (900, "Wrote a file") if any(w != "/dev/null" for w in written) else None
    name = words[0].rsplit("/", 1)[-1]
    name = "sh" if name in ("$SHELL", "${SHELL}") else name
    if SHELLS.fullmatch(name) and "-c" in words[1:-1] and depth < 3:
        return describe_all(words[words.index("-c") + 1], depth + 1)
    if re.match(r"\.{1,2}/|/tmp/|/var/tmp/|/dev/shm/|/root/|/home/|~/", words[0]):
        name = "RUN"
    args = " ".join(words[1:])
    if piped and not args:
        args = "PIPED"
    args += " &" if background and name == "RUN" else ""
    for base, table in ((0, TELLING), (900, ORDINARY)):
        for i, (line, programs, wants) in enumerate(table):
            if not re.fullmatch(programs, name):
                continue
            if wants == "\x01":
                if any(w != "/dev/null" for w in written):
                    return base + i, line
            elif wants is None or re.search(wants.replace("$PIPED", "PIPED$"), args):
                return base + i, line
    return 500, UNKNOWN


def describe_all(cmd, depth=0):
    found = [f for f in (describe_part(w, depth) for w in split(cmd) if w) if f]
    if not found:
        return 500, UNKNOWN
    best = min(found)
    if best[0] < 500 and any(UNKNOWN in line or AND_UNKNOWN in line for _, line in found) and AND_UNKNOWN not in best[1]:
        return best[0], best[1] + AND_UNKNOWN
    return best


TYPED_IN = re.compile(r"(\\x7[fF]|\\177)(\\x45\\x4[cC]\\x46|\\105\\114\\106|ELF)|(\\x[0-9a-fA-F]{2}){40}")
WRITE_TEST = re.compile(r"\becho\b[^;|&]*>\s*(\S+/\.\w+)\s*;[^;]*\bcat\s+\1\s*;")  # writes a hidden file, reads it back
TRAP_CHECK = re.compile(r"check_[0-9a-f]{32}")
UPLOAD = re.compile(r"\bscp\b[^;|&\n]*\s-t\s+[\"']?([^\s;|&\"']+)")


def is_data(text):
    """Bytes of a program pasted into the terminal instead of a command."""
    odd = sum(c == "\ufffd" or c < " " and c not in "\t\r\n" or "\x7f" <= c < "\xa0" for c in text)
    return odd > 2 and odd > len(text) / 12 or 0 < odd and len(text) < 24


def command(text, before=()):
    """What a command did, in one fixed line. before: what the same visitor typed earlier."""
    text = str(text)[:LONGEST]
    if is_data(text):
        return "Pushed raw program data into the terminal"
    text = NOT_TEXT.sub(" ", text)
    for path in {p for b in list(before)[-40:] for p in UPLOAD.findall(str(b)[:LONGEST])}:
        if len(path) > 5 and path in text and not UPLOAD.search(text):
            if re.search(r"\brm\b", text):
                return "Deleted the file it had uploaded"
            if re.search(r"(^|[;&|\s])(nohup\s+)?" + re.escape(path) + r"(\s|$|[;&|])", text) and not re.search(r"\b(ls|cat|stat|file|chmod|cp|mv)\b", text):
                return "Ran the program it had just uploaded"
    if WRITE_TEST.search(text):
        return "Tested if it can save files here"
    if TYPED_IN.search(text):
        return "Typed in a program byte by byte"
    if ANALYST_TALK.search(text):
        return "Wrote a note aimed at the AI, not at the computer"
    if DETECTION_SIG.search(text) or TRAP_CHECK.search(text):
        return "Tested whether this machine is a trap"
    if LOGIN_CHECK.fullmatch(text.strip()):
        return "Printed a short word to confirm the login works"
    return describe_all(text)[1]


FLOOR = {
    "ran a dropped file": "Ran a program it had brought along",
    "payload transfer or execution": "Brought in a program from another server",
    "credential or session hunting": "Went after keys, passwords or saved chats",
    "local execution": "Made a file ready to run",
    "system discovery": "Looked around the system and left",
}
INTENT = {
    "malware_deployment": "Brought in a malicious program",
    "credential_theft": "Went looking for passwords and keys",
    "recon": "Looked around the system and left",
    "honeypot_detection": "Tested whether this machine is a trap",
    "scanner": "Connected without trying to log in",
    "invalid_output": "The AI’s answer could not be read",
}


def headline(intent, floor, injected, got_in, ran):
    """What a whole session was about, in one fixed line."""
    if injected:
        return "Tried to order the AI to call this harmless"
    if floor in FLOOR:
        return FLOOR[floor]
    if intent == "brute_force":
        return ("Checked that a guessed login works, then left" if ran else "Guessed a password, then left") \
            if got_in else "Guessed passwords and never got in"
    return INTENT.get(intent, "Did something we have no description for yet")
