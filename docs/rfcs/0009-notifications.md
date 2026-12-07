# RFC 0009: Notifications through the push path

Status: accepted; folded into the spec by #517
Issue: #475
Authors: Chris Barlow (drafted by Chris's agent); the R1 and the puck added for #474

## Summary

A Member whose phone or browser isn't on the Channel misses Turns, and nothing tells them. This RFC brings ordinary notifications to the Android phone, talk.html and the iPhone, by extending RFC 0005's push path rather than building a second one beside it. `POST /radio/push` takes three new `kind`s: `fcm` for the Android phone, `webpush` for talk.html, and `apns-alert` for ordinary iPhone notifications. They register for a list of Channels, `refs`, where `apns-ptt` keeps its single `ref`. A Radio may now hold one token of each family: one to wake it (`apns-ptt`) and one to notify it (the three new kinds). Each notification token carries a setting, `notify`: `turns` (the default), `words` or `off`. The push payload, still the same for every kind, gains an `event` (`turn` or `transcript`), the Turn's id, and a `quiet` flag. It still carries no names, no words and no audio: the Radio looks the Turn up itself with a new `turn` parameter on its signed `/transcripts` request, so words never pass through Google's, Mozilla's or Apple's push servers. A `transcript` push goes when the Turn's Transcript is sent, or when it's clear none will be. At most one notification a minute alerts for each Channel; later ones update it quietly. A signed `GET /radio/push` tells a Radio which kinds the service takes, and the Web Push public key. A Radio that stays on one Channel all day, the R1 and the puck, registers nothing: the service tells it about its other Channels over the connection it already has open, with a new control message, `elsewhere`, from the same notifier and under the same rules. Its words never leave the service's own TLS connection, so `elsewhere` carries the Talker's name and the Transcript itself. All of this stays `overline.v1`, under the first and third Versioning exceptions and the payload's own rule that a Radio ignores fields it doesn't know.

## Motivation

Today only one Radio can be reached while it isn't on the Channel: the iPhone, woken for one Channel through Apple's Push to Talk framework (RFC 0005, `apns-ptt`). Everyone else misses Turns:

- **The Android phone app** (#427) stays on through a foreground service while it is on a Channel. Once the person leaves, nothing reaches it.
- **talk.html** hears nothing once its tab is closed.
- **No Radio says "Pat spoke on Family"** for a Channel it isn't listening to, or shows what was said. A woken iPhone hears the Turn on its one Push to Talk channel, and nothing on the others.
- **The R1 and the puck** stay on one Channel. A Turn on any of their other Channels goes by unheard and unseen.

It affects:

- **A family member with the Android phone app in their pocket,** who wants to know that Pop said something, without the app holding a connection all day.
- **A grandchild with talk.html in a browser,** who closed the tab.
- **An iPhone user with several Channels,** who is woken for one and wants a plain notification for the rest.
- **Pop, with an R1 or a puck on the kitchen bench,** on "kitchen" all day, who wants to see that the grandchildren said something on "family".
- **The tickets under spec #474:** the service's notifier, the credentials, and the five clients.

Spec #474 settled the shape (Chris accepted its recommendations on 6 December 2026): one registration endpoint, one payload, one notifier with an adapter per kind, one table of words, every Channel rather than one, `turns` by default, quiet by default, and no words through push servers. Chris then brought the R1 and the puck into scope (#474, 6 December 2026). This RFC writes that down as wire.

## The change on the wire

Waking a Radio becomes **Waking and Notifying a Radio** in `docs/protocol.md`. Its three parts stay; Registering a Push Token and When the Service Pushes change as below, a new part, Looking Up a Turn, joins Transcripts, and a new control message, `elsewhere`, joins From the Service.

### Kinds and families

| `kind` | Family | Radio | What it is |
|---|---|---|---|
| `apns-ptt` | wake | iPhone | An APNs token from Apple's Push to Talk framework, as RFC 0005 |
| `apns-alert` | notify | iPhone | An APNs device token for ordinary notifications ([UserNotifications]) |
| `fcm` | notify | Android phone | A Firebase Cloud Messaging registration token ([FCM HTTP v1]) |
| `webpush` | notify | a browser, talk.html | A Web Push subscription ([RFC 8030]) |
{: title="Push kinds"}

**One token per family.** A Radio holds at most one `wake` token and at most one `notify` token. A new registration replaces the Radio's token of the same family, whatever its `kind`, `env`, `ref`, `refs` or `notify`. It leaves the other family's token alone. So an iPhone may hold an `apns-ptt` token for the Channel it is woken for and an `apns-alert` token for all of its Channels, and an Android phone holds one `fcm` token.

### Registering a push token

The request is RFC 0005's, with new fields:

| Field | Type | Meaning |
|---|---|---|
| `kind` | string | One of the kinds above. A kind the service doesn't take is 400 `Bad push` |
| `token` | string, object or `null` | The token, as the platform gave it (below). `null` clears the Radio's token of `kind`'s family |
| `env` | string | `apns-ptt` and `apns-alert` only: `production` or `sandbox`, as RFC 0005 |
| `ref` | string | `apns-ptt` only: the one Channel to be woken for, as today |
| `refs` | array of strings | Notify kinds only: the Channels to be notified of, each exactly as the Radio's Channel list gave it. 1 to 100 entries, no repeats. A Radio sends its whole list unless its person has chosen otherwise |
| `notify` | string | Notify kinds only: `turns`, `words` or `off` (below). Absent means `turns` |
{: title="/radio/push request, after this RFC"}

A field that belongs to another kind (`ref` with `fcm`, `refs` or `notify` with `apns-ptt`, `env` with `webpush`) is 400 `Bad push`. With `"token":null` only `kind` is needed; any other field is ignored.

**Each kind's `token`:**

| `kind` | `token` |
|---|---|
| `apns-ptt`, `apns-alert` | The device token's bytes in lowercase hex, 2 to 400 characters |
| `fcm` | The registration token as the Firebase SDK gave it: 1 to 4,096 characters, none of them whitespace or control characters |
| `webpush` | An object, the subscription as `PushSubscription.toJSON()` gives it ([Push API]): `endpoint`, an `https:` URL of at most 2,048 characters whose host is one the service sends to (below); `keys.p256dh`, base64url of the browser's 65-octet uncompressed P-256 public key; and `keys.auth`, base64url of its 16-octet authentication secret ([RFC 8291] section 3). `expirationTime` and any other member are ignored |
{: title="Push tokens"}

Examples:

~~~
POST /radio/push?key=<key>&ts=<ts>&nonce=<nonce>&sig=<sig>
Content-Type: application/json

{"kind":"fcm","token":"dQw4w9WgXcQ:APA91bH...x7",
 "refs":["3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21","a01b6c2d8e9f40718293a4b5c6d7e8f9"],
 "notify":"turns"}
~~~

~~~ json
{"kind":"webpush",
 "token":{"endpoint":"https://fcm.googleapis.com/fcm/send/eW1...Q",
          "keys":{"p256dh":"BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM",
                  "auth":"tBHItJI5svbpez7KI4CCXg"}},
 "refs":["3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21"],
 "notify":"words"}
~~~

~~~ json
{"kind":"apns-alert","token":"8a2e...41","env":"production",
 "refs":["3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21","a01b6c2d8e9f40718293a4b5c6d7e8f9"]}
~~~

~~~ json
{"kind":"fcm","token":null}
~~~

The answers are RFC 0005's. `404 No such Channel` now also answers a `refs` with any entry not on the Radio's list, and nothing is registered. The 10-a-minute limit is per key, across both families.

**The `notify` setting.** Each notify token carries one:

| `notify` | What the Radio gets |
|---|---|
| `turns` | The default. A `turn` push when a Turn starts on one of its `refs` |
| `words` | A `transcript` push when the Turn's words are ready, or it's clear there will be none (below). No `turn` push |
| `off` | Nothing. The token is kept, so the person can turn notifications back on without the platform's permission prompt again |
{: title="notify"}

The service keeps it with the token. A Radio changes it by registering again with the same token. It has no effect on a `wake` token.

**When a Radio registers.** As RFC 0005 says, and also: each time its Channel list changes, with its new `refs`; each time its person changes `notify`; and, for `webpush`, on the service worker's `pushsubscriptionchange` event. It clears its notify token when its person turns notifications off at the platform, or signs out.

### Which kinds the service takes

A Radio asks with a signed `GET` to the same path, with no body:

~~~
GET /radio/push?key=<key>&ts=<ts>&nonce=<nonce>&sig=<sig>
~~~

~~~ json
{"kinds":["apns-ptt","apns-alert","fcm","webpush"],
 "vapid":"BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U"}
~~~

| Field | Type | Meaning |
|---|---|---|
| `kinds` | array of strings | The kinds this service sends to. A deployment without FCM credentials, say, leaves `fcm` out |
| `vapid` | string | Only when `kinds` has `webpush`: the service's VAPID public key, base64url of the uncompressed P-256 point ([RFC 8292] section 3.2). The browser subscribes with it as `applicationServerKey` |
{: title="GET /radio/push answer"}

It answers 200, or the signature, key and 423 answers of `POST`. A service that predates this RFC answers 404 or 405, and the Radio takes it to mean `apns-ptt` only.

### When the service pushes

RFC 0005's rules stand for every push: never to the Talker's Radio, never to a Radio on the Channel now (joined by reference), never more than 20 a minute to one Radio (across both families, dropped not queued), never while the Account is closed, and never delaying `granted`, `talking` or `transcript`. A push is sent once and not retried.

**A `turn` push.** When it sends `granted`, the service pushes to:

- every `wake` token registered for the Channel, as today; and
- every `notify` token whose `refs` hold the Channel and whose `notify` is `turns`, except a Radio that has a `wake` token for this same Channel. That Radio is being woken, and a banner as well would be twice.

**A `transcript` push** goes to every `notify` token whose `refs` hold the Channel and whose `notify` is `words`, once per Turn, at the first of:

- **the Turn's Transcript is sent** to the Channel (the `transcript` message);
- **the Turn's `end`,** when the Channel is Private or the Account's Transcripts are paused, since no Transcript will come;
- **30 seconds after `end`,** with no Transcript by then: the Talker's Radio didn't POST it (a Turn that became Private part way, an old Radio, a lost connection), or transcription failed. A Transcript that comes later sends nothing more.

"On the Channel now" is judged when the push goes: a Radio that was on the Channel for the Turn but has since left is pushed to.

**Quiet by default.** For each Radio and Channel, the service remembers when it last sent an alerting push. A push for the same Radio and Channel within **60 seconds** of that is a **quiet update**: it carries `"quiet":true`, and each kind's request below makes it replace the Channel's notification without a sound, vibration or lit screen. So a busy Channel alerts a person at most once a minute, and the one notification on their screen still shows the latest Turn. A `wake` push is never quiet.

### The payload

Still the same for every kind:

~~~ json
{"ref":"3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21","event":"turn","turn":"9b2e4c1d7a3f5e60"}
~~~

~~~ json
{"ref":"3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21","event":"transcript","turn":"9b2e4c1d7a3f5e60",
 "quiet":true}
~~~

| Field | Type | Meaning |
|---|---|---|
| `ref` | string | The Channel, as today |
| `event` | string | New. `turn`: a Turn has started. `transcript`: the Turn's words are ready, or there will be none |
| `turn` | string | New. The Turn's id: 16 lowercase hex characters the service makes at random at `granted`. It means nothing outside this Channel and is never reused |
| `quiet` | boolean | New. Present, and `true`, only on a quiet update |
{: title="Push payload, after this RFC"}

It carries no Talker's name, no sender id, no `spurt`, no Channel name, no words and never audio. A `wake` push carries `event` `turn` and the `turn` id too; today's iPhone ignores them, as RFC 0005 requires.

### Looking up a Turn

A notified Radio finds out who spoke, and what they said, with its signed `/transcripts` request and a new query parameter, `turn`:

~~~
GET https://<service host>/transcripts?token=<token>&ref=<ref>
                    &turn=9b2e4c1d7a3f5e60
                    &key=<key>&ts=<ts>&nonce=<nonce>&sig=<sig>
~~~

`turn` is by reference only, so the request MUST be signed and carry `ref`. `turn` with `channel`, or with `before`, is 400. The answers table is unchanged, and the 200 body is new:

~~~ json
{"turn":{"name":"Pat","state":"ended","at":1764792000000,"text":"Dinner's ready"}}
~~~

~~~ json
{"turn":{"name":"Pat","state":"talking"}}
~~~

~~~ json
{"turn":null}
~~~

| Field | Type | Meaning |
|---|---|---|
| `turn` | object or `null` | The Turn, or `null` when the service doesn't know it on this Channel, or has forgotten it |
| `name` | string | The Talker's name at the time, as in `transcript` |
| `state` | string | `talking` while the Turn goes on, `ended` after |
| `at` | integer | `ended` only: when it ended, as in `transcript`. The Transcript's own `at` when it has one |
| `text` | string | Only when the Turn has a Transcript: its words. Never for a Private Turn, or one with no Transcript yet |
{: title="/transcripts?turn answer"}

**What the service keeps to answer it.** A stored Transcript keeps its Turn's id with it, so a Turn with a Transcript is found for as long as the Transcript is kept. Besides that, the service keeps, in memory only, the id, the Talker's name and the end time of the last 20 Turns of each Channel, for 10 minutes after each one's `end`. That is what answers for a Turn in progress, a Private Turn, or one whose Transcript isn't ready. It applies on a Private Channel too: a name and a time, never words. A restart loses it, and the answer is then `null`.

### Telling a Radio on its connection: `elsewhere`

A Radio that holds a connection open all day doesn't need a push server: the service can tell it over that connection. The notifier treats an open connection as one more way to reach a Radio, beside the push kinds, with the same rules.

**Which Radios.** The service sends `elsewhere` on each connection a Radio has open **by reference with its key**, when that Radio:

- has **no `notify` token** (a Radio with one is pushed to instead, so it isn't told twice); and
- has the Turn's Channel on its Channel list, and **isn't on that Channel now**.

A connection joined by name never gets it. Every rule of When the Service Pushes applies as to a push: never to the Talker's Radio, at most 20 a minute to one Radio (counted with its pushes), dropped not queued, and never delaying `granted`, `talking` or `transcript` on the Channel the Turn is on.

**When.** Both events, for every Radio it goes to; there is no `notify` setting for it:

- **`turn`** when the service sends `granted` on the other Channel;
- **`transcript`** at the first of the three moments a `transcript` push goes (the Transcript is sent; `end` on a Private Channel or while paused; 30 seconds after `end`).

**Quiet** is the notifier's one rule: an `elsewhere` within 60 seconds of the last alerting one, or alerting push, to the same Radio for the same Channel carries `"quiet":true`.

~~~ json
{"t":"elsewhere","ref":"a01b6c2d8e9f40718293a4b5c6d7e8f9","event":"turn",
 "turn":"9b2e4c1d7a3f5e60","name":"Pat"}
~~~

~~~ json
{"t":"elsewhere","ref":"a01b6c2d8e9f40718293a4b5c6d7e8f9","event":"transcript",
 "turn":"9b2e4c1d7a3f5e60","name":"Pat","at":1764792000000,"text":"Dinner's ready",
 "quiet":true}
~~~

| Field | Type | Meaning |
|---|---|---|
| `ref` | string | The other Channel, as the Radio's Channel list gave it. The Radio shows that list's name for it |
| `event` | string | `turn` or `transcript`, as in the push payload |
| `turn` | string | The Turn's id, as in the push payload |
| `name` | string | The Talker's name, as in `talking` |
| `at` | integer | `transcript` only: when the Turn ended, or the Transcript's own `at` when it has one |
| `text` | string | `transcript` only, and only when the Turn has a Transcript: its words. Never on a Private Channel |
| `quiet` | boolean | Present, and `true`, only on a quiet update |
{: title="elsewhere"}

**Why names and words here, when a push has none.** `elsewhere` goes only on the Radio's own TLS connection to the service, as `talking` and `transcript` do, never through Google, Apple or Mozilla. So the Radio needs no lookup, which matters on the puck, whose small HTTP client would otherwise make one signed request per Turn. It gives a Radio only what it could get by joining that Channel: the name `talking` gives, and the Transcript `/transcripts` gives.

**A Radio that doesn't know `elsewhere`** ignores it, as every Radio ignores a `t` it doesn't know. Today's R1 and puck do just that.

### Each kind's request

**`fcm`:** an FCM HTTP v1 send ([FCM HTTP v1]), authorised with an OAuth 2.0 access token for the scope `https://www.googleapis.com/auth/firebase.messaging`, made from the service account, and reused until it expires:

~~~
POST https://fcm.googleapis.com/v1/projects/<project>/messages:send
Authorization: Bearer <access token>
Content-Type: application/json

{"message":{
  "token":"dQw4w9WgXcQ:APA91bH...x7",
  "data":{"overline":"{\"ref\":\"3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21\",\"event\":\"turn\",\"turn\":\"9b2e4c1d7a3f5e60\"}"},
  "android":{"priority":"HIGH","ttl":"3600s",
             "collapse_key":"3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21"}}}
~~~

- **Data-only:** no `notification` block, so the app's `FirebaseMessagingService` gets every message and builds the notification itself, after its lookup.
- **`data` holds one key, `overline`,** whose value is the payload as a JSON string, since FCM's `data` values must be strings ([FCM Message]).
- **`priority`** is `HIGH`, so a dozing phone gets it at once, and `NORMAL` for a quiet update. A high-priority message must end in a notification the person can see, or FCM deprioritises the app ([FCM priority]); every one of ours does.
- **`collapse_key`** is the Channel's `ref`, so a phone that was offline gets the latest push for each Channel, not a backlog. FCM keeps at most 4 collapse keys per device at once ([FCM Message]); for a Radio with more Channels, an offline phone may lose an update, which only means its notification is a Turn behind until the next one.
- **`ttl`** is one hour (open question 9).

**`webpush`:** a push message to the subscription's `endpoint` ([RFC 8030] section 5), with VAPID ([RFC 8292]) and the payload encrypted to the subscription's keys ([RFC 8291]):

~~~
POST <endpoint>
TTL: 3600
Urgency: high
Topic: 3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21
Content-Encoding: aes128gcm
Content-Type: application/octet-stream
Authorization: vapid t=<JWT>, k=<VAPID public key>

<the payload JSON, encrypted as one aes128gcm record>
~~~

| Header | Value |
|---|---|
| `TTL` | `3600`. RFC 8030 requires it |
| `Urgency` | `high`, or `normal` for a quiet update ([RFC 8030] section 5.3) |
| `Topic` | The Channel's `ref`. A push with the same `Topic` replaces one the push service is still holding ([RFC 8030] section 5.4). A `ref`, 32 hex characters, fits the 32-character limit and the base64url alphabet |
| `Content-Encoding` | `aes128gcm`, the only encoding RFC 8291 allows |
| `Authorization` | `vapid`, with `t` a JWT signed ES256 whose `aud` is the endpoint's origin, `exp` at most 24 hours ahead (the service uses 12 and reuses it), and `sub` a `mailto:` or `https:` contact that is the service's setting; and `k` the VAPID public key ([RFC 8292] sections 2 and 3) |
{: title="Web Push headers"}

The payload is under 200 bytes, far inside the 3,993 octets RFC 8291 allows. A push service answers 201 when it has taken the message.

**Push services the service sends to.** A Web Push endpoint is a URL the Radio chose, so the service sends only to hosts on its own list, a setting that starts with `fcm.googleapis.com` (Chrome), `updates.push.services.mozilla.com` (Firefox), `web.push.apple.com` (Safari) and hosts ending `.notify.windows.com` (Edge). A registration with any other host, an IP address, a port, or a scheme other than `https` is 400 `Bad push`.

**`apns-alert`:** an APNs request, as RFC 0005's, to `api.push.apple.com` or `api.sandbox.push.apple.com` for `env` `sandbox` ([APNs request]):

| Header | Value |
|---|---|
| `apns-push-type` | `alert` |
| `apns-topic` | The app's bundle id, such as `nz.chrisbarlow.popsradio`, with no suffix. The service's setting |
| `apns-priority` | `10`, or `5` for a quiet update |
| `apns-expiration` | One hour from now, in seconds since 1970 |
| `apns-collapse-id` | The Channel's `ref`: 32 bytes, inside APNs' 64 |
{: title="APNs headers for a notification"}

~~~ json
{"aps":{"alert":{"title":"Pop's Radio","body":"Someone is talking"},
        "mutable-content":1,"thread-id":"3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21",
        "sound":"default"},
 "ref":"3f9c0a1e5b7d4c2a9e8f1b6d0c4a7e21","event":"turn","turn":"9b2e4c1d7a3f5e60"}
~~~

- **`mutable-content` 1** hands the push to the app's notification service extension before it is shown ([UNNotificationServiceExtension]). The extension does the lookup, and replaces the title and body with the words table's.
- **The `alert` is a fallback** that says nothing private: "Pop's Radio" and "Someone is talking", or "Someone spoke" for a `transcript` push. If the extension runs out of time, the system shows it as it is.
- **The payload's fields sit beside `aps`,** as Apple asks for custom keys ([Generating a remote notification]), and as `apns-ptt`'s do.
- **`thread-id`** groups a Channel's notifications.
- **A quiet update** has no `sound`, and has `"interruption-level":"passive"` in `aps`, so it goes into the list without lighting the screen.

**`apns-ptt`** is sent as RFC 0005 says, with the payload's new fields.

### When the service forgets a token

Without being asked:

- **Every kind:** the Radio is removed, signs out, or is removed with its Person; the Account is erased.
- **`apns-ptt`:** `ref` leaves the Radio's Channel list, as today.
- **Notify kinds:** a Channel that leaves the Radio's list leaves `refs`. A token whose `refs` are then empty is forgotten.
- **`apns-ptt`, `apns-alert`:** APNs answers 410 (`Unregistered`, `ExpiredToken`), or 400 with `BadDeviceToken` or `DeviceTokenNotForTopic` ([APNs responses]).
- **`fcm`:** FCM answers 404 `UNREGISTERED`, or 403 `SENDER_ID_MISMATCH` ([FCM errors]). Not 400 `INVALID_ARGUMENT`, which more often means the service's own message is wrong; that is logged.
- **`webpush`:** the push service answers 404, which RFC 8030 uses for an expired subscription (section 7.3), or 410, which push services also send for one the browser has dropped.

Any other failure is logged, and the push is lost, as today.

### What a Radio shows

This is client behaviour, not wire. It goes into `docs/client-behaviour.md` as a new section, **Notifications**, on the fold-in, and every client's tests read its table, as `RadioState`'s tests read the states table. It is here so the RFC can be read as a whole.

> ## Notifications
>
> Every Radio does these: a Radio with a notify token ([Overline](protocol.md#waking-and-notifying-a-radio)), such as the Android phone, talk.html and the iPhone, on a push; and a Radio that stays on one Channel, such as the R1 and the puck, on `elsewhere`. From [RFC 0009](rfcs/0009-notifications.md), #474.
>
> **On a push, the Radio looks the Turn up** (`/transcripts` with `turn`), then shows the row the lookup gives. **On `elsewhere`, it needs no lookup:** `name` and `text` are in the message, and its rows are the `ended` ones for `transcript` and `talking` for `turn`.
>
> | The lookup or `elsewhere` gives | Title | Body |
> |---|---|---|
> | `talking` | The Channel name | "Pat is talking" |
> | `ended`, with `text` | The Channel name | "Pat: Dinner's ready" |
> | `ended`, no `text` | The Channel name | "Pat spoke" |
> | `null`, or the lookup failed, on a `turn` push | The Channel name | "Someone is talking" |
> | `null`, or the lookup failed, on a `transcript` push | The Channel name | "Someone spoke" |
> {: title="Notification words"}
>
> - **The title is the Channel name** from the Radio's own Channel list. A `ref` not on its list shows nothing; the Radio fetches its list.
> - **"Pat" is `name`** from the lookup.
> - **A Private Turn never shows words,** whatever the lookup gives. A Radio that knows the Channel is Private shows "Pat spoke".
> - **Words are cut** at 200 characters, with "…", or where the platform cuts them first.
> - **One notification per Channel.** Its tag, notification id or collapse id is the `ref`, so a new one replaces the last.
> - **A quiet update** replaces it without a sound, vibration or lit screen: Android with `setOnlyAlertOnce`, the browser with `renotify` false, the iPhone with `passive`. A push that isn't quiet alerts, as the platform's default does: no sounds of our own.
> - **A tap opens the Radio on that Channel,** joining it, with `replay=1` where it can.
> - **The lock screen** follows the platform's own setting for showing a notification's content.
> - **The setting** is one control: "Notify me of: each Turn / what was said / nothing", sent as `turns`, `words`, `off`.
>
> **On a Radio that stays on one Channel** (the R1, the puck), the notification is a line on its own screen, not a platform notification:
>
> - **The line** is the title and body together: "family · Pat is talking", then "family · Pat: Dinner's ready". The `transcript` line replaces the `turn` line for the same Turn. Its own Channel's screen states and Transcripts stay as they are; the line sits below them where the newest Transcript would otherwise be the last thing.
> - **One line, the newest,** whatever the Channel. It goes when the person changes Channel, or after 10 minutes.
> - **A sound only when it alerts:** the notice tone, a short soft two-note chime, once, when `elsewhere` isn't quiet and the Radio's own Channel is READY. Never while it is hearing a Turn, talking, or waiting for `granted`; a quiet one, or one in the middle of a Turn, only updates the line.
> - **The screen:** a dimmed screen brightens for an alerting one, and not for a quiet one. A sleeping R1 is not woken.
> - **Going to that Channel** is the Radio's usual Channel control. On the R1, a tap on the line goes there, joining with `replay=1`.
> - **No setting** on the R1 or the puck for now: every Channel on its list, both events.

## Compatibility and version

**Nothing changes for a Radio that doesn't use this.** A talk.html that hasn't registered never calls `/radio/push`, and gets no new answer anywhere. A `/transcripts` without `turn` answers as before. A Radio joined by reference with no notify token, today's R1 and puck among them, gets `elsewhere` messages it doesn't know, and ignores them, as Control Messages requires.

**Today's iPhone** registers `apns-ptt` with `ref`, and clears with `kind` `apns-ptt` and `"token":null`. Both get the same answer, with the same effect, since an `apns-ptt` registration replaces only a `wake` token and that is the only token it ever had. Its pushes gain `event`, `turn` and nothing else; RFC 0005 already requires a Radio to ignore payload fields it doesn't know.

**A Radio that knows this, with a service that doesn't:** `GET /radio/push` is 404 or 405, so the Radio knows to offer no notifications. Were it to register anyway, the old service answers 400 `Bad push` for the unknown `kind`. An old service ignores `turn` on `/transcripts` and answers with a `list`; a Radio that sent `turn` and got no `turn` member treats it as a failed lookup.

**Does this need `overline.v2`?** Taking each part in turn:

- **The new kinds, `refs` and `notify`** change what `POST /radio/push` accepts. A request a conforming Radio could already send (`apns-ptt`, with `ref`) gets the same answer as before. The only requests whose answer changes are ones that were 400 `Bad push` because the service didn't know the `kind`, and RFC 0005 said in so many words that "other kinds come by RFC". The third exception covers this as a new use of an endpoint that leaves every existing request's answer alone. The fold-in names it in the exception's list.
- **`GET /radio/push`** is a new method on an existing path: the third exception's new endpoint.
- **`turn` on `/transcripts`** is a new query parameter, and its answer is only for the Radio that sends it: the third exception, as `replay=1` was.
- **`elsewhere`** is a new control message: the first exception, as `channels` was.
- **The payload's new fields** aren't sent on a connection. The payload's own rule, that a Radio ignores fields it doesn't know so later RFCs can add to them, covers them.
- **One token per family** in place of one per Radio changes only what a Radio holding two kinds keeps, and no Radio could hold two before.

**So: `overline.v1`, no bump.** `joined`'s `v` and the Frame `version` byte stay 1, and the only thing new on a connection is a control message. The fold-in adds `elsewhere` to the first exception's list, and "new push kinds, `GET /radio/push` and the `turn` parameter" to the third's.

**The move.** The credentials first, set by a person (the FCM service account and the VAPID key pair as Worker secrets). Then the service, which can be tested against fakes of FCM, a push service and APNs. Then the five clients, in any order: the R1 and the puck need only the service's `elsewhere`, not the credentials. Nothing else has to move.

## Tests

| Lane | Registering | Pushing | Looking up | Showing |
|---|---|---|---|---|
| service | Each kind registers with its token shape, and a bad one is 400; `refs` with a Channel not on the list is 404 and registers nothing; a field of another kind is 400; a `webpush` endpoint off the list, or an IP address, is 400; `fcm` replaces `apns-alert` but leaves `apns-ptt`; `null` clears only its family; `notify` defaults to `turns`; `GET /radio/push` lists the kinds and the VAPID key; a Channel leaving the list leaves `refs`, and the last one forgets the token; fakes answering FCM 404 `UNREGISTERED`, Web Push 404 and 410, and APNs 410 forget it, and FCM 400 doesn't | A Turn pushes `turn` to `turns` tokens for the Channel and none to `words` or `off`; never to the Talker or a Radio on the Channel; not to a notify token of a Radio woken for this Channel; `transcript` goes once, on the Transcript, at `end` on a Private Channel or while paused, and 30 s after `end` without one; a second push within 60 s is quiet, and one after 60 s isn't; 20 a minute; none while closed; each fake checks the request: FCM's data-only body, priority, `collapse_key` and `ttl`; Web Push's headers, the VAPID JWT, and a payload the test decrypts with the subscription's keys (RFC 8291's example in its Appendix A as a vector); APNs' headers and `mutable-content` | `turn` gives `talking`, then `ended` with `text`; a Private Turn has no `text`; an unknown id, another Channel's id, or one past 10 minutes with no Transcript is `null`; `turn` with `channel` or `before` is 400; unsigned is refused | |
| phone (Android) | Registers `fcm` with its whole list, again when the list changes or the token does, and clears on sign-out | A data message builds a notification after the lookup; a quiet one doesn't alert | Uses `/transcripts?turn` | Each row of the words table; one notification per Channel; a tap opens the Channel. A person's video of a notification on a locked phone |
| web | Subscribes with `vapid`, registers `webpush`, re-registers on `pushsubscriptionchange` | The service worker shows a notification after the lookup, with `tag` the `ref` and `renotify` only when not quiet | The same | Each row of the table; a tap opens talk.html on the Channel. A screenshot |
| ios | Registers `apns-alert` beside `apns-ptt` | The extension replaces the fallback; a quiet update is passive | The same | Each row of the table (`swift test`); a person's screenshot |
| service, `elsewhere` | | A Turn on another Channel on the Radio's list sends `turn` then `transcript` on its open by-reference connection, with `name`, and `text` only when not Private; none for the Channel it is on, to a Radio with a notify token, on a connection joined by name, or to the Talker's Radio; quiet within 60 s, counted with its pushes; the 20 a minute | | |
| core (C, for the puck) | | Parses `elsewhere`, and ignores it with a missing or bad field | | The line's words for each row of the table, cut to the screen; the notice tone only when READY and not quiet |
| R1 | | Today's R1 ignores `elsewhere` (a test with the message) | | The line, replaced by the `transcript` one; the tone and brightening only when alerting; a tap joins that Channel. A person's video on an R1 |
| puck | | | | The line and the tone, from core; a render sheet of the line (`make -C firmware/render`), and a person's photo |

## Security and privacy

- **No words, names or audio through push servers.** A push carries a Channel's reference, an event, a random Turn id and a flag. Google (FCM, and Chrome's push service), Mozilla, Apple and Microsoft learn the token, the reference, the times Turns started or were transcribed, and whether a push was quiet. They don't learn who spoke, the Channel name or what was said. FCM and APNs payloads are readable by Google and Apple; Web Push payloads are encrypted to the browser ([RFC 8291]), but they carry the same payload anyway, so one rule covers every kind. The `ref` was already in RFC 0005's pushes, and now also sits in `Topic` and the collapse ids.
- **What the Radio fetches, it already could.** The lookup is signed and needs `ref` on the Radio's list, so it gives a Radio only what a Member gets: the Talker's name, which a Member on the Channel sees in `talking`, and the Transcript, which `/transcripts` already gives. The Turn id is random, 64 bits, and means nothing on another Channel.
- **Private keeps a little more, for a little while.** For a Private Turn the service keeps the Talker's name and end time in memory for 10 minutes, so a notification can say "Pat spoke". Never words, never storage, never a log. That is a short record of who spoke when on a Private Channel (open question 4).
- **Words on a lock screen.** "Pat: Dinner's ready" may show on a locked phone, and is the person's choice with `words`, or their platform's lock-screen setting. A Private Turn never shows words.
- **Tokens never leave the service.** As RFC 0005: never logged, never shown, never sent back, erased with the Radio and the Account. A Web Push subscription's keys are as secret as a token.
- **The service doesn't fetch URLs a Radio chose.** A `webpush` endpoint is sent to only on the list of push services, by `https`, on the default port, so a Radio can't make the service send requests into someone else's network.
- **Notifications can't be used to pester.** Pushes come only from Turns, which only a Member on the Channel can start; one push per Turn per Radio; 20 a minute; and only one alert a minute per Channel.
- **Credentials stay out of the repo.** The FCM service account's key and the VAPID private key are Worker secrets, set by a person, as the APNs key is. The VAPID public key is not secret, and is given to any paired Radio.
- **Only paired Radios.** A talk.html that joins by name has no key and can't register: notifications need a signed-in or code-paired talk.html. `elsewhere` goes only on a connection joined by reference with a key.
- **`elsewhere` carries names and words, on the Radio's own connection.** It is the one place this RFC puts words in a message, and it goes only over TLS between the service and the Radio, as `transcript` does. A Private Turn's `elsewhere` has the name and never `text`. A Radio learns nothing about a Channel it isn't on the list of. On the R1 and the puck the words show on a screen on the bench, as Transcripts already do.

## Alternatives

- **A second system beside the push path,** such as `/radio/notify` with its own payload. Two registrations, two notifiers and two sets of rules to keep in step. Spec #474 chose one.
- **Names and words in the payload.** The Radio could show the notification without a lookup, and FCM's own notification messages could show it with no app code at all. But every word said in a family would pass through Google's and Apple's servers, readable, and a Private Channel's rule would rest on each push server's goodwill. The lookup costs one signed request per notification.
- **Words only in Web Push,** whose payloads are encrypted end to end. Then the payload is no longer the same for every kind, and Android and iPhone still need the lookup.
- **Background pushes and a local notification** in place of `apns-alert` with `mutable-content`. iOS throttles background pushes, sends them at priority 5, and drops them when the app was swiped away, so a person would often get nothing. The notification service extension runs for every alert push.
- **Firebase's JavaScript SDK for talk.html,** in place of standard Web Push. It ties the browser to Google, and Web Push works in every current browser without it.
- **The service uses the Radio's whole list, with no `refs`.** Simpler, and a new Channel is notified at once. But a person couldn't mute one Channel on one Radio without a new field later, and `refs` gives the service an explicit check. Open question 2.
- **Several notify tokens per Radio.** A Radio is one device, with one notification system. A browser and a phone are two Radios.
- **`(who, spurt)` or `at` as the Turn id.** Sender ids are reused after a Member leaves, and `spurt` wraps, so `(who, spurt)` isn't unique for long; `at` is only known at `end`. A random id made at `granted` is both. Open question 3.
- **A new endpoint for the lookup,** such as `GET /radio/turn`. `/transcripts` already answers "what was said on this Channel", with the right checks; spec #474 named it.
- **The client decides when to be quiet.** No `quiet` field, but three clients each keep the same 60-second rule, and the iPhone's fallback can't. The service decides once.
- **Drop pushes within the minute** rather than send quiet updates. Fewer pushes, but a `words` person would never see the words of a Turn that came 30 seconds after another. Open question 7.
- **`turns` also sends the `transcript` push,** updating "Pat is talking" to "Pat: Dinner's ready". Two pushes per Turn for every default Radio. Open question 5.
- **No TTL, as `apns-ptt`.** A wake is useless late; a notification an hour late still says what was missed. Open question 9.
- **The R1 through FCM.** The R1 has no Google Play services, so no FCM, and it is on a connection anyway.
- **The R1 and the puck hold a second connection,** or one connection per Channel, to hear every Channel. Several times the sockets, Durable Object wakes and battery, for a line on a screen.
- **`elsewhere` with no name or words,** as a push, and the Radio looks the Turn up. The same payload everywhere, but a signed HTTP request per Turn on the puck, for what the service could send on a connection it trusts as much. Open question 15.
- **`elsewhere` also to a Radio with a notify token.** An Android phone on "kitchen" would then show "family · Pat is talking" twice: once in the app and once from FCM. Open question 16.

## Open questions

1. **Three new kinds, `fcm`, `webpush` and `apns-alert`, in a `notify` family beside `apns-ptt`'s `wake` family, one token of each per Radio?** *Recommendation:* yes, as written. It is spec #474's decision, and lets an iPhone be woken for one Channel and notified of the rest.
2. **An explicit `refs`, or the service uses the Radio's whole list?** *Recommendation:* `refs`, 1 to 100, which the Radio sets to its whole list by default and sends again when its list changes. It leaves room to mute one Channel on one Radio without another change to the wire.
3. **The Turn's id: 16 random hex characters made at `granted`, in the payload only, and looked up with `/transcripts?turn=`?** *Recommendation:* yes. It is unique at `granted`, unlike `(who, spurt)` or `at`, says nothing, and needs no change to `transcript` or `granted`.
4. **The service keeps, in memory only, the id, name and end time of a Channel's last 20 Turns for 10 minutes, on a Private Channel too?** *Recommendation:* yes, so a Private Turn's notification can say "Pat spoke". Never words, and a Member on the Channel saw the name anyway. If both people would rather keep nothing for Private, its notifications say "Someone spoke".
5. **`turns` sends only the `turn` push and `words` only the `transcript` push?** *Recommendation:* yes, one push per Turn per Radio. A `turns` person who wants the words opens the Channel.
6. **A `transcript` push at the Transcript, at `end` when Private or paused, or 30 seconds after `end`?** *Recommendation:* yes. 30 seconds is well past a normal Transcript (a few seconds) and short enough to still be news.
7. **Quiet: the service decides, per Radio and Channel, 60 seconds after the last alerting push, and still sends every Turn as a quiet update?** *Recommendation:* yes. One rule in one place, and the notification on screen is never stale.
8. **No notification `turn` push to a Radio woken for that Channel?** *Recommendation:* yes. Its Push to Talk banner already says it; the `transcript` push still goes to it if its setting is `words`.
9. **One hour's TTL and expiry for notify kinds?** *Recommendation:* yes. An hour-old "Pat spoke" is still worth seeing; a day-old one isn't, and the person will have opened the app by then.
10. **Web Push only to a list of push services, a setting?** *Recommendation:* yes, starting with Chrome's, Firefox's, Safari's and Edge's hosts. Sending to any URL a Radio gives would let it aim the service at anything.
11. **The VAPID public key, and the kinds the service takes, from a signed `GET /radio/push`?** *Recommendation:* yes. A Radio built for another deployment learns both without a rebuild, and a Radio that gets 404 knows to offer no notifications.
12. **Forget an `fcm` token on 404 `UNREGISTERED` and 403 `SENDER_ID_MISMATCH`, but not on 400?** *Recommendation:* yes. A 400 is usually the service's own mistake, and forgetting every token over one bad deploy would silence every Android phone.
13. **The iPhone's fallback words, "Pop's Radio" and "Someone is talking" or "Someone spoke"?** *Recommendation:* yes. They show only if the extension fails, so they must say nothing private.
14. **`overline.v1`, with the new kinds, `GET /radio/push` and `turn` named under the third Versioning exception?** *Recommendation:* yes, as in Compatibility.

15. **`elsewhere` carries `name` and, when not Private, `text`, where a push carries neither?** *Recommendation:* yes. It goes only on the Radio's own TLS connection, as `talking` and `transcript` do, and it saves the puck a signed request per Turn.
16. **`elsewhere` only to a Radio with no notify token, so a phone with one isn't told twice?** *Recommendation:* yes. One way to reach each Radio, chosen by the notifier.
17. **Both events, every Channel, and no setting for `elsewhere`?** *Recommendation:* yes for now. The puck and the R1 have no settings screen; a setting can join `/radio/push` later, as a `notify` kind with no token, without changing `elsewhere`.
18. **On the R1 and puck: one line on screen, and the notice tone only when alerting and READY?** *Recommendation:* yes. It is client behaviour, so either person may change it on the issue; a new sound is the one thing this adds to the sounds the R1 and the puck play.

FCM's reference now marks `message.token` as deprecated in favour of `fid`, a Firebase Installation ID ([FCM Message]). The Android SDK still gives registration tokens, and `token` still sends. If FCM stops taking it, the `fcm` token's shape changes by a later RFC; nothing else here does.

## Decision

Accepted on 6 December 2026 (NZ) by Richard Fortune and Chris Barlow, in #486.
Richard accepted first, from his own account, with the R1 and puck change in
e52160a (2026-12-06T03:25Z); Chris then accepted it (2026-12-06T09:08Z). Every
recommendation to open questions 1 to 18 stands as written.

Folded into Overline by #517: the new push kinds and the
`notify` setting, `GET /radio/push`, the `turn` parameter on `/transcripts`, and
`elsewhere` on the Radio's own connection. `overline.v1` stands, under the first
and third Versioning exceptions.

[RFC 8030]: https://www.rfc-editor.org/rfc/rfc8030
[RFC 8291]: https://www.rfc-editor.org/rfc/rfc8291
[RFC 8292]: https://www.rfc-editor.org/rfc/rfc8292
[Push API]: https://www.w3.org/TR/push-api/
[FCM HTTP v1]: https://firebase.google.com/docs/cloud-messaging/send/v1-api
[FCM Message]: https://firebase.google.com/docs/reference/fcm/rest/v1/projects.messages
[FCM errors]: https://firebase.google.com/docs/reference/fcm/rest/v1/ErrorCode
[FCM priority]: https://firebase.google.com/docs/cloud-messaging/android/message-priority
[UserNotifications]: https://developer.apple.com/documentation/usernotifications
[APNs request]: https://developer.apple.com/documentation/usernotifications/sending-notification-requests-to-apns
[APNs responses]: https://developer.apple.com/documentation/usernotifications/handling-notification-responses-from-apns
[Generating a remote notification]: https://developer.apple.com/documentation/usernotifications/generating-a-remote-notification
[UNNotificationServiceExtension]: https://developer.apple.com/documentation/usernotifications/unnotificationserviceextension
