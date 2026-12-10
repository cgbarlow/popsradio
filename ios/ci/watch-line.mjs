// A scripted Member that watches a Line up Channel's Line, for the iOS simulator checks (#698,
// RFC 0013 and 0014): joins a Channel by name, and prints, with Members' names, the Channel's
// Taking turns as it joins, each `line`, each `talking` and each `end` with its reason. It sends
// nothing, and exits 0 after <seconds>, or once <who>'s Turn from the Line has ended <times> times.
//
//   Bob joined #ios-299 as 4, Taking turns line-up
//   Bob heard line: Pop
//   Bob heard Pop talking
//   Bob heard Pop end (silence)
//
//   BASE=http://127.0.0.1:8787 TOKEN=... node ios/ci/watch-line.mjs <channel> <name> <who> <times> <seconds>
//
// TEMPORARY(hack day): the shared test token, sent in the URL. Needs Node 22's WebSocket.
const [channel, name, who, times, seconds] = process.argv.slice(2);
const base = (process.env.BASE ?? "http://127.0.0.1:8787").replace(/\/$/, "").replace(/^http/, "ws");
const token = process.env.TOKEN ?? "";
const want = Number(times);
const limit = Number(seconds);
if (!channel || !name || !who || !(want >= 1) || !(limit > 0)) {
  console.error("usage: node watch-line.mjs <channel> <name> <who> <times> <seconds>");
  process.exit(2);
}

setTimeout(() => {
  console.log(`${name}: ${limit} s up`);
  process.exit(0);
}, limit * 1000);

const names = new Map();
const named = (id) => names.get(id) ?? `id ${id}`;
let lined = false; // <who> has been in the Line since its last Turn
let ends = 0;
const ws = new WebSocket(`${base}/channel/${channel}/ws?token=${encodeURIComponent(token)}&name=${encodeURIComponent(name)}`, ["overline.v1"]);
ws.addEventListener("message", (e) => {
  if (typeof e.data !== "string") return;
  const m = JSON.parse(e.data);
  if (m.t === "joined") {
    for (const { id, name: n } of m.members ?? []) names.set(id, n);
    console.log(`${name} joined #${channel} as ${m.you}, Taking turns ${m.turns ?? "none"}`);
  } else if (m.t === "member" && m.present) {
    names.set(m.id, m.name);
  } else if (m.t === "turns") {
    console.log(`${name} heard Taking turns ${m.mode}`);
  } else if (m.t === "line") {
    const order = (m.order ?? []).map(named);
    if (order.includes(who)) lined = true;
    console.log(`${name} heard line: ${order.join(", ") || "(empty)"}`);
  } else if (m.t === "talking") {
    console.log(`${name} heard ${named(m.who)} talking`);
  } else if (m.t === "end") {
    console.log(`${name} heard ${named(m.who)} end (${m.reason})`);
    if (named(m.who) === who && lined) {
      lined = false;
      ends += 1;
      if (ends >= want) {
        ws.close(1000);
        setTimeout(() => process.exit(0), 100);
      }
    }
  }
});
ws.addEventListener("close", (e) => {
  if (ends >= want) return;
  console.error(`${name} closed: ${e.code} ${e.reason}`);
  process.exit(1);
});
