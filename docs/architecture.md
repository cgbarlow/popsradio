# Architecture

How Pop's Radio is put together on `main` today: the Radios, the site, the Channel service and where things are kept. It uses the words in [CONTEXT.md](../CONTEXT.md). For the detail, read:

- [Overline](protocol.md), the wire between every Radio and the Channel service
- [Client behaviour](client-behaviour.md), what every Radio shows and plays
- [The service's README](../service/README.md), every route, the Cloudflare set-up and how to run it
- The decisions: [ADR 0001](adr/0001-channel-identity-is-a-reference.md) (a Channel is known by its reference, not its name) and [ADR 0002](adr/0002-one-register-per-account.md) (one register per Account, one identity seam, Stewards outside every Account)
- The [RFCs](rfcs/README.md), each change to the wire

When a change alters the architecture, this page and its diagrams change in the same pull request ([AGENTS.md](../AGENTS.md)).

## The whole system

There are two hosts. `popsradio.chrisbarlow.nz` is the site: plain HTML, CSS and JavaScript on GitHub Pages ([`CNAME`](../CNAME)), with no build step, published when a change is merged to `main`. Cloudflare proxies that name, so two Cloudflare Access apps can stand in front of parts of it, and Worker routes can send two paths to the Channel service. `pops-api.chrisbarlow.nz` is the Channel service's own custom domain, where Radios join Channels and make their signed requests.

The Channel service is one Cloudflare Worker, `popsradio-channel` ([`service/wrangler.jsonc`](../service/wrangler.jsonc)), with three kinds of Durable Object, all stored in SQLite. It calls Workers AI for Transcripts, Apple's push service (APNs) to wake a phone when a Turn starts ([RFC 0005](rfcs/0005-waking-a-radio.md)) or notify an iPhone, Firebase Cloud Messaging's HTTP v1 API to notify an Android phone ([RFC 0009](rfcs/0009-notifications.md), [`service/src/fcm.ts`](../service/src/fcm.ts), #481), with an access token from Google's OAuth 2.0 token endpoint made from the `FCM_SERVICE_ACCOUNT` secret, browsers' Web Push services (Chrome's, Firefox's, Safari's and Edge's, only those) to notify talk.html of a Turn, with the VAPID key pair as the secrets `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` ([`service/src/webpush.ts`](../service/src/webpush.ts), #480), Cloudflare Turnstile to check a beta Application, Cloudflare's API to keep the Access group "Pop's Radio people" in step with who is in an Account ([#490](https://github.com/cgbarlow/popsradio/issues/490)), with the secret `CF_ACCESS_API_TOKEN`, and Mailjet's Send API v3.1 to send its emails: Invites and "You've been added" ([`service/src/outbox.ts`](../service/src/outbox.ts), #496). There is no D1, KV or R2, and audio is never stored: a Channel keeps the last Turn's Frames in memory only, for a Radio that comes on late.

```mermaid
flowchart LR
  subgraph Radios
    R1["R1 app<br/>(Android, r1 flavour)"]
    Phone["Android phone app<br/>(phone flavour)"]
    IOS["iOS app"]
    Talk["talk.html<br/>(browser Radio)"]
    Puck["ESP32 puck and radio<br/>(firmware)"]
  end
  Person(["A Person in a browser<br/>(Portal, beta page)"])

  subgraph CF["Cloudflare"]
    Access["Access<br/>(Portal app, sign-in app)"]
    Worker["Worker<br/>popsradio-channel"]
    DOs[("Durable Objects, SQLite<br/>Directory, Account, Channel")]
    AI["Workers AI<br/>(Whisper)"]
    Turnstile["Turnstile"]
    CFAPI["Cloudflare API<br/>(Access groups)"]
  end
  Pages["GitHub Pages<br/>(the static site)"]
  APNs["Apple push service<br/>(APNs)"]
  FCM["Firebase Cloud Messaging<br/>(HTTP v1)"]
  GOAuth["Google OAuth 2.0<br/>token endpoint"]
  Mailjet["Mailjet<br/>(Send API v3.1)"]
  WebPush["Web Push services<br/>(Chrome, Firefox, Safari, Edge)"]

  Person -->|"popsradio.chrisbarlow.nz"| Access
  Person -->|"pages"| Pages
  Talk -->|"/radio/sign-in"| Access
  Access -->|"/portal/api/*, /radio/*"| Worker
  R1 & Phone & IOS & Talk & Puck -->|"pops-api.chrisbarlow.nz<br/>WebSocket and signed HTTPS"| Worker
  Worker --> DOs
  Worker --> AI
  Worker --> Turnstile
  Worker -->|"sync the group<br/>Pop's Radio people"| CFAPI
  CFAPI -->|"who gets past"| Access
  Worker -->|"wake a Radio"| APNs
  Worker -->|"notify an Android phone"| FCM
  Worker -->|"access token for FCM"| GOAuth
  Worker -->|"emails"| Mailjet
  Worker -->|"notify, VAPID,<br/>encrypted"| WebPush
  APNs -.-> IOS
  FCM -.-> Phone
  WebPush -.-> Talk
```

## Which request goes where

The Worker answers only the paths in its route table (`ROUTES` in [`service/src/index.ts`](../service/src/index.ts)); anything else is 404.

- **On the site's host,** Cloudflare looks at the path. `/portal/api/*` and `/radio/*` go to the Worker; everything else, `/portal/` itself included, is GitHub Pages. The Access app "Pop's Radio Portal" guards `/portal` and everything under it: one-time PIN by email, with an "Admins" policy for people and a "Portal CLI (service token)" policy for scripts. The Access app "Pop's Radio sign-in" guards only `/radio/sign-in`: one-time PIN, a "Family" policy, and Managed OAuth for the phone apps. The Admins and Family policies both include the Access group "Pop's Radio people", which the service keeps (see Signing in and Invites). Access hands the Worker a signed token (`Cf-Access-Jwt-Assertion`), and the Worker checks it against the right app's audience (`ACCESS_AUD` or `SIGN_IN_AUD`). Both apps set their `CF_Authorization` cookie SameSite Lax and HttpOnly, with the binding cookie off, and have no CORS settings, so Access adds no CORS headers of its own and the Worker's CORS is what applies (#555). The Portal's **Log out** (#633) is a plain link to Access's own `/cdn-cgi/access/logout` on the site's host, with `returnTo` set to `/portal/`: Access clears its `CF_Authorization` cookie there and revokes the Person's Access session (Cloudflare says across all of the team's Access apps), so the Portal then asks for sign-in again. It never reaches the Worker, and it signs out no Radio: a signed-in Radio doesn't keep the Access session (RFC 0006).
- **On `pops-api.chrisbarlow.nz`** everything goes to the Worker. A Radio joins a Channel with a WebSocket, offering the `overline.v1` subprotocol ([RFC 0001](rfcs/0001-overline-subprotocol.md)), by reference (`/ref/<reference>/ws`, [RFC 0004](rfcs/0004-channel-list-and-join-by-reference.md)) or still by name (`/channel/<name>/ws`). Its other requests (`/radio/pair`, `/radio/channels`, `/radio/push`, `/radio/sign-out`, `/transcribe`, `/transcripts`) are signed with its Radio key ([RFC 0003](rfcs/0003-radio-keys-and-pairing.md)). The beta page applies at `/beta/apply`, with CORS for the site.
- **Zone rules** on `chrisbarlow.nz` add to this, set in the Cloudflare dashboard rather than the repo. Four Response Header Transform Rules on the site's host (#558): every path gets `Strict-Transport-Security: max-age=31536000`, `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin`; `/talk`, `/talk.html` and `/talk/*` get the policy below as an enforced `Content-Security-Policy`; and `/portal` and `/portal/*` get it as `Content-Security-Policy-Report-Only` until it is checked signed in. `/beta` and `/beta.html` get an enforced `Content-Security-Policy` of their own: the same policy, plus Turnstile (`https://challenges.cloudflare.com` in `script-src` and `frame-src`) and the `sha256-` hash of the page's one inline script, which applies the saved theme before the page draws. Change that script and the hash must change with it, or the theme flashes. Other pages have no CSP yet. One rate limiting rule on `pops-api` (#561) counts requests to `/radio/*` and `/transcribe` by IP, and blocks an IP for 10 s after 50 in 10 s; the WebSocket joins (`/ref/…/ws`, `/channel/…/ws`) are not matched.

```
default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; media-src 'self' blob: data:; connect-src 'self' https://pops-api.chrisbarlow.nz wss://pops-api.chrisbarlow.nz https://cloudflareinsights.com; worker-src 'self'; manifest-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'
```

The two `cloudflareinsights.com` sources are for the Web Analytics beacon Cloudflare injects into the pages.

```mermaid
flowchart TD
  Req["A request"] --> Host{"Which host?"}
  Host -->|"popsradio.chrisbarlow.nz"| Path{"Which path?"}
  Host -->|"pops-api.chrisbarlow.nz"| RL["Rate limit per IP<br/>(/radio/*, /transcribe)"]
  RL --> W

  Path -->|"/portal/api/*"| AP["Access: Pop's Radio Portal<br/>(PIN; Admins, service tokens)"]
  Path -->|"/radio/sign-in"| AS["Access: Pop's Radio sign-in<br/>(PIN; Family; Managed OAuth)"]
  Path -->|"/radio/* (other)"| W
  Path -->|"/portal/ pages"| APG["Access: Pop's Radio Portal"]
  Path -->|"everything else"| GH["GitHub Pages"]
  APG --> GH
  AP --> W
  AS --> W

  W["Worker popsradio-channel<br/>ROUTES in src/index.ts"] --> Who["identify(): a Person, a Steward,<br/>a Radio by its key, or nobody"]
  Who --> Which["accountOf(): which Account,<br/>from the Directory"]
  Which --> Reg["that Account's register"]
  Reg -->|"a WebSocket join"| Ch["the Channel's object"]
```

Every route asks one seam, `identify` in [`service/src/identity.ts`](../service/src/identity.ts), who is asking, then [`which-account.ts`](../service/src/which-account.ts) which Account that is, and uses only that Account's register ([ADR 0002](adr/0002-one-register-per-account.md)). The Steward routes (`/portal/api/beta/…`) name no Account.

## What is kept where

All storage is Durable Objects with SQLite (migrations `v1` Channel, `v2` Account, `v3` Directory, as the free plan requires). Each Account's register and each Channel's object is made in a region, by a Durable Object location hint: the Account's region, chosen when it starts ([`service/src/region.ts`](../service/src/region.ts)). An Owner or Admin can move a Channel to another region later.

- **One Directory,** for the whole service: the index that says which Accounts a Person is in, and with what role; which Account a paired Radio key is in, and its Person; keys still waiting to be added, with their Pairing codes; Invites; beta Applications with Stewards' notes; the Steward record; and the Access group sync's state (when the next sync is due, the emails last synced, and the last outcome). It never holds Channels, Transcripts or a Radio's details.
- **One Account object for each Account,** its register: its Channels (reference, name, order, archived, Taking turns, Break in or Line up ([RFC 0013](rfcs/0013-taking-turns.md), #687), and which Channel object holds each), its Persons and their roles (the truth; the Directory only indexes them), its Radios and their push tokens, when each Radio last had an alerting push or `elsewhere` for each Channel (the quiet minute of RFC 0009, kept a minute, so it outlives the object being evicted, #591), when each Radio was pushed to in the last minute (its 20 a minute, kept so for the same reason, #593), its region, its daily quota and usage, whether it is suspended or being deleted, and its record of changes.
- **One Channel object for each Channel:** the Members on it now, the Floor, the kept Transcripts (each with its Turn's id, #533) and, beside them under the same keys, its kept Notes, typed words a Member sent ([RFC 0011](rfcs/0011-typed-messages.md), #602), each with its own id and `"note":true`; whether it is Private; its Taking turns, a copy of the register's that an Owner or Admin's change reaches by RPC with the change's number, as archiving does, for `joined` and `turns`, carried by a region move and kept while archived (#687); when each paired Radio last took a Turn or sent a Note there, a time only, by the Radio's reference, for the Portal's Members list (#636), carried by a region move and forgotten when the Radio is removed; and, in memory only, the last Turn's Frames, each connection's Notes in the last minute and whether its Member is open, with its `open` messages in the last minute ([RFC 0012](rfcs/0012-open-mode.md), #645; both in its WebSocket attachment, forgotten when it closes), the Line on a Line up Channel (#688; never longer than a Turn, whose silence timer keeps the object awake, and never logged), and the id, sender's name and time of the last 20 Turns and Notes, for 10 minutes after each one's end, to answer a lookup of a Turn or Note by its id. On a Private Channel a Note is sent but nothing of it is kept beyond that memory.

The Stewards are the `STEWARDS` var, not stored. Secrets (the test token, the APNs key, the FCM service account's JSON key (`FCM_SERVICE_ACCOUNT`), the VAPID key pair, Turnstile's secret, Mailjet's key pair, the Access API token, the scripts' service-token ids, and `IP_HASH_KEY`, the key of the pairing limit's address hash) are Worker secrets, never in the repo. Each Account's register also counts the emails it sent in the last 24 hours, for the outbox's limit of 20, and the Pairing codes its Admins tried in the last hour that matched no Radio, for the limit of 20 ([`service/src/limits.ts`](../service/src/limits.ts)).

Emails and answers go once nothing needs them (`src/clock.ts`): a declined, withdrawn or joined Application 90 days on; an Invite 30 days after it was used, revoked or expired; an `access synced` entry's emails after 30 days; and, in an Account's record of changes, the email of anyone no longer in it 30 days after each entry, by the register's own alarm. Workers Logs keep the Worker's own lines, which name refs and actions only, and no request URLs.

```mermaid
flowchart LR
  subgraph D["Directory (one)"]
    D1["Person → Accounts and roles"]
    D2["Radio key → Account, Person"]
    D3["waiting keys and Pairing codes"]
    D4["Invites"]
    D5["beta Applications, notes"]
    D6["Steward record"]
    D7["Access group sync state"]
  end
  subgraph A["Account (one per Account, in its region)"]
    A1["Channels: ref, name, order,<br/>archived, Taking turns, its Channel object"]
    A2["Persons and roles"]
    A3["Radios and push tokens"]
    A7["last alert per Radio and Channel<br/>(the quiet minute)"]
    A8["pushes per Radio, last minute<br/>(the 20 a minute)"]
    A4["region, quota, usage"]
    A5["suspended or deleting"]
    A6["record of changes"]
  end
  subgraph C["Channel (one per Channel, in its region)"]
    C1["Members on the Channel<br/>(hibernating WebSockets)"]
    C2["the Floor"]
    C3["kept Transcripts and Notes"]
    C4["Private or Transcribe;<br/>Break in or Line up"]
    C5["last Turn's Frames, last 20 Turns' and Notes' ids<br/>(memory only)"]
    C6["each paired Radio's last Turn or Note<br/>(a time only)"]
  end
  D -->|"names the Account"| A
  A -->|"names the object"| C
```

## A Turn

A Radio sends `floor` when the talk button goes down, and starts capturing straight away, so the Pre-roll keeps the first word. The Channel's object grants the Floor if it is free, tells the other Members who is talking, and passes each Frame on, byte for byte. At `granted` it makes the Turn's id and hands a `turn` event to the notifier ([`service/src/notifier.ts`](../service/src/notifier.ts), #479), which asks the Account's register for the push tokens it goes to and sends each through its kind's adapter, without holding up `granted`. Once the Turn's Transcript is sent, or at `end` when none will come, or 30 seconds after `end`, it hands over a `transcript` event the same way, for Radios set to `words`. The notifier also tells each Radio connected by reference to another of the Account's Channels, with this one on its list and no notify token, as `elsewhere` (#505): it asks the Account's other Channel objects, through the Account's list of them, which of those Radios they have, and has them send it, as `{"t":"channels"}` is sent. After `end`, the Talker's Radio sends its own recording to `/transcribe`, unless the Channel is Private. The Worker asks Workers AI's Whisper for the words, and the Channel's object keeps the Transcript and sends it to every Member. The Channel's object never reads audio. A Member may also send a Note, `{"t":"note","text":...}`, on its connection at any time, with no Floor: the Channel's object makes it one line, sends it to every Member and keeps it with the Transcripts, unless the Channel is Private. A Member whose person has switched its Radio to OPEN sends `{"t":"open","on":true}`: the Channel's object keeps that with the connection, tells every Member, and lists it in `joined`; nothing else ever says a Member is open. An open Member's Turns are open Turns, which a pressed button pre-empts (below). [Overline](protocol.md) has the rules: Turn-Taking, Transcripts, Notes, Open Mode, Private and Waking a Radio.

```mermaid
sequenceDiagram
  participant T as Talker's Radio
  participant W as Worker
  participant C as Channel object
  participant L as Other Members
  participant P as APNs, FCM
  participant WAI as Workers AI

  T->>C: {"t":"floor"} (button down, Pre-roll starts)
  C->>T: {"t":"granted"}
  C->>L: {"t":"talking","who":1}
  C-->>P: turn push to Radios with a token that aren't on (not waited for)
  loop every 20 ms while the button is held
    T->>C: a binary Frame (Pre-roll first, from seq 0)
    C->>L: the same bytes
  end
  T->>C: {"t":"end"} (button up)
  C->>T: {"t":"end","who":1,"reason":"end"}
  C->>L: {"t":"end","who":1,"reason":"end"}
  T->>W: POST /transcribe (the Turn as a WAV, not if Private)
  W->>WAI: Whisper
  WAI->>W: the words
  W->>C: keep and send the Transcript
  C->>T: {"t":"transcript",...}
  C->>L: {"t":"transcript",...}
  C-->>P: transcript push to Radios set to words (not waited for)
```

A Turn also ends after 1.5 seconds with no Frames, after 60 seconds, or when the Talker's connection closes. A Turn whose `floor` came from an open Member is an open Turn, and the Channel's object keeps that with the Floor ([RFC 0012](rfcs/0012-open-mode.md), #646): it ends after 30 seconds; a `floor` from a Member that is not open ends it with `end` reason `yield` and takes the Floor; the open Member's next `floor` waits 2 seconds after its own open Turn, in place of 500 ms, and the yielded one's waits until the pressed Turn has ended, plus that hold; and its Talker sending `open` `on:false` ends it with `end` first. On a Line up Channel nothing yields: a `floor` with `line:true` from a Member that is not open, while another talks, joins the Line, at most 5, and every Member hears `line`; `end` or a close takes it out; and when a Turn ends, for any reason, the first in the Line is granted at once, ahead of any re-take hold ([RFC 0013](rfcs/0013-taking-turns.md), #688). While an Account is past its daily quota, `/transcribe` answers 429 and the Channel hears `paused` ([RFC 0007](rfcs/0007-transcripts-paused.md)); while it is suspended or being deleted, joins and Transcripts are refused ([RFC 0008](rfcs/0008-account-closed.md)).

## Signing in and Invites

A Person signs in to the Portal with a one-time PIN from Cloudflare Access, and the service then decides what they may do: Access only says who they are. An Owner or Admin brings someone in by email, and Mailjet sends them a "You've been added" email, or with an Invite, a one-use link that lasts 7 days, kept in the Directory and emailed the same way. An Account sends at most 20 emails in 24 hours; an email that doesn't go never stops the action, and the Portal shows the link to copy. On a browser Radio, a Person signs in at `/radio/sign-in` behind the second Access app, and the Radio then acts for them ([RFC 0006](rfcs/0006-signed-in-radio.md)); the iOS app does the same through Access's Managed OAuth.

Both Access apps' people policies (the Portal's Admins and the sign-in app's Family) include the Access group "Pop's Radio people", and the service owns that group ([#490](https://github.com/cgbarlow/popsradio/issues/490)). The Directory keeps the sync's state, and works out the group's emails: every Person in any Account, every pending Invite's email, and the Stewards. After a change to that list, the Directory's alarm calls Cloudflare's API (Access groups) with `CF_ACCESS_API_TOKEN`, debounced and retried with backoff, and rebuilds the group's whole include list. So bringing someone in from the Portal is enough for them to get past Access, and nobody edits the group by hand. Without the token and ids, as under `wrangler dev`, the sync is off. An Owner or Admin sees in the Portal whether each of their people can sign in yet, from `GET /portal/api/sign-in` (#491), and an Owner can make a failed sync try again at once. The service's README, "Getting past Access", has the detail.

```mermaid
sequenceDiagram
  participant O as Owner or Admin
  participant N as New Person
  participant A as Cloudflare Access
  participant W as Worker
  participant D as Directory
  participant R as Account register
  participant G as Access group (Cloudflare API)
  participant M as Mailjet

  O->>A: open /portal/ (one-time PIN)
  A->>W: /portal/api/invites with the Access token
  W->>R: check the role (Owner or Admin)
  W->>D: make the Invite (only its SHA-256 is kept)
  W->>M: email the link (#496)
  W-->>O: the link /portal/?invite=..., and whether it was emailed
  D->>G: sync from the alarm: add the email
  M->>N: the Invite email (or the Owner passes the link on)
  N->>A: open the link (one-time PIN)
  A->>W: /portal/api/invites/accept with the Access token
  W->>D: use the Invite, once only
  W->>R: add the Person with their role and Channels
  W->>D: index the Person
  W-->>N: the Account is now theirs to see
```

A beta Application comes in from `beta.html` (checked by Turnstile) and waits in the Directory. A Steward approves it in the Portal's Beta area and makes an Invite to start a new Account, which its applicant accepts as that Account's first Owner.

## The clients

Every Radio speaks Overline to the same Channel service, and follows [client behaviour](client-behaviour.md) for what it shows and plays. They share the wire and the behaviour, not code, except that every C build shares [`core/`](../core).

- **[`android/`](../android):** one Kotlin app with two flavours. `r1` is the flashed Rabbit R1, with its side button, wheel and home screen; `phone` is an ordinary Android phone, released as a signed APK. Shared code is in `src/main`.
- **[`ios/`](../ios):** `PopsRadioKit`, a Swift package with the Radio's logic (the wire, the Floor, playout, signing) that builds and tests on Linux, and `App/`, the SwiftUI app around it. It vendors libopus.
- **[`talk.html`](../talk.html) and [`talk/`](../talk):** the browser Radio, plain JavaScript modules served by GitHub Pages. Its service worker, [`talk-sw.js`](../talk-sw.js), sits at the site's root beside it, since GitHub Pages can't send the header that would let one in `talk/` control talk.html; it is registered with the scope `/talk`, and shows talk.html's Web Push notifications (#482). The browser keeps the Radio's key, a non-extractable CryptoKey, and the notifications' state (the service's host, the Channel list, the setting) in IndexedDB, where both the page and the worker read them.
- **[`firmware/`](../firmware):** ESP-IDF firmware for ESP32-S3 boards. A board layer (`main/board/`) picks one board at build time: `puck`, the round-screen puck, or `radio`, the radio built from modules (screen only so far).
- **[`core/`](../core):** plain C that the firmware compiles in: Frames, push-to-talk, Pre-roll, playout, sounds, the screen states, signing, pairing, JSON and the closed state. Tested on the host with `make -C core test`.
- **The site's other pages:** [`portal/`](../portal) (the Portal, behind Access), [`beta.html`](../beta.html) with [`beta/`](../beta), and [`android.html`](../android.html), which links to the newest phone APK.

```mermaid
flowchart TB
  Spec["Overline (docs/protocol.md)<br/>and client behaviour"]

  subgraph Android["android/ (Kotlin)"]
    Main["src/main: shared"]
    R1f["r1 flavour"]
    Phf["phone flavour"]
    Main --- R1f
    Main --- Phf
  end
  subgraph iOS["ios/ (Swift)"]
    Kit["PopsRadioKit"]
    App["App (SwiftUI)"]
    Kit --- App
  end
  subgraph Web["talk.html + talk/ (JavaScript)"]
    TalkJS["browser Radio"]
    SW["talk-sw.js<br/>(service worker)"]
    TalkJS --- SW
  end
  subgraph FW["firmware/ (C, ESP-IDF)"]
    Board["board layer"]
    PuckB["puck"]
    RadioB["radio"]
    Board --- PuckB
    Board --- RadioB
  end
  Core["core/ (plain C)"]

  Core -->|"compiled in"| FW
  Spec -.->|"each implements"| Android
  Spec -.-> iOS
  Spec -.-> Web
  Spec -.-> FW
```

## Checks and releases

[`.github/workflows/`](../.github/workflows) runs on every pull request and every push to `main`:

- **CI** ([`ci.yml`](../.github/workflows/ci.yml)): the core's C tests under the sanitizers; the firmware for both boards; the Channel service's typecheck, unit tests and smoke checks against `wrangler dev`, with the talk, Portal, beta and Android page tests; both Android flavours; and the phone app on an emulator against `wrangler dev`.
- **iOS** ([`ios.yml`](../.github/workflows/ios.yml)): PopsRadioKit on Linux, and the app on the iOS simulator.
- **Draft** ([`draft.yml`](../.github/workflows/draft.yml)): builds Overline as an Internet-Draft.
- **Android phone release** ([`android-phone-release.yml`](../.github/workflows/android-phone-release.yml)): run by hand, it makes a GitHub Release with the signed APK.

The site publishes itself from `main`. The Worker is deployed by hand, with `npm run deploy` in `service/`.

## Temporary, and planned

`TEMPORARY(hack day):` in the code marks the shortcuts the protocol's [Hack Day Shortcuts](protocol.md#hack-day-shortcuts) lists: TLS only, so the service can hear the audio and makes the Transcripts from it; a shared test token beside each Radio's own key; joining by Channel name; and raw 16 kHz audio unless a Radio is switched to Opus. `TEMPORARY(#329)` marks the beta's test Turnstile key. The outbox sends through Mailjet once the `MAILJET_API_KEY` and `MAILJET_SECRET_KEY` secrets and the `EMAIL_FROM` var are set, and sends nothing without them, as under `wrangler dev`.

Planned, not built:

- **Notifications through the push path:** [RFC 0009](rfcs/0009-notifications.md), accepted and folded into [Overline](protocol.md#waking-and-notifying-a-radio) by #517. The notifier, the new kinds' registration, `apns-alert` (#479), `fcm` (#481), Web Push (#480) and talk.html's side of it (#482) are built; `fcm` sends nothing until a person sets `FCM_SERVICE_ACCOUNT`, and Web Push nothing until `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` are set.
- **Its own domain** before the beta ([#437](https://github.com/cgbarlow/popsradio/issues/437)), in place of the two `chrisbarlow.nz` hosts.
