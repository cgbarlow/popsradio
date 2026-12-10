// A scripted open Member for the phone emulator check (#654): joins a Channel by name, offering
// overline.v1, says it is open (`{"t":"open","on":true}`, RFC 0012), and stays on, pinging every
// 30 s, until it's killed. It takes no Turns: it is only there to be shown open. It logs:
//
//   Pop is open on #family
//
//   BASE=http://127.0.0.1:8787 TOKEN=... node android/ci/open-member.mjs <channel> <name>
//
// TEMPORARY(hack day): the shared test token, sent in the URL. Needs Node 22's WebSocket.
const [channel, name] = process.argv.slice(2);
const base = (process.env.BASE ?? "http://127.0.0.1:8787").replace(/\/$/, "").replace(/^http/, "ws");
const token = process.env.TOKEN ?? "";
if (!channel || !name) {
  console.error("usage: node open-member.mjs <channel> <name>");
  process.exit(2);
}

let you = null;
const ws = new WebSocket(`${base}/channel/${channel}/ws?token=${encodeURIComponent(token)}&name=${encodeURIComponent(name)}`, ["overline.v1"]);
ws.addEventListener("open", () => setInterval(() => ws.send('{"t":"ping"}'), 30_000));
ws.addEventListener("message", (e) => {
  if (typeof e.data !== "string" || e.data.includes('"pong"')) return;
  const m = JSON.parse(e.data);
  if (m.t === "joined") {
    you = m.you;
    ws.send('{"t":"open","on":true}');
  }
  if (m.t === "open" && m.who === you) console.log(`${name} is ${m.on ? "open" : "not open"} on #${channel}`);
});
ws.addEventListener("close", (e) => {
  console.log(`${name} closed: ${e.code} ${e.reason}`);
  process.exit(1);
});
