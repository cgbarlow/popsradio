// A scripted Member that goes open for the iOS simulator checks (#659, RFC 0012): joins a
// Channel by name, sends {"t":"open","on":true}, waits for its own `open` back (its receipt),
// stays open for <seconds>, then sends {"t":"open","on":false}, waits for that receipt, and
// leaves. It sends no Frames: it is only seen to be open.
//
//   BASE=http://127.0.0.1:8787 TOKEN=... node ios/ci/go-open.mjs <channel> <name> <seconds>
//
// TEMPORARY(hack day): the shared test token, sent in the URL. Needs Node 22's WebSocket.
const [channel, name, seconds] = process.argv.slice(2);
const base = (process.env.BASE ?? "http://127.0.0.1:8787").replace(/\/$/, "").replace(/^http/, "ws");
const token = process.env.TOKEN ?? "";
const hold = Number(seconds);
if (!channel || !name || !(hold >= 0)) {
  console.error("usage: node go-open.mjs <channel> <name> <seconds>");
  process.exit(2);
}

setTimeout(() => {
  console.error(`${name}: not done within ${hold + 20} s`);
  process.exit(1);
}, (hold + 20) * 1000);

let you = null;
const ws = new WebSocket(`${base}/channel/${channel}/ws?token=${encodeURIComponent(token)}&name=${encodeURIComponent(name)}`, ["overline.v1"]);
ws.addEventListener("message", (e) => {
  if (typeof e.data !== "string") return;
  const m = JSON.parse(e.data);
  if (m.t === "joined") {
    you = m.you;
    console.log(`${name} joined #${channel} as ${you}`);
    ws.send(JSON.stringify({ t: "open", on: true }));
  } else if (m.t === "open" && m.who === you) {
    console.log(`${name} heard ${e.data}`);
    if (m.on) {
      setTimeout(() => ws.send(JSON.stringify({ t: "open", on: false })), hold * 1000);
    } else {
      ws.close(1000);
      process.exit(0);
    }
  }
});
ws.addEventListener("close", (e) => {
  console.error(`${name} closed: ${e.code} ${e.reason}`);
  process.exit(1);
});
