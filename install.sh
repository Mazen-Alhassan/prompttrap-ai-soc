#!/bin/sh
# Install or update the background services on the laptop
set -e
cd "$(dirname "$0")"
dest=~/.config/systemd/user
mkdir -p "$dest"
systemctl --user disable --now prompttrap-triage.timer 2>/dev/null || true
rm -f "$dest/prompttrap-triage.service" "$dest/prompttrap-triage.timer"
cp collector/*.service collector/*.timer triage/*.service dashboard/*.service "$dest/"
systemctl --user daemon-reload
systemctl --user enable prompttrap-pull.timer prompttrap-tunnel prompttrap-stream prompttrap-watch prompttrap-dashboard
# Free port 8080 if the dashboard was started by hand
pkill -f "dashboard/server.py" || true
systemctl --user restart prompttrap-pull.timer prompttrap-tunnel prompttrap-stream prompttrap-watch prompttrap-dashboard
sleep 5
systemctl --user --no-pager --lines=0 status prompttrap-tunnel prompttrap-stream prompttrap-watch prompttrap-dashboard | grep -E "●|Active"
