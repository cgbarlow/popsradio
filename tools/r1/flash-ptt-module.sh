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
version=$(sed -n 's/^version=//p' "$here/magisk-module-ptt/module.prop")
zip=$(mktemp -d)/popsradio-ptt-$version.zip
(cd "$here/magisk-module-ptt" && zip -qr "$zip" .)
"${adb[@]}" push -q "$zip" /data/local/tmp/popsradio-ptt.zip
"${adb[@]}" shell su -c "'magisk --install-module /data/local/tmp/popsradio-ptt.zip && rm /data/local/tmp/popsradio-ptt.zip'"
rm -r "$(dirname "$zip")"
# Magisk overlays the module's files at boot, so the new key layouts need a restart.
"${adb[@]}" reboot || true
sleep 10
if [[ $serial == *:* ]]; then
  for _ in $(seq 60); do adb connect "$serial" 2>/dev/null | grep -q "connected to" && break; sleep 3; done
fi
"${adb[@]}" wait-for-device
until [[ $("${adb[@]}" shell getprop sys.boot_completed | tr -d '\r') == 1 ]]; do sleep 2; done
echo "Module: $("${adb[@]}" shell su -c "'cat /data/adb/modules/popsradio-ptt/module.prop'" | sed -n 's/^version=//p' | tr -d '\r')"
for dev in mtk-kpd och1970_holl_key; do
  echo "$dev: $("${adb[@]}" shell su -c "'dumpsys input'" | grep -A15 ": $dev\$" | grep -m1 KeyLayoutFile | tr -s ' ' | tr -d '\r')"
done
