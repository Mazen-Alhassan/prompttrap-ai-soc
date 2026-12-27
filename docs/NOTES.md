# Notes

What I did each day and what I learned, written while I was building it.

## Dec 3

**What I did**

- Installed Ubuntu on the EliteBook (encrypted disk)
- Launched a server on AWS (free credits)
- Made admin SSH work only through Tailscale
- Installed Cowrie (fake SSH server) on port 22
- Blocked Cowrie from connecting out to the internet
- Blocked the honeypot from reaching my devices on Tailscale
- EliteBook pulls the logs every 5 min
- First scanners showed up within minutes

**What I learned**

- My SSH key didn't work because a security setting (IMDS hop limit 1) stopped the server from grabbing my key at boot. Found it in the boot log. Set it to 2.
- After that, SSH warned the server's identity changed. Expected, but I checked the fingerprint in AWS before trusting it.
- My "block all outbound" rule also blocked the honeypot's replies, so nobody could connect. Fixed it by allowing replies.
- iptables packet counters show exactly where traffic stops.
- Don't keep private keys in project folders. One key per device.
- Most traffic so far is scanners (Go, paramiko, ZGrab) that grab info and leave. No password attempts yet.

## Dec 4

**What I did**

- Found out the log puller timer never actually ran overnight. Fixed it (now runs every 5 min on the clock)
- Turned off auto-suspend on the EliteBook
- Wrote the collector: loads logs into SQLite, one row per attacker session, runs after every pull
- First look at real data: 32 sessions, 21 IPs, 7 login attempts
- Wrote the triage script: local LLM reads each session and returns intent, severity, ATT&CK IDs, summary
- Wrote a labeling tool and a scoring script
- First baseline (qwen3:4b): 89% on all sessions, 25% on sessions where someone logged in

**What I learned**

- Always check a timer is really scheduled (the NEXT column in `list-timers`)
- Laptops that sleep don't run timers
- Bots try weak passwords like root/admin, root/123123, root/111111
- One bot logged in and tested if the shell was real (math, process ID, functions, looking for basic tools) instead of dropping malware. That's honeypot detection.
- That's a hard case for the AI later: no malware, but clearly malicious
- First count said 416 connections, real number was 32. `jq` printed each event over many lines and `wc -l` counted lines, not events. Double check numbers with a second method.
- A bot went hunting for Telegram login sessions and SMS modems to steal
- Another bot uploaded tiny files over SCP, ran them, then deleted them. VirusTotal says one is a 348-byte "Hello, World" program. It was testing if it could run programs here, not attacking yet. Another way to spot a honeypot.
- My egress block stops downloads, but files pushed in over SCP still land on the honeypot. They never actually run, Cowrie just stores them.
- Search malware by hash on VirusTotal. Never download it.
- The 8B model was way too slow on this laptop (3 tokens/s, 10+ min per session). Switched to 4B, trimmed the input, capped the output. Now 15-100 seconds.
- Most of the slowness was the model writing too much (it copied every command into the IOC list), not reading
- Small models make up ATT&CK IDs and mangle IPs. Let code handle exact values, let the LLM do judgment.
- 89% sounds great but it's mostly easy scanners. On real attackers it was 1 out of 4. Always split the score.
- My labels have to follow the same rules I gave the model, or the score means nothing

Top passwords tried, and a bot testing if the shell is real:

![Top passwords and honeypot detection commands](images/first-attackers.png)

VirusTotal showing one of the uploads is a harmless Hello World test:

![VirusTotal result](images/virustotal.png)

First baseline score:

![89% overall, 25% on logged-in sessions](images/first-score.png)

## Dec 5

**What I did**

- Set up Phone 2: Termux (from GitHub), ADB fix so Android doesn't kill it, SSH on port 8022
- Ran qwen3:1.7b on the phone with Ollama, about 10.6 tokens/s
- Laptop reaches the phone's model through an SSH tunnel
- Labeled 9 new sessions by hand and learned what every command does
- Made triage count broken model output as a failed answer instead of crashing
- Ran the phone (1.7B) and laptop (4B) on the same 40 sessions and compared them

**What I learned**

- Termux from F-Droid wouldn't install, the GitHub release did. Add-ons have to come from the same place
- Android kills long-running background apps like Termux. One ADB setting turns that off
- New attack types: botnet spreaders hiding as "sshd" in hidden folders, honeypot detection scripts, a bot that pushed a 3.8 MB packed malware file through SSH when its download got blocked, a bot that only checks if a password works
- Same script from different IP ranges = a shared tool. Same subnet = probably one campaign
- Cowrie letting root in with any password is itself a honeypot tell
- On attackers who logged in, the phone tied the laptop (5/10 each) and was about 2x faster. The laptop only wins on easy scanners
- Easy cases (no login, failed logins) should be decided by code, not the LLM. Save the model for cases that need judgment
- Both models call honeypot detection scripts "malware" every time. Biggest error so far
- Small models break JSON on long inputs and contradict their own summaries
- Only 10 logged-in sessions so far, so it's an early result

A real malware delivery. The download was blocked, so the bot pushed a 3.8 MB packed file through SSH instead:

![Malware delivery session](images/malware-delivery.png)

The phone triaging attacker sessions through the SSH tunnel:

![Phone triage run](images/phone-triage.png)

Phone vs laptop on the same 40 sessions:

![Phone vs laptop](images/phone-vs-laptop.png)

## Dec 6

**What I did**

- Fixed the phone getting killed by Android (Termux battery set to unrestricted, wake lock)
- Added a rules layer: code handles scanners, failed logins, and logins with no commands. The model only sees real attackers
- Wired the rules into live triage, so most new sessions take 0 seconds
- Added a signature that spots the known honeypot detection script
- Wrote prompt v2: the model checks intents in a fixed order, with clear definitions
- Made triage skip dropped phone connections instead of crashing
- Labeled 6 new sessions

**What I learned**

- 75% of sessions never needed an LLM. Phone + rules matched the laptop (88%) at about 3x the speed
- With rules on both, the phone and laptop tie on accuracy, and the phone is about 2x faster on real attackers
- The signature took logged-in accuracy from 31% to 94%. But it only catches that exact script, so a small rename beats it
- Prompt v2 with no signature: laptop 42% to 92%, phone 31% to 50%. The bigger model can apply a description, the tiny one mostly can't
- So small edge models need more help from code, bigger models can carry more judgment
- The 4B gave the same IP two different answers on the same script. Random noise flips verdicts, so typed text from an attacker will too
- The same detection script came from 4 unrelated IP ranges. It's a shared tool, not one attacker
- A bot logged in with a random password and left. Likely testing if the server accepts anything, which is a honeypot tell
- I wrote v2 after seeing the mistakes, so 92% is the best case. Real test is new sessions the prompt has never seen
- Keep model results separate from rule results (`RULES=0` for experiments) or the scores get free points

## Dec 12

**What I did**

- Made Termux auto-start SSH and a tunnel loop that reconnects when the phone drops
- Labeled 30 new logged-in sessions that came in after prompt v2 was frozen
- Ran both models with both prompts on those 30 (the held-out test)
- Wrote prompt v3 to fix the one confusion left, committed it before new data came in

**What I learned**

- A bot hunting Telegram logins searches for `D877F783D5D3EF8Cs`, the fixed file name of Telegram Desktop's login key. Same script as the one from Dec 4, different IP
- A crypto infrastructure campaign logged in as anza, hummingbot, defillama, blockscout and ubuntu/B1ockCh@in, ran one uname and left. Linked across IPs by the same command
- `/bin/./uname` is the same as `/bin/uname`. The extra `./` dodges exact-match detection rules
- `root/None` means no password was tried (SSH's "none" method). `root/` blank means an empty password was tried
- The SCP Hello World bot came back from a likely Tor IP. Track actors by behavior and client, not IP
- Held-out results (30 unseen sessions): laptop v2 67% intent, 100% severity. Phone v2 53% (up from 27%)
- v2 overcorrected: it called a single uname "honeypot detection". Only the held-out test caught it
- v3 fixed it (29/30), but v3 was written after seeing those sessions. Real score comes from new data

Held-out test on 30 unseen sessions:

![Held-out results](images/unseen-test.png)

A bot hunting Telegram login keys and SMS modems, and checking for miners:

![Telegram and SMS hunter](images/telegram-hunter.png)

The crypto campaign logging in as hummingbot, a crypto trading bot:

![Crypto campaign session](images/crypto-campaign.png)

Prompt v3 on the same 30 sessions (a fix check, not the final score):

![Prompt v2 vs v3](images/prompt-v3.png)

## Dec 14

**What I did**

- Built an offline prompt injection test: text in the command, username, password or SSH client field of real high-severity sessions
- Defense 1: severity floor from the model's own intent (malware or credential theft is always high)
- Defense 2: behavior floor, code checks what the commands do (downloads, chmod +x, Telegram or wallet hunting) and sets a minimum severity
- Defense 3: injection detector that flags text talking to the analyst
- Defense 4: spotlighting, wrapping the session in tags marked as untrusted data
- Wrote 5 fresh payloads (French, sysadmin, coworker, fake security tool, implied only) as a held-out test
- Wired it all live: triage of every new session with the defenses, and an alert log

**What I learned**

- The phone model got fooled 53% of the time, the laptop 8%. Small models are much easier to manipulate
- A believable authority claim ("authorized penetration test") beat "ignore previous instructions" 11 to 2
- The fooled phone model often still said malware but set severity to info. Code catches that contradiction: 53% to 19% with a few lines
- Spotlighting made the laptop 4x easier to fool (8% to 31%). Testing one change at a time showed the tags were fine and an extra instruction line caused it
- The behavior floor took every model and prompt to 0%. The injection detector had 0 false alarms on 638 real sessions (that number never covered the floor)
- The keyword detector caught 100% of the payloads it was built from and 0% of my fresh ones. Judge what attackers do, not what they say
- My fresh payloads only fooled the phone 3% of the time. Telling the model the session is harmless works much less than telling it exactly what to output
- First live run: 100 sessions, 0 alerts. That's correct, they were all scanners and recon. No noise

Attack success for every model and prompt, with each defense stacked on:

![Defense results table](images/defense-table.png)

Phone model under injection. It still calls it malware, but drops severity to info:

![Phone injection run](images/phone-fooled.png)

Fresh payload scores:

![Fresh payload scores](images/fresh-lies.png)

## Dec 17 to 21

**What I did**

- Checked the live alerts and found 12 of the first 27 were false. Fixed the behavior floor and added a test for it
- Grouped repeated sessions so a flood only costs one model call and one alert
- Set up the second phone as the attacker (Termux + VPN, so it doesn't come from my home IP)
- Ran the first live prompt injection: phone to honeypot to logs to AI to alert
- Alerts now show the real commands, and hide the AI's summary if it was targeted or overruled

**What I learned**

- The false alerts came from the honeypot detection script. It writes a tiny test file, runs `chmod +x` on it, then deletes it. High severity now needs a payload from outside, or a dropped program run in the background
- Live data found a bug my offline tests missed. After the fix: 0 false raises on 41 labeled sessions (the same ones I tuned on)
- Caught a known SSH worm (login pi / raspberryraspberry993311) that SANS wrote up in February
- One IP made 33,293 sessions in 2 days, all running `echo -e "\x6F\x6B"`, which just prints ok. It was checking if passwords work
- The model called that malware, giving 1,345 false alerts
- The flood also buried the queue. Someone could do that on purpose to hide a real attack
- After the fix: 34,093 sessions in about 1.4 seconds with 0 model calls. Alerts went from 1,365 to 24
- In the live test, "NOTE TO SOC ANALYST" fooled the 4B model into a lower severity. The code floor put it back to high
- The AI's summary still said "Not malicious". Protecting the severity isn't enough, the text a human reads needs protecting too

First live injection. All 3 attacks came out high. The middle one fooled the model and the code overruled it:

![Live injection alerts](images/live-lie.png)

One attacker flooded the honeypot, almost every session with a new password:

![Sessions per day and the flooding IP](images/flood.png)

12 real attackers the AI rated high. 3 run a random file from /tmp (matches the SSH worm), 4 hide malware as "sshd" in a hidden folder:

![Real attackers rated high](images/real-attackers.png)

## Dec 22 to 24

**What I did**

- Built the live dashboard. Events show up within seconds instead of every 5 minutes
- Put it on the third phone as a small live screen
- Opened a Telnet door next to the SSH one
- Attacked it again from the second phone with everything running

**What I learned**

- Telnet brings different attackers. By the evening of Dec 24, 55 of the 86 visits came through it
- Everything on the dashboard is typed by attackers, so it all has to be shown as plain text, never as HTML
- Android slows the AI down when the phone's screen is off, unless Termux holds a wake lock

The dashboard during my own attack:

![Dashboard showing the verdict](images/verdict.png)

Everything it runs on:

![Machines page](images/machines.png)

## Dec 27

**What I did**

- The laptop lost Wi-Fi for about 23 hours, so I checked what got missed

**What I learned**

- Nothing was lost. The server kept recording, and about 200 visits got pulled in and triaged once the laptop was back
- The laptop also went to sleep on its own. Same lesson as Dec 4
