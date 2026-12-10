// A scripted Member that watches another go open and close, for the iOS simulator checks (#661,
// RFC 0012): joins a Channel by name, prints each `open` it hears with the Member's name, and
// exits 0 once <who> has gone open and then closed <times> times. It sends nothing.
//
//   BASE=http://127.0.0.1:8787 TOKEN=... node ios/ci/watch-open.mjs <channel> <name> <who> <times> <seconds>
//
// TEMPORARY(hack day): the shared test token, sent in the URL. Needs Node 22's WebSocket.
const [channel, name, who, times, seconds] = process.argv.slice(2);
const base = (process.env.BASE ?? "http://127.0.0.1:8787").replace(/\/$/, "").replace(/^http/, "ws");
const token = process.env.TOKEN ?? "";
const want = Number(times);
const limit = Number(seconds);
if (!channel || !name || !who || !(want >= 1) || !(limit > 0)) {
  console.error("usage: node watch-open.mjs <channel> <name> <who> <times> <seconds>");
  process.exit(2);
}

setTimeout(() => {
  console.error(`${name}: ${who} didn't open and close ${want} times within ${limit} s`);
  process.exit(1);
}, limit * 1000);

const names = new Map();
let opened = false;
let closes = 0;
const ws = new WebSocket(`${base}/channel/${channel}/ws?token=${encodeURIComponent(token)}&name=${encodeURIComponent(name)}`, ["overline.v1"]);
ws.addEventListener("message", (e) => {
  if (typeof e.data !== "string") return;
  const m = JSON.parse(e.data);
  if (m.t === "joined") {
    for (const { id, name: n } of m.members ?? []) names.set(id, n);
    console.log(`${name} joined #${channel} as ${m.you}`);
  } else if (m.t === "member" && m.present) {
    names.set(m.id, m.name);
  } else if (m.t === "open") {
    const n = names.get(m.who) ?? `id ${m.who}`;
    console.log(`${name} heard ${n} ${m.on ? "open" : "closed"}`);
    if (n !== who) return;
    if (m.on) opened = true;
    else if (opened) {
      opened = false;
      closes += 1;
      if (closes >= want) {
        ws.close(1000);
        process.exit(0);
      }
    }
  } else if (m.t === "talking") {
    console.log(`${name} heard ${names.get(m.who) ?? `id ${m.who}`} talking`);
  } else if (m.t === "end") {
    console.log(`${name} heard ${names.get(m.who) ?? `id ${m.who}`} end (${m.reason})`);
  }
});
ws.addEventListener("close", (e) => {
  console.error(`${name} closed: ${e.code} ${e.reason}`);
  process.exit(1);
});
