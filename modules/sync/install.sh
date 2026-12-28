# sync: keep this machine in sync with dots every night: pull, then re-run the whole ./install.sh (every module of its
# type), so a new skill, plugin or setting lands everywhere without anyone re-running anything.
#   - where a bb server runs (the Clarity host): a bb script automation in bb's Personal project, so its runs show in
#     bb. bb script automations run only on the server itself, so this can't reach another machine.
#   - anywhere else (the work laptop): the OS scheduler, launchd on macOS, a systemd user timer on Linux. Both catch up a
#     run missed while the machine slept.
# The job's script is rewritten whenever it differs from the one below, so a change here reaches existing machines.
# Unattended, steps that need sudo or a password skip with a warning (can_sudo in lib.sh) instead of failing the run.
when_h=4 when_m=30
path="$HOME/.local/bin:$(dirname "$(command -v git)"):$(dirname "$(command -v node 2>/dev/null || echo /usr/bin/node)"):/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
script="export PATH='$path'; cd '$DOTS_DIR' && git pull --ff-only -q && ./install.sh"
name="dots: keep in sync"
old_name="dots: keep bb in sync"   # until 2026-12-28 it ran only ./install.sh bb

if command -v bb >/dev/null; then bbc() { bb "$@"; }; else bbc() { return 1; }; fi
if bbc plugin list --json >/dev/null 2>&1; then
  personal="$(bbc project list --include-personal --json | jq -r '.[] | select(.kind == "personal") | .id' | head -1)"
  [[ -n "$personal" ]] || fail "no Personal project in bb: no nightly sync"
  list="$(bbc automation list --project "$personal" --json)"
  auto="$(jq -c --arg n "$name" --arg o "$old_name" '[.. | objects | select(.name? == $n or .name? == $o)][0] // empty' <<<"$list")"
  tz="$(timedatectl show -p Timezone --value 2>/dev/null || readlink /etc/localtime 2>/dev/null | sed 's#.*/zoneinfo/##')"
  common=(--name "$name" --cron "$when_m $when_h * * *" --timezone "${tz:-UTC}" --interpreter bash --timeout 900000 --script "$script")
  if [[ -z "$auto" ]]; then
    bbc automation create --project "$personal" "${common[@]}" --working-directory automation-storage >/dev/null \
      || fail "couldn't create the nightly sync automation"
    fix "created nightly automation \"$name\" ($when_h:$when_m ${tz:-UTC})"
  else
    id="$(jq -r .id <<<"$auto")"
    stored="$(jq -r '.execution.storedScriptPath // empty' <<<"$auto")"
    if [[ "$(jq -r .name <<<"$auto")" != "$name" || "$(cat "$stored" 2>/dev/null)" != "$script" \
          || "$(jq -r .execution.timeoutMs <<<"$auto")" != 900000 ]]; then
      bbc automation update "$id" --project "$personal" "${common[@]}" >/dev/null || fail "couldn't update automation $id"
      fix "updated nightly automation \"$name\" to the current script"
    fi
  fi
  ok "nightly sync: bb automation \"$name\" ($when_h:$when_m ${tz:-UTC}): pulls dots, re-runs ./install.sh"
elif [[ "$DOTS_OS" == macos ]]; then
  label="ca.bdon.dots-sync"
  plist="$HOME/Library/LaunchAgents/$label.plist"
  log="$HOME/Library/Logs/dots-sync.log"
  esc="$(sed 's/&/\&amp;/g; s/</\&lt;/g; s/>/\&gt;/g' <<<"$script")"
  want="<?xml version=\"1.0\" encoding=\"UTF-8\"?>
<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">
<!-- Managed by dots modules/sync. -->
<plist version=\"1.0\"><dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key><array><string>/bin/bash</string><string>-c</string><string>$esc</string></array>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>$when_h</integer><key>Minute</key><integer>$when_m</integer></dict>
  <key>StandardOutPath</key><string>$log</string>
  <key>StandardErrorPath</key><string>$log</string>
</dict></plist>"
  if [[ "$(cat "$plist" 2>/dev/null)" != "$want" ]]; then
    mkdir -p "$(dirname "$plist")"; printf '%s\n' "$want" > "$plist"
    launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
    launchctl bootstrap "gui/$(id -u)" "$plist" || fail "launchctl couldn't load $plist"
    fix "nightly sync: launchd job $label"
  fi
  ok "nightly sync: launchd $label ($when_h:$when_m local; log $log)"
else
  units="$HOME/.config/systemd/user"
  svc="[Unit]
Description=dots: keep in sync (managed by dots modules/sync)

[Service]
Type=oneshot
ExecStart=/bin/bash -c \"$script\""
  tmr="[Unit]
Description=dots: keep in sync nightly (managed by dots modules/sync)

[Timer]
OnCalendar=*-*-* $when_h:$when_m:00
Persistent=true

[Install]
WantedBy=timers.target"
  changed=0
  mkdir -p "$units"
  [[ "$(cat "$units/dots-sync.service" 2>/dev/null)" == "$svc" ]] || { printf '%s\n' "$svc" > "$units/dots-sync.service"; changed=1; }
  [[ "$(cat "$units/dots-sync.timer" 2>/dev/null)" == "$tmr" ]] || { printf '%s\n' "$tmr" > "$units/dots-sync.timer"; changed=1; }
  if (( changed )); then systemctl --user daemon-reload; fix "nightly sync: systemd user timer dots-sync"; fi
  systemctl --user is-enabled --quiet dots-sync.timer || systemctl --user enable --now dots-sync.timer >/dev/null
  ok "nightly sync: systemd user timer dots-sync ($when_h:$when_m local; journalctl --user -u dots-sync)"
fi
