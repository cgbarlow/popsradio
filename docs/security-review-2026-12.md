# Security review, December 2026

Issue #532. Reviewed 7 December 2026, written up 8 December 2026, at `main` 45c6411 (the Worker) and b58eb79 (web, CI, devices).

**The Worker's fixes are live.** The fix PRs were merged on 7 December 2026, and the Worker was deployed with them on 8 December 2026, with `IP_HASH_KEY` set first. The clients' fixes take effect from the next build of each.

## Summary

The review found **38 findings: 0 critical, 2 high, 4 medium, 19 low and 13 info**, after merging four that two reviews reported separately.

- **The two high findings are fixed in code.** A Radio could reach every Channel of its Account, not only its own (W1, fixed in #540). The Portal API took cross-site form posts, so a hostile page could add an Owner to a signed-in Owner's Account if the browser sent the Access cookie (B1/W4). The service side is fixed in #539. A person still needs to check the cookie's SameSite setting.
- **Three of the four medium findings are fixed in code**: a removed Radio stayed connected (W2), `/transcribe` let anyone post words as another Member (W3), and one Account could break sign-in for every Account by filling the Access group (W5). These are fixed in #540 and #545. The fourth, R1s that leave root adb open on the LAN (D1), needs a person to check each R1.
- **Most low and info findings are hardening.** They cover limits, logging, retention, CI pinning, the puck's setup access point, and parsers' edge cases. 11 are fixed. The rest have tickets, or are hack-day shortcuts that are already accepted.
- **Nothing was found in these areas:** XSS in talk.html or the Portal; open redirects; secrets in git history; `pull_request_target` or untrusted input in Actions; memory errors in `core/` under about 215 million fuzzed inputs; cross-Account access on any route; Web Push SSRF.

## Scope and method

Every surface #532 names was covered: the Worker, identity and access, the web clients, notifications, devices, the repo and CI, and privacy. The method was to read the code and the spec, build the threat scenarios #532 lists, and try the plausible ones locally.

- **The Worker** ran under a local `wrangler dev --local`, with a throwaway random test token and the dev switches (`ADMIN_PLACEHOLDER`, `ACCESS_CERTS_URL`, `FAKE_TRANSCRIPT`). It was also tested through its own harness (`service/test/accounts-world.mjs`). The attack scripts were throwaway and are not committed. The existing isolation, signed, access and turn-lookup suites passed 764 of 764.
- **The web clients** ran against that local service in headless Chromium, with hostile Member names and Transcripts.
- **`core/`** was tested with `make -C core test` under ASan and UBSan. A gcc mutation fuzzer under ASan and UBSan then ran over every entry point that parses service input: JSON, pairing, the Channel list, errors, `elsewhere`, Retry-After, HTTP dates, Frames and playout. Four seeds ran for 300 s each, about 215 million inputs in all, and produced one UBSan report (D5). After the D5 fix, four seeds ran for 2 minutes each, about 24 million inputs per seed, with no reports.
- **The firmware, Android, iOS and the workflows** were reviewed by reading. The existing local Android debug APK was checked for the shared token, with a yes/no answer only.
- **The repo's settings** were read with `gh api`, read-only.
- **Production was not attacked, scanned or loaded.** Only the public response headers of the site, `pops-api` and Access's redirect were read, with a handful of `HEAD` and `GET` requests. No Cloudflare, Apple, Google or push-service system was tested.

No secret is quoted in this report. Secrets are named by where they are kept.

## Findings

Each open item links its ticket. Every ticket is a sub-issue of #532.

| Id | Severity | Title | Status |
|---|---|---|---|
| W1 | high | A Radio could reach any Channel in its Account, under any Member name | Fixed in #540 |
| B1/W4 | high (conditional) | The Portal API took cross-site form posts (CSRF) | Service fixed in #539; cookie setting: person (#555) |
| W2 | medium | A Radio taken off a Channel stayed connected and kept hearing it | Fixed in #540 |
| W3 | medium | `/transcribe` let any Radio post words as another Member | Fixed in #540 |
| W5 | medium | One Account could break sign-in for every Account by filling the Access group | Fixed in #545; a Steward warning still to build (#573) |
| D1 | medium | R1s keep root adb open on TCP 5555 to the LAN | Person (#556), lane:r1 (#557) |
| W6 | low | Unauthenticated request bodies were read whole before any check | Fixed in #545 |
| W7 | low | Any unknown `kid` made the service fetch the Access keys again | Fixed in #545 |
| W8 | low | An Admin could guess Pairing codes and claim another Account's waiting Radio | Fixed in #545 |
| W9 | low | A Member can flood Frames and large text messages, and take the Floor again at once | Needs an RFC (#564) |
| W10/B5 | low | Workers Logs recorded emails, names and request URLs | Fixed in #544 |
| W11 | low | The beta form's Turnstile check always passes in production | Person (#329) |
| W12 | low | Signed requests from made-up keys all reach the one Directory object | Fixed in #545; per-IP rule: person (#561) |
| B2 | low | Analytics and every repo page share an origin with the Radio key and the Portal session | Ticket (#569), with the domain move #437 |
| B3 | low | The site sends no security headers | Person (#558), lane:web (#559) |
| B4 | low | Personal data was kept beyond need, against `beta.html`'s promise | Fixed in #544 |
| B6 | low | `main` needs no PR or checks; Dependabot off | `dependabot.yml` in #541; settings: person (#560) |
| B7 | low | Third-party Actions were pinned by tags that can move, including in the signing job | Fixed in #541 |
| B8 | low | Member names could hold invisible and bidi characters | Service fixed in #545; clients' `<bdi>` in #559 |
| D2 | low | Any app on an R1 can point it at another Channel service | Phone fixed in #543; R1 ticket (#557) |
| D3 | low | The puck's Wi-Fi setup is an open access point with a plain-HTTP form | Ticket (#566) |
| D4 | low | A stolen puck gives up its key, the home Wi-Fi password and the shared token | Person (#562) |
| D5 | low | `pr_http_date` overflowed on a far-future year | Fixed in #542 |
| D6 | low | A seq jump keeps a listener's playout busy for 11 minutes | Ticket (#565); service side in the RFC (#564) |
| D7 | low | The phone's sign-in discovery followed whatever URLs the metadata named | Fixed in #543 |
| W13 | info | The pairing limit's IP hash could be reversed | Fixed in #544; its secret was set before the deploy |
| W14 | info | The Web Push endpoint check allows userinfo and any `*.notify.windows.com` host | Ticket (#571) |
| W15/B10 | info | The shared test token's reach, and where it is kept | Accepted hack-day shortcut (#153) |
| W16/B9 | info | Production CORS allows `http://localhost` and `http://127.0.0.1` | Ticket (#571) |
| W17 | info | Dev-only switches would be disastrous if set in production | Ticket (#572) |
| B11 | info | `channelUrl` doesn't encode the Channel | Ticket (#559) |
| B12 | info | `tools/changes.html` shows content from anyone's PRs | Ticket (#570) |
| B13 | info | Personal details in the public repo | Person (#563) |
| B14 | info | `.gitignore` didn't cover key files by type | Fixed in #541 |
| D8 | info | TLS trusts the whole public CA bundle, with no pinning | Accepted hack-day shortcut ("TLS only", #156) |
| D9 | info | Firmware builds accept a `ws://` service | Ticket (#567) |
| D10 | info | Devices log personal data to local debug logs | Ticket (#568) for the puck |
| D11 | info | Firmware casts untrusted JSON numbers to `int64_t` unchecked | Ticket (#567) |

## High

### W1. A Radio could reach any Channel in its Account, under any Member name

- **Scenario.** A Person with no role, or a Radio an Admin added to one Channel, has a paired or signed-in Radio and no test token. That Radio could join any Channel of its Account by name, and choose any Member name, so it could pose as "Grandma". It could also join any of those Channels by reference, including with `replay=1`, read their kept Transcripts, and look up their Turns. The protocol says the Turn lookup needs `ref` on the Radio's list. Its Security Considerations also say "the token is the gate", but a good signature passed the identity check without the token.
- **Evidence.** Local run: a Radio paired to Channel X joined Channel Y by reference and heard 5 Frames. `GET /transcripts?ref=Y` answered 200. A signed join by Y's name with `name=Grandma` opened. In the code, `index.ts` `join` checked only `who.kind`. Neither `by-reference.ts` nor `transcribe.ts` `channelOf()` checked the Radio's Channel list.
- **Fix (done, #540).** By reference, a Channel not on the Radio's list answers 404 `No such Channel` on the join, `/transcribe`, `/transcripts` and `?turn=`. By name, only the test token is accepted, and a signed request is 401. New isolation cases cover a Radio of the same Account and a Channel not on its list. The spec's wording was updated; there is no wire change.

### B1/W4. The Portal API took cross-site form posts (CSRF)

- **Scenario.** An Owner who is signed in to the Portal visits a hostile page. The page submits a cross-site form with a `text/plain` body that happens to be valid JSON, to `POST /portal/api/people`, and makes the attacker an Owner. If the browser sends the Access cookie with that post, Access adds its JWT and the Worker acts on it. The attacker is then emailed, put in the Access group, and can sign in: a full Account takeover. The same works for the other Portal and Steward `POST` routes. `PUT`, `PATCH` and `DELETE` were safe, because their preflight fails.
- **Evidence.** `admin.ts` `body()` parsed JSON whatever the `Content-Type`, and `portalApi()` checked neither `Origin` nor `Sec-Fetch-Site`. Through the Worker's harness, a request with `Content-Type: text/plain`, a foreign `Origin` and `Sec-Fetch-Site: cross-site` got **201** and added the Owner. In production, Access's redirect set its session cookie with **no SameSite attribute**, which suggests the Portal app's SameSite setting is unset. `CF_Authorization` itself can't be seen without signing in. With SameSite unset, Firefox and Safari send the cookie on a cross-site top-level `POST`, and Chrome does too within two minutes of it being set. That condition is why this is "high (conditional)".
- **Fix.** Service (done, #539): every non-read `/portal/api/*` request, Steward routes included, must come from the site's `Origin` (or no `Origin` and not cross-site) and say `application/json`. Otherwise it gets 403 or 415. `/radio/sign-in` shares the same helper. The Portal now sends the header on every change. Person (#555): set the Portal Access app's cookie to SameSite Lax or Strict, with HttpOnly on, check its CORS settings, and record them in `docs/architecture.md`.

## Medium

### W2. A Radio taken off a Channel stayed connected

- **Scenario.** An Admin takes a Radio off a Channel. Its open connection was only sent `{"t":"channels"}`, so a modified Radio could stay and go on hearing every Turn, and could join again because of W1.
- **Evidence.** Local run: after the removal, the Radio's socket was still open and it heard 5 more Frames. `channel-list.ts` `changed()` sent only the message.
- **Fix (done, #540).** After `channels`, the service closes the Radio's connections to each Channel it lost, with 1000 `deleted`, which every client already handles. Rejoining is refused by W1's fix.

### W3. `/transcribe` let any Radio post words as another Member

- **Scenario.** Any Radio in the Account posted a WAV naming another Member's sender id and any `spurt`. The service kept and sent the words under that Member's name. Synthetic speech gives the attacker the words they want.
- **Evidence.** Local run: a Radio that never took the Floor posted for Alice's id with `spurt=999`, and Alice's Channel received a `transcript` with Alice's name. `channel.ts` `transcript()` checked only that `who` was connected.
- **Fix (done, #540).** `who` must be the caller's own connection, and `spurt` one of that Member's ended Turns that has no Transcript yet. For anything else the service answers with the words only, and keeps and sends nothing.

### W5. One Account could break sign-in for every Account

- **Scenario.** The Access group "Pop's Radio people" is rebuilt from every Person and pending Invite in every Account, and its sync fails above 1,000 emails. Nothing capped Persons or Invites per Account. One Owner or Admin, such as a beta user, could add about 1,000 made-up emails, and new Persons in every Account would then be stuck outside Access.
- **Evidence.** Code only, since it needs the Access API: `directory.ts` builds the list from every Account, and `access-group.ts` throws above `MOST_EMAILS`.
- **Fix.** Done in #545: at most 50 Persons and 20 pending Invites per Account, with 409 past either cap. Remaining (#573): warn the Stewards before the group nears 1,000. About 15 full Accounts reach it, so ordinary beta growth will too.

### D1. R1s keep root adb open on TCP 5555 to the LAN

- **Scenario.** An R1 at a relative's house, a care home or a café sits on a network it doesn't control. Anyone on that network who can connect to adb gets root, unless adbd demands that each new host be authorised. That gives them the Radio key (kept at software level on the R1), the shared token in the debug APK, the microphone, and the ability to install anything.
- **Evidence.** `android/README.md` ("Update an R1 over Wi-Fi") sets `persist.adb.tcp.port 5555` so that it survives restarts, and says anyone on the network can reach the R1's adb, which has root. R1 builds are always debug builds. Whether adbd asks to authorise a host could not be checked without an R1.
- **Fix.** Person (#556): on each R1, check whether adbd requires host authorisation, and turn the TCP port off on R1s that are away from home. lane:r1 (#557): the docs and setup turn the port on only for an update and off afterwards. Severity drops to low if adbd already requires authorisation, and rises to high if it doesn't and R1s are already in homes.

## Low

### W6. Unauthenticated request bodies were read whole before any check

A stranger could stream about 90 MB to `/radio/pair`, `/radio/push`, `/radio/sign-in` or `/transcribe` and have it buffered before the signature was looked at. Local run: each answered only after reading it all. **Fixed in #545:** a shared `readCapped` refuses by `Content-Length` and stops reading a stream past its limit (4 KB for JSON, 8 KB for push, the 62 s WAV for `/transcribe`, 32 KB for the beta form). The same 90 MB requests are now refused in under 10 ms.

### W7. Any unknown `kid` made the service fetch the Access keys again

Each request with a made-up key id cost a subrequest to the team's certs URL (`access.ts` `verified()`). **Fixed in #545:** at most once a minute per Worker.

### W8. An Admin could guess Pairing codes and claim another Account's waiting Radio

With up to 100 keys waiting and 30^6 codes, a million unthrottled guesses had about a 13% chance of claiming a stranger's Radio into the attacker's Account. Code only (`admin.ts` `peekCode`, `addRadio`). **Fixed in #545:** 20 missed codes an hour per Account, then 429.

### W9. A Member can flood Frames and large text messages, and take the Floor again at once

- **Scenario.** A Member sends 1,500-byte Frames with no rate limit, which reach up to nine others at about 2 MB/s. It can also send 900 KB text messages, and take the Floor again straight after its own `end`.
- **Evidence.** Local run: 2,000 Frames in 1.5 s all forwarded. A 900 KB text message was accepted. A re-take after `end` was granted before another Member's request. Frames claiming another sender, or sent without the Floor, were dropped.
- **Fix.** Ticket #564, an **RFC**: each of these changes what the spec says the service does with a Frame or a message, or a Floor rule, so #545 left them out. D6's seq jump belongs in the same RFC.

### W10/B5. Workers Logs recorded emails, names and request URLs

Every Portal change logged the Admin's email and the Person, Channel or Radio names. Joins by name logged Member names. Invocation logs kept request URLs, which carry the token or a Radio's signature. **Fixed in #544:** log lines carry only the action and refs, invocation logs are off, and `docs/protocol.md` and `docs/architecture.md` say what is logged.

### W11. The beta form's Turnstile check always passes in production

`TEMPORARY(#329)`: `wrangler.jsonc` deploys Cloudflare's always-pass test site key, so `POST /beta/apply` has only its 5-an-hour per-IP limit. **Person (#329):** create the real widget, set `TURNSTILE_SECRET`, and swap the site key.

### W12. Signed requests from made-up keys all reach the one Directory object

Anyone can make a key and sign correctly. Each such request cost a call to the service-wide `Directory` before the 403. **Fixed in #545:** a key in no Account is remembered for 10 s per Worker. Keys made fresh for each request still get through. **Person (#561):** a per-IP rate-limiting rule on `pops-api`.

### B2. Analytics and every repo page share an origin with the Radio key and the Portal session

The marketing pages load Google's tag, with no SRI and no CSP. They are served from the same origin as talk.html, which holds the test token in localStorage and a usable Radio key in IndexedDB, and as the Portal, where a same-origin fetch carries the Access cookie whatever its SameSite setting. GitHub Pages also publishes every HTML file in the repo there. A compromised tag, or an XSS on any page, would therefore take over the Radio and the Portal. **Ticket (#569):** serve talk.html and the Portal from their own origin in the domain move (#437, #441), with no third-party script.

### B3. The site sends no security headers

Read-only `GET`s on 7 December showed no CSP, `frame-ancestors` or `X-Frame-Options`, HSTS, `nosniff` or `Referrer-Policy` on the site, and no CSP `<meta>` either. The Portal can be framed, though clickjacking it needs the Access cookie in a third-party frame. **Person (#558):** add a Cloudflare Response Header Transform Rule. **lane:web (#559):** first remove the inline script and the style attribute that a strict CSP would block.

### B4. Personal data was kept beyond need

Joined Applications kept their answers indefinitely. Invites, the Steward record's sync emails, and removed Persons' emails in the audit were never cleared. This went against `beta.html`'s "we keep only what your group's Account needs". **Fixed in #544:** joined Applications are erased 90 days after joining. Used, expired and revoked Invites go after 30 days, and so do sync emails. Former Persons' emails in the audit become "a former Person" after 30 days.

### B6. `main` needs no PR or checks; Dependabot off

`gh api`, read-only: the "protect main" ruleset blocks only deletion and force-push. A third account has write access; Chris confirmed on 8 December that it should keep it. Dependabot security updates are off. Secret scanning and push protection are on. A push to `main` publishes the site at once, on the Portal's origin (B2). **Done in #541:** `dependabot.yml`. **Person (#560):** require a PR and CI checks, and turn on Dependabot alerts and security updates.

### B7. Third-party Actions were pinned by tags that can move

`setup-android` and `setup-gradle` ran in the same job that later receives the release signing key. **Fixed in #541:** every action is pinned by commit, and Dependabot bumps them.

### B8. Member names could hold invisible and bidi characters

`validName` refused only control characters, so one Member could show as "Mum" beside the real Mum. **Fixed in #545:** names must be plain text, with no format characters (Unicode's Cf category), bidi controls or line separators, while emoji joiners are still allowed. **Ticket (#559):** clients isolate names with `<bdi>`.

### D2. Any app on an R1 can point it at another Channel service

The R1's exported `MainActivity` reads the `service`, `mic` and `codec` extras in every R1 build, because R1 builds are always debug builds. A hostile app could send the R1 to its own service. That service would then get every Turn, the token, and fresh signed URLs it could replay to the real service within 5 minutes, since a signature doesn't cover the host. It needs a hostile app on the R1, which mostly means someone who already had adb (D1). **Phone fixed in #543.** **R1: ticket (#557)**, which reads the knobs only from an entry point that `adb shell` can reach and apps can't.

### D3. The puck's Wi-Fi setup is an open access point with a plain-HTTP form

The home Wi-Fi password crosses an open access point in plain HTTP. The puck also reopens that access point after 30 s offline, so a neighbour who can knock the Wi-Fi down can hand the puck their own network. TLS limits the result to a puck that is offline for its owner. Code: `firmware/main/wifi.c` `ap_set()` (open auth), the `WIFI:T:nopass` QR in `board/puck/ui.c`. **Ticket (#566):** WPA2 with a password that changes each boot, carried in the QR code.

### D4. A stolen puck gives up its key, the home Wi-Fi password and the shared token

There is no flash encryption, secure boot or NVS encryption, and the USB console is on. Reading the flash gives the Radio key's seed, the Wi-Fi credentials and the compiled-in token (`radio.c`, `wifi.c`, `sdkconfig.defaults`). The key seed is an accepted hack-day decision (RFC 0003). The Wi-Fi password isn't in the protocol's Hack Day Shortcuts table, and it outlives the hack day. **Person (#562):** decide on flash and NVS encryption for pucks that leave the bench, and add these to the table.

### D5. `pr_http_date` overflowed on a far-future year

Found by the fuzzer: a `Date` or `Retry-After` with a huge year overflowed `int64_t` (UBSan at `core/sign.c:161`). On the ESP32 that would set a wrong clock offset, and every request would then be refused with 401 Clock until a good `Date` arrived. It caused no memory corruption. **Fixed in #542:** fixed-width parsing, a four-digit year, and a `Retry-After` that is clamped without overflow.

### D6. A seq jump keeps a listener's playout busy for 11 minutes

A Talker that sends seq 0 and then seq 32767 makes `pr_playout_ask` play one silence per missing seq: 32,771 asks, which is 10.9 minutes. The roger beep waits all that time. Another Talker's Turn resets it, so this is an annoyance, not a lock-out. Shown with a local harness against `core/playout.c`. **Ticket (#565):** treat a big jump as a restart of the Turn. Having the service refuse such Frames is part of the RFC (#564).

### D7. The phone's sign-in discovery followed whatever URLs the metadata named

`ManagedOAuth.discover` took the authorization server and its endpoints without checking their scheme or issuer. Exploiting this needed the sign-in host or Access to be compromised already. **Fixed in #543:** https only, the issuer is checked (RFC 8414 §3.3), and plain http is allowed only for the debug build's local stand-in.

## Info

- **W13. The pairing limit's IP hash could be reversed.** It was a fixed-prefix SHA-256, kept for an hour. **Fixed in #544** with an HMAC under a new `IP_HASH_KEY` secret, which was set before the deploy.
- **W14. The Web Push endpoint check allows userinfo and any `*.notify.windows.com` host.** The host stays on the allow-list and redirects aren't followed, so this gives **no SSRF**. Every bypass tried locally was refused: another port, http, IP literals, `[::1]`, a trailing dot, and the reversed `@` and suffix tricks. **Ticket (#571):** refuse a username or password in the URL.
- **W15/B10. The shared test token.** It acts as a Radio of the first Account. After #540 it is the only way to join, send Transcripts or read them by name, as the spec intended. It is kept in localStorage and travels in URLs, and #544 turned off the invocation logs that kept those URLs. **Accepted hack-day shortcut**, replaced under #153. Rotate it when it's removed, or sooner if B2 ever happens.
- **W16/B9. Production CORS allows `http://localhost` and `http://127.0.0.1`.** No cookie depends on it, so this grants nothing. **Ticket (#571):** allow localhost only while `ADMIN_PLACEHOLDER` is on, as `/radio/sign-in` does.
- **W17. Dev-only switches.** `ADMIN_PLACEHOLDER` opens `/admin/*` to the token. With it, `ACCESS_CERTS_URL` lets anyone mint Access tokens, and `FAKE_TRANSCRIPT` replaces every Transcript. None of them is in `wrangler.jsonc`, and production answers `/admin/channels` with 404. **Ticket (#572):** refuse them outside local development, both in the Worker and in a deploy check.
- **B11. `channelUrl` doesn't encode the Channel.** This is harmless, because the host is fixed and the service refuses anything but `[a-z0-9-]`. **Ticket (#559).**
- **B12. `tools/changes.html` shows content from anyone's PRs.** Its images come from PR bodies, so a PR's author learns viewers' IPs. Its `#compare=` hash can point at another repo's file. Everything is escaped, or drawn in an opaque-origin sandbox, so the worst case is a fake page inside the modal. **Ticket (#570).**
- **B13. Personal details in the public repo.** The Stewards' personal emails are in `service/wrangler.jsonc` (`STEWARDS`), and a meeting-notes file under `docs/` holds personal emails. They aren't secrets, but they tell a phisher who the Stewards are. **Person (#563).**
- **B14. `.gitignore` didn't cover key files by type.** **Fixed in #541:** `*.jks`, `*.keystore`, `*.p8`, `*.p12` and `*.pem` are ignored anywhere.
- **D8. No TLS pinning.** Every client checks certificates properly against the public CA bundle. A mis-issued certificate would be accepted, which fits the accepted "TLS only" shortcut. End-to-end sealing (#156) is the real fix. **Accepted.**
- **D9. Firmware builds accept a `ws://` service.** A puck built against a LAN `wrangler dev` sends the token and signed URLs in the clear, and nothing stops such a build from shipping. Android debug builds and iOS debug builds limit cleartext to themselves or to localhost. **Ticket (#567).**
- **D10. Devices log personal data locally.** No device logs the token, a private key, a signature or a signed URL. The puck logs the pairing code, the SSID, Member and Channel names, and refusal bodies over USB serial. Android logs the service URL and the Radio's public key, and iOS logs Channel names and refs. **Ticket (#568)** for the puck. Android and iOS can follow if wanted.
- **D11. Firmware casts untrusted JSON numbers to `int64_t` unchecked.** In `session.c` `json_ms()`, a value such as `1e300` is undefined behaviour. The worst case is a wrong "paused until" time. **Ticket (#567).**

## Checked and fine

**The Worker, and identity and access**
- Every route is declared in `ROUTES` and has an isolation case. Cross-Account reads and writes answer as "no such" everywhere: Channels, Radios, Transcripts, `?turn=`, push, and the Portal with `Pops-Account`.
- Request signing is canonical and covers the method, path, query and body hash, and Ed25519 is checked before the clock. In local runs, a replay got 401 `Replayed`, a signature moved to another path got 401, and the ±5-minute window held. Nonces are kept for 10 minutes.
- Removed keys answer 410 for good. Their nonces and push tokens are forgotten and their connections closed. Removing a Person removes their Radios.
- Access JWTs: RS256 only, with `kid`, `aud` per app, `iss`, `exp`, `nbf` and the sign-in `iat` all checked. A Steward is decided only from `STEWARDS`.
- `/radio/sign-in` checks the Origin, requires JSON and sends no CORS headers. Its `GET` always redirects to `/talk.html`, `account` must be one of the Person's own, and a key that is already paired gets 409.
- Floor and Frames: a Frame claiming another sender, from a Member without the Floor, over 1,500 bytes or with the wrong version is dropped. The 60 s limit and the 1.5 s silence end hold. The Durable Object takes identity only from the Worker.
- Roles deny by default, an Admin can manage only Persons with no role, and an Account always keeps an Owner. Suspended and deleting Accounts are refused.
- Identifiers are random: Turn ids 64-bit, refs and Invite ids 128-bit, Invite tokens 256-bit. Invite tokens are stored hashed, bound to an email and used once.
- The test token is compared in constant time, and an empty one matches nothing. Every `TEMPORARY(hack day)` marking matches the Hack Day Shortcuts table, apart from what W1 and W15 describe.

**Notifications (RFC 0009)**
- Every `ref` on `/radio/push` is checked against the Radio's list, and pushes are limited to 10 a minute. The payload is built only from ref, event, turn and quiet, with no names or words, so nothing leaks to a lock screen. Tokens and endpoints are never logged.
- Web Push doesn't follow redirects, and a VAPID JWT is made per origin.
- `elsewhere` goes only to Radios with that Channel on their list, and it carries no text for a Private Turn.

**The web clients**
- **No XSS, tried live.** Hostile Member names, Radio names and Transcripts (`<img onerror>`, `<svg onload>`, `<script>`) showed as literal text in the history, the live Transcript, the Talker's name and the Members list. No element was created. Rendering uses `textContent` throughout, and the Portal has no `innerHTML`. The only `innerHTML` is the QR code's SVG, built from numbers.
- There are no open redirects. Sign-in redirects to fixed paths, Access's `redirect_url` is relative, and there is no `next` or `return` parameter. `?base=` is limited to the live API host or localhost.
- The Radio key is a non-extractable CryptoKey. Invite and beta-withdraw tokens are taken off the address bar at once. No `window` `message` listener exists. talk.html loads no third-party script.

**Devices**
- `core/` parsers survived about 215 million fuzzed inputs under ASan and UBSan with no memory error. Nesting, string bounds, `\u0000`, surrogates, integer overflow, list length, ref grammar and UTF-8 cutting are all handled.
- Frames are bounds-checked on every client. Firmware copies into fixed buffers are all bounded, including the WebSocket, the HTTP body, the close reason, the captive DNS and the setup form. The firmware uses the certificate bundle everywhere and has no unsigned OTA path.
- Android: Ed25519 is kept in the Keystore with `allowBackup="false"`. Only the launcher activities are exported. There is no WebView and no custom TLS trust. The sign-in deep link needs a matching `state` and the PKCE verifier. The release APK carries no token, and `phone-release.sh` checks that.
- iOS: the key and the token are in the Keychain, available after first unlock and on this device only. Release builds ignore service overrides, ATS is untouched in release, and the vendored libopus is the unmodified 1.5.2.

**The repo and CI**
- A full-history scan for private keys, cloud and API tokens, keystore passwords and the firmware's token and Wi-Fi settings found nothing. The current test token appears nowhere in history. No secrets file was ever committed, and the repo's images carry no GPS EXIF.
- Every workflow runs on `pull_request`, never `pull_request_target` or `workflow_run`. Each has a top-level read-only `permissions`. Fork PRs get no secrets, and CI makes a random token for each run. No `github.event` text reaches a `run:` step. The release writes only from a job that runs no build code.
- The Worker has no runtime dependencies, and its dev tools are pinned with a lockfile.

**Privacy**
- Audio is never stored and Transcripts are never logged. A deleted Channel is erased, and Accounts are erased 30 days after deletion. Declined and withdrawn Applications are erased after 90 days. Push tokens are deleted with their Radio.
- Transcripts are kept indefinitely, which the protocol admits (#154).

## What couldn't be reached

- **Cloudflare dashboard settings**: the Access apps' cookie and CORS settings, WAF and rate-limit rules. `CF_Authorization`'s attributes need a signed-in browser (#555).
- **Hardware.** No R1 was available to check adbd's host authorisation (D1), and no puck's flash was read (D4). By design, nothing was flashed or installed.
- **Toolchains.** There was no clang, so no coverage-guided fuzzing (libFuzzer); a gcc mutation loop was used instead. There was no Swift toolchain, so iOS was reviewed by reading. ESP-IDF wasn't built, so cJSON and `esp_websocket_client` weren't fuzzed. There was no fresh Gradle build or `apkanalyzer` run. `npm audit` wasn't run.
- **Device-side push.** FCM and PushToTalk aren't implemented on Android or iOS yet, so there is nothing to review there. Only the service side of RFC 0009 was reviewed.
- **Production behaviour** beyond public headers, as #532 requires.
