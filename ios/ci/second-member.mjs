// A second scripted Member for the iOS simulator checks (#299, #300): joins a Channel by name,
// offering overline.v1, pings every 30 s, and stays on until it's killed. It counts the Frames
// of each Turn it hears, and logs them at the Turn's `end`:
//
//   Nana heard a Turn from id 2, spurt 0: 145 Frames, seq 0 to 144, codec 0
//
//   BASE=http://127.0.0.1:8787 TOKEN=... node ios/ci/second-member.mjs <channel> <name>
//
// On SIGUSR2 it takes a Turn of its own, spurt 0, then 1, and so on: the Floor, one silent
// Frame and `end`. /transcribe gives words only to a Turn that ended, so a check that sends
// this Member's words takes its Turn first. It logs, once the Turn has ended:
//
//   Nana took a Turn, spurt 0
//
// TEMPORARY(hack day): the shared test token, sent in the URL. Needs Node 22's WebSocket.
const [channel, name] = process.argv.slice(2);
const base = (process.env.BASE ?? "http://127.0.0.1:8787").replace(/\/$/, "").replace(/^http/, "ws");
const token = process.env.TOKEN ?? "";
if (!channel || !name) {
  console.error("usage: node second-member.mjs <channel> <name>");
  process.exit(2);
}

/** Turns being heard, by sender id: { spurt, frames, first, last, codecs }. */
const turns = new Map();
/** Our own sender id, the next spurt we take, and the one we're taking now. */
let you = null;
let spurts = 0;
let taking = null;

const ws = new WebSocket(`${base}/channel/${channel}/ws?token=${encodeURIComponent(token)}&name=${encodeURIComponent(name)}`, ["overline.v1"]);
ws.binaryType = "arraybuffer";
ws.addEventListener("open", () => {
  console.log(`${name} is on #${channel}`);
  setInterval(() => ws.send('{"t":"ping"}'), 30_000);
});
ws.addEventListener("message", (e) => {
  if (typeof e.data !== "string") return frame(new DataView(e.data));
  if (e.data.includes('"pong"')) return;
  console.log(`${name} heard ${e.data}`);
  const m = JSON.parse(e.data);
  if (m.t === "joined") you = m.you;
  if (m.t === "granted" && taking !== null) {
    const f = new DataView(new ArrayBuffer(8 + 640));
    f.setUint8(0, 1);
    f.setUint16(2, you);
    f.setUint16(4, taking);
    ws.send(f.buffer);
    ws.send('{"t":"end"}');
  }
  if (m.t === "end" && m.who === you && taking !== null) {
    console.log(`${name} took a Turn, spurt ${taking}`);
    taking = null;
  }
  if (m.t === "end") report(m.who);
});
process.on("SIGUSR2", () => {
  if (you === null || taking !== null) return;
  taking = spurts++;
  ws.send('{"t":"floor"}');
});
ws.addEventListener("close", (e) => {
  console.log(`${name} closed: ${e.code} ${e.reason}`);
  process.exit(1);
});

function frame(v) {
  if (v.byteLength < 8) return;
  const codec = v.getUint8(1), sender = v.getUint16(2), spurt = v.getUint16(4), seq = v.getUint16(6);
  let t = turns.get(sender);
  if (t && t.spurt !== spurt) report(sender);
  t = turns.get(sender) ?? { spurt, frames: 0, first: seq, last: seq, codecs: new Set() };
  t.frames++;
  t.last = seq;
  t.codecs.add(codec);
  turns.set(sender, t);
}

function report(sender) {
  const t = turns.get(sender);
  if (!t) return;
  turns.delete(sender);
  console.log(`${name} heard a Turn from id ${sender}, spurt ${t.spurt}: ${t.frames} Frames, seq ${t.first} to ${t.last}, codec ${[...t.codecs].join(",")}`);
}
