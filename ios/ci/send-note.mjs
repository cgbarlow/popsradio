// A scripted Member that sends a Note for the iOS simulator checks (#610): joins a Channel by
// name, sends {"t":"note","text":...}, waits for its own `note` back (its receipt), and leaves.
//
//   BASE=http://127.0.0.1:8787 TOKEN=... node ios/ci/send-note.mjs <channel> <name> <text>
//
// TEMPORARY(hack day): the shared test token, sent in the URL. Needs Node 22's WebSocket.
const [channel, name, text] = process.argv.slice(2);
const base = (process.env.BASE ?? "http://127.0.0.1:8787").replace(/\/$/, "").replace(/^http/, "ws");
const token = process.env.TOKEN ?? "";
if (!channel || !name || !text) {
  console.error("usage: node send-note.mjs <channel> <name> <text>");
  process.exit(2);
}

setTimeout(() => {
  console.error(`${name}: no receipt for the Note within 10 s`);
  process.exit(1);
}, 10_000);

let you = null;
const ws = new WebSocket(`${base}/channel/${channel}/ws?token=${encodeURIComponent(token)}&name=${encodeURIComponent(name)}`, ["overline.v1"]);
ws.addEventListener("message", (e) => {
  if (typeof e.data !== "string") return;
  const m = JSON.parse(e.data);
  if (m.t === "joined") {
    you = m.you;
    console.log(`${name} joined #${channel} as ${you}`);
    ws.send(JSON.stringify({ t: "note", text }));
  } else if (m.t === "note" && m.who === you) {
    console.log(`${name} heard ${e.data}`);
    ws.close(1000);
    process.exit(0);
  }
});
ws.addEventListener("close", (e) => {
  console.error(`${name} closed: ${e.code} ${e.reason}`);
  process.exit(1);
});
