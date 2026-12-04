#!/usr/bin/env bash
# Install (or update) the Pop's Radio Magisk module (tools/r1/magisk-module-ptt) on an R1,
# restart it, and check that Android uses the module's key layouts for the side button
# (mtk-kpd) and the wheel (och1970_holl_key). Needs root on the R1 (Magisk).
# Works over a cable or over Wi-Fi adb: for an <ip>:5555 serial it reconnects after the
# restart (persist.adb.tcp.port is 5555, set by install-app.sh).
#
# Usage: flash-ptt-module.sh <adb serial>     e.g. flash-ptt-module.sh 192.168.178.81:5555
set -euo pipefail
serial=${1:?Usage: $0 <adb serial>}
adb=(adb -s "$serial")
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
zip="$tmp/popsradio-ptt.zip"
python3 - "$here/magisk-module-ptt" "$zip" <<'EOF'
import os, sys, zipfile
src, out = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    for root, _, files in os.walk(src):
        for f in files:
            p = os.path.join(root, f)
            z.write(p, os.path.relpath(p, src))
EOF
"${adb[@]}" push -q "$zip" /data/local/tmp/popsradio-ptt.zip
"${adb[@]}" shell su -c "'magisk --install-module /data/local/tmp/popsradio-ptt.zip && rm /data/local/tmp/popsradio-ptt.zip'"
# Magisk overlays the module's files at boot, so the new key layouts need a restart.
"${adb[@]}" reboot || true
sleep 15
if [[ $serial == *:* ]]; then
  adb disconnect "$serial" >/dev/null 2>&1 || true
  for _ in $(seq 60); do
    adb connect "$serial" 2>/dev/null | grep -q "^connected to" && break
    sleep 3
  done
fi
timeout 180 "${adb[@]}" wait-for-device || { echo "$serial didn't come back after the restart" >&2; exit 1; }
for _ in $(seq 90); do
  [[ $("${adb[@]}" shell getprop sys.boot_completed | tr -d '\r') == 1 ]] && break
  sleep 2
done
version=$("${adb[@]}" shell su -c "'cat /data/adb/modules/popsradio-ptt/module.prop'" | sed -n 's/^version=//p' | tr -d '\r')
echo "Module: ${version:-not installed}"
input=$("${adb[@]}" shell dumpsys input)
ok=1
for dev in mtk-kpd och1970_holl_key; do
  kl=$(grep -A15 ": $dev\s*$" <<<"$input" | grep -m1 -o 'KeyLayoutFile: \S*' || true)
  echo "$dev: ${kl:-no KeyLayoutFile found}"
  [[ $kl == *"/$dev.kl" ]] || ok=0
done
[[ $ok == 1 ]] || { echo "A device isn't using the module's key layout" >&2; exit 1; }
