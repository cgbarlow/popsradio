#!/usr/bin/env bash
# The iPhone signing in on the simulator (#325), against a local Channel service with
# Cloudflare Access, and its Managed OAuth, played by android/ci/play-access.mjs. Run from ios/
# with the simulator booted, the debug app installed, and `wrangler dev` started with
# ADMIN_PLACEHOLDER on and ACCESS_CERTS_URL=http://127.0.0.1:$CERTS_PORT/certs:
#
#   BASE=http://127.0.0.1:8787 TOKEN=... SIM_UDID=... OUT=build/sign-in bash ci/sign-in.sh
#
#   ACCESS_PORT  where Access is played, 8843 unless set (the simulator shares this machine's network)
#   CERTS_PORT   where its certs are served, 8798 unless set: wrangler dev's ACCESS_CERTS_URL
#
# 1. A new iPhone (no key, no settings): the pairing screen, with "Or sign in, if an Admin has
#    added you" and Sign in beneath the code.
# 2. Sign in, tapped by the debug build (POPSRADIO_TEST_SIGN_IN): it finds Access from the
#    sign-in URL's 401, registers, and runs the authorization-code flow with PKCE S256. CI can't
#    tap through ASWebAuthenticationSession, so POPSRADIO_TEST_WEB_AUTH=direct follows the
#    authorize URL's redirect in the app, as the sheet would with the Person signed in at Access.
#    The app swaps the code for a token, sends POST /radio/sign-in with `Authorization: Bearer`
#    and no Origin, and revokes the token. The Person has no Channels yet: "Signed in as ….
#    Ask an Admin to give you Channels", and no Pairing code.
# 3. The Owner gives the Person a Channel: within 15 s the app joins it by reference.
# 4. A Turn (POPSRADIO_TEST_TURN, a tone): the scripted Member Nana hears it.
# 5. Sign out from the settings, asked once (POPSRADIO_TEST_SIGN_OUT): off the Channel, a new
#    Radio key, and the pairing screen with a new code. Nana sees it leave.
set -euo pipefail

: "${BASE:?}" "${TOKEN:?}" "${SIM_UDID:?}" "${OUT:?}"
ACCESS_PORT=${ACCESS_PORT:-8843}
CERTS_PORT=${CERTS_PORT:-8798}
here=$(cd "$(dirname "$0")/../.." && pwd)
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd) # absolute: simctl launch --stderr refuses to launch with a relative path
log="$OUT/app.log"
: > "$log"
RUN=$(head -c 4 /dev/urandom | od -An -tx1 | tr -d ' \n')
EMAIL="pat-$RUN@example.com"
NAME="Pat iPhone $RUN"
CH="ios-325-$RUN"
APP_ID=nz.chrisbarlow.popsradio

fail() { echo "FAILED: $*"; echo "--- the app"; cat "$log" || true; echo "--- Access"; cat "$OUT/access.log" || true; exit 1; }
from=1
mark() { from=$(( $(wc -l < "$log") + 1 )); }
# Waits up to $1 s for a line matching $2 (extended regex) since the last mark.
seen() { for _ in $(seq 1 $(( $1 * 2 ))); do tail -n +"$from" "$log" | grep -qE "$2" && return 0; sleep 0.5; done; return 1; }
shot() { xcrun simctl io "$SIM_UDID" screenshot "$OUT/$1.png" > /dev/null 2>&1; echo "Screenshot $1.png"; }
accessState() { curl -s "http://127.0.0.1:$ACCESS_PORT/_test/state"; }

# A Channel of this run's own, and Nana on it. TEMPORARY(hack day): the shared test token on the admin API, CI's throwaway one.
status=$(curl -s -o "$OUT/admin.json" -w '%{http_code}' -X POST -H 'Content-Type: application/json' \
  --data "{\"name\":\"$CH\"}" "$BASE/admin/channels?token=$TOKEN")
[ "$status" = 201 ] || { cat "$OUT/admin.json"; fail "couldn't make #$CH: HTTP $status"; }
ref=$(jq -r .ref "$OUT/admin.json")
BASE=$BASE TOKEN=$TOKEN nohup node "$here/ios/ci/second-member.mjs" "$CH" Nana > "$OUT/nana.log" 2>&1 &
nana=$!

# Access, played, with the Person in the first Account and no Channels yet.
BASE=$BASE PORT=$ACCESS_PORT CERTS_PORT=$CERTS_PORT PUBLIC="http://127.0.0.1:$ACCESS_PORT" EMAIL="$EMAIL" CHANNELS="$ref" \
  nohup node "$here/android/ci/play-access.mjs" > "$OUT/access.log" 2>&1 &
access=$!
# Keeps the script's own exit status: a failure must fail the step.
trap 'rc=$?; kill "$nana" "$access" 2> /dev/null || true; exit $rc' EXIT
for _ in $(seq 1 30); do grep -q "Access is up" "$OUT/access.log" && break; kill -0 "$access" 2>/dev/null || break; sleep 0.5; done
grep -q "Access is up" "$OUT/access.log" || fail "Access didn't start"
cat "$OUT/access.log"

# 1. A new iPhone: no hack day settings (CI's earlier steps pass them for each launch, never
#    saved), and a new Radio key, which the debug build makes with POPSRADIO_TEST_NEW_KEY, since
#    the Keychain outlives the app.
xcrun simctl terminate "$SIM_UDID" "$APP_ID" 2> /dev/null || true
sleep 1
launch() {
SIMCTL_CHILD_OS_ACTIVITY_DT_MODE=enable \
SIMCTL_CHILD_POPSRADIO_TEST_NEW_KEY=1 \
SIMCTL_CHILD_POPSRADIO_SERVICE="$BASE" \
SIMCTL_CHILD_POPSRADIO_SIGN_IN="http://127.0.0.1:$ACCESS_PORT/radio/sign-in" \
SIMCTL_CHILD_POPSRADIO_TEST_WEB_AUTH=direct \
SIMCTL_CHILD_POPSRADIO_TEST_SIGN_IN=10 \
SIMCTL_CHILD_POPSRADIO_TEST_SIGN_IN_NAME="$NAME" \
SIMCTL_CHILD_POPSRADIO_TEST_TURN=3 \
SIMCTL_CHILD_POPSRADIO_TEST_TURN_AFTER=4 \
SIMCTL_CHILD_POPSRADIO_TEST_SIGN_OUT=12 \
  xcrun simctl launch --stderr="$log" "$SIM_UDID" "$APP_ID" > /dev/null
}
# A refused launch is usually the app ending at once: say why, from its crash report and its own log.
crashed() {
  r=$(ls -t ~/Library/Logs/DiagnosticReports/PopsRadio* 2> /dev/null | head -1)
  [ -n "$r" ] && { echo "--- $r"; head -c 6000 "$r"; echo; } || echo "No crash report"
  xcrun simctl spawn "$SIM_UDID" log show --last 2m --style compact --predicate 'process == "PopsRadio"' | tail -40 || true
}
launch || { crashed; sleep 5; launch; } || { crashed; fail "the app didn't launch"; }
seen 30 "^PAIRING waiting [2-9A-HJKMNP-TV-Z]{6}$" || fail "no Pairing code"
code1=$(sed -nE 's/^PAIRING waiting ([2-9A-HJKMNP-TV-Z]{6})$/\1/p' "$log" | tail -1)
echo "The pairing screen, code $code1"
# The mark goes here, before the screenshot: the debug build taps Sign in 10 s after it starts,
# and the pairing screen and a slow screenshot can take most of that, so a mark after the
# screenshot can land after the tap and miss it (as it did on run 47576933340).
mark
sleep 2 # the QR code drawn
shot sign-in-1-pairing

# 2. Sign in. (Each wait reads from the mark, set before the line it waits for can come.)
seen 30 "^PopsRadio: test: tapping Sign in$" || fail "the debug build didn't tap Sign in"
seen 30 "^PopsRadio: Sign in: the provider gave a token$" || fail "no token from the played browser sheet"
seen 15 "^PopsRadio: Signed in as $EMAIL, in .+, as $NAME$" || fail "didn't sign in"
seen 15 "^PopsRadio: No Channels yet: Signed in as $EMAIL\. Ask an Admin to give you Channels$" || fail "no 'Ask an Admin to give you Channels'"
mark # from here, signed in: no Pairing code
grep -E "^PopsRadio: (Sign in|Signed in|No Channels)" "$log"
sleep 1
shot sign-in-2-no-channels
tail -n +"$from" "$log" | grep -q "^PAIRING waiting" && fail "it asked for a Pairing code while signed in"
state=$(accessState)
echo "Access saw: $state"
[ "$(echo "$state" | jq '.registered')" = 1 ] || fail "the app didn't register once"
[ "$(echo "$state" | jq '.authorized')" = 1 ] || fail "no authorization with PKCE S256"
[ "$(echo "$state" | jq '.refusedAuthorize | length')" = 0 ] || fail "an authorization was refused"
[ "$(echo "$state" | jq '.tokens')" = 1 ] || fail "no token swapped for the code"
[ "$(echo "$state" | jq '.signIns | length')" = 1 ] || fail "not one sign-in with a Bearer token"
[ "$(echo "$state" | jq '.signIns[0].status')" = 200 ] || fail "the sign-in wasn't 200"
[ "$(echo "$state" | jq '.signIns[0].origin')" = null ] || fail "the app sent an Origin"
[ "$(echo "$state" | jq '.refusedSignIns')" = 1 ] || fail "discovery didn't start from the sign-in URL's 401"
for _ in $(seq 1 10); do [ "$(accessState | jq '.revoked')" = 1 ] && break; sleep 0.5; done
[ "$(accessState | jq '.revoked')" = 1 ] || fail "the token wasn't revoked"
echo "Discovery from the 401, a public client, PKCE S256, Bearer with no Origin, and the token revoked"

# 3. The Owner gives the Person the Channel: the app looks again within 15 s and joins it.
mark
[ "$(curl -s -X POST "http://127.0.0.1:$ACCESS_PORT/_test/give" | jq .status)" = 200 ] || fail "the Owner couldn't give the Channel"
seen 25 "^PopsRadio: CHANNELS joined #$CH \($ref\) of #$CH$" || fail "it didn't join #$CH by reference"
seen 10 "^PopsRadio: Screen: READY$" || fail "no READY"
sleep 1
shot sign-in-3-channel

# 4. A Turn, held 3 s by the debug build with a tone: Nana hears it.
seen 10 "^PopsRadio: Screen: TALKING$" || fail "no TALKING"
sleep 1
shot sign-in-4-talking
for _ in $(seq 1 30); do grep -q "Nana heard a Turn from" "$OUT/nana.log" && break; sleep 0.5; done
line=$(grep -E "Nana heard a Turn from id [0-9]+, spurt [0-9]+: [0-9]+ Frames" "$OUT/nana.log" | tail -1) || true
echo "${line:-Nana heard nothing}"
frames=$(echo "$line" | sed -nE 's/.*: ([0-9]+) Frames.*/\1/p')
[ -n "$frames" ] && [ "$frames" -ge 120 ] || fail "Nana heard ${frames:-no} Frames, expected about 150"

# 5. Sign out: the settings, Sign out asks once, then confirmed.
seen 20 "^PopsRadio: test: sign out, step 1$" || fail "the settings didn't open"
# No new mark: a screenshot can take 10 s on CI, longer than a step, and each line below comes
# once in the log. The only repeated one, the Pairing code, still reads from step 3's mark, after
# which a signed-in iPhone showed none.
sleep 1.5
shot sign-in-5-settings
seen 10 "^PopsRadio: test: sign out, step 2$" || fail "Sign out wasn't tapped"
sleep 1.5
shot sign-in-6-sign-out-asks
seen 10 "^PopsRadio: Signing out$" || fail "it didn't sign out"
seen 10 "^PopsRadio: Leaving #$CH$" || fail "it didn't leave #$CH"
seen 15 "^PopsRadio: Signed out: a new Radio key " || fail "no new key after signing out"
keys=$(sed -nE 's/^PopsRadio: Signed out: a new Radio key ([A-Za-z0-9_-]{8})… \(was ([A-Za-z0-9_-]{8})…\)$/\1 \2/p' "$log" | tail -1)
read -r key2 key1 <<< "$keys"
[ -n "${key2:-}" ] && [ "$key2" != "$key1" ] || fail "the key didn't change: $keys"
echo "Signed out: new key ${key2}… (was ${key1}…)"
seen 20 "^PAIRING waiting [2-9A-HJKMNP-TV-Z]{6}$" || fail "no pairing screen after signing out"
code2=$(tail -n +"$from" "$log" | sed -nE 's/^PAIRING waiting ([2-9A-HJKMNP-TV-Z]{6})$/\1/p' | tail -1)
echo "The pairing screen again, code $code2 (was $code1)"
for _ in $(seq 1 20); do grep -qF "\"name\":\"$NAME\",\"present\":false" "$OUT/nana.log" && break; sleep 0.5; done
grep -qF "\"name\":\"$NAME\",\"present\":false" "$OUT/nana.log" || fail "Nana didn't see it leave"
sleep 2
shot sign-in-7-signed-out

echo "--- the app"; grep -vE "^PopsRadio: (Microphone|Sound|Turn)" "$log" | grep -E "^(PopsRadio|PAIRING)" || true
echo "All checks passed"
