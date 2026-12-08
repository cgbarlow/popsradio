// The talk button's first press and the setup's Join (#521, #522, #527). Run: node --test talk/talk-press.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { Microphone, TalkButton, joinGoes, withoutPortalMark, spaceTalks, turnCameIn } from "./talk-press.js";

/** An open that waits until answer() or refuse() is called, as the browser's prompt does. */
function prompt() {
  const p = { calls: 0 };
  p.open = () => {
    p.calls++;
    return new Promise((ok, no) => { p.answer = ok; p.refuse = no; });
  };
  return p;
}

const fakeRadio = () => ({ source: null, presses: 0, press() { this.presses++; } });
const tick = () => new Promise((r) => setTimeout(r, 0));

test("the microphone opens once: a second start while it opens waits for the same", async () => {
  const p = prompt();
  const mic = new Microphone(p.open);
  const a = mic.start();
  const b = mic.start();
  assert.equal(p.calls, 1);
  const src = { name: "mic" };
  p.answer(src);
  assert.equal(await a, src);
  assert.equal(await b, src);
  assert.equal(mic.source, src);
  assert.equal(await mic.start(), src, "once open, start is the same source");
  assert.equal(p.calls, 1);
});

test("a refused microphone says why, and the next start asks again", async () => {
  const p = prompt();
  const mic = new Microphone(p.open);
  const a = mic.start();
  p.refuse(Object.assign(new Error("denied"), { name: "NotAllowedError" }));
  assert.equal(await a, null);
  assert.equal(mic.problem, "No microphone (NotAllowedError), so you can only listen");
  const b = mic.start();
  assert.equal(p.calls, 2);
  p.answer({});
  await b;
  assert.equal(mic.problem, "");
});

test("the first press opens the microphone, gives it to the Radio, and presses", async () => {
  const p = prompt();
  const radio = fakeRadio();
  const said = [];
  const button = new TalkButton({ mic: new Microphone(p.open), radio: () => radio, isDown: () => true, say: (s) => said.push(s) });
  const pressed = button.down();
  assert.equal(p.calls, 1, "the press asks for the microphone");
  assert.deepEqual(said, ["Asking for the microphone…"]);
  assert.equal(radio.presses, 0, "no Turn before the microphone is open");
  const src = { name: "mic" };
  p.answer(src);
  await pressed;
  assert.equal(radio.source, src, "radio.source = mic");
  assert.equal(radio.presses, 1);
});

test("a second press while the microphone is asked for does nothing (the asking guard)", async () => {
  const p = prompt();
  const radio = fakeRadio();
  const button = new TalkButton({ mic: new Microphone(p.open), radio: () => radio, isDown: () => true, say: () => {} });
  const first = button.down();
  await button.down();
  await button.down();
  assert.equal(p.calls, 1);
  assert.equal(radio.presses, 0);
  p.answer({});
  await first;
  assert.equal(radio.presses, 1, "one press, once open");
});

test("let go while it asked: the microphone is the Radio's, but no Turn", async () => {
  const p = prompt();
  const radio = fakeRadio();
  let down = true;
  const button = new TalkButton({ mic: new Microphone(p.open), radio: () => radio, isDown: () => down, say: () => {} });
  const pressed = button.down();
  down = false;
  const src = {};
  p.answer(src);
  await pressed;
  assert.equal(radio.source, src);
  assert.equal(radio.presses, 0);
});

test("no microphone: the press says why and sends no Turn; the next press asks again", async () => {
  const p = prompt();
  const radio = fakeRadio();
  const said = [];
  const button = new TalkButton({ mic: new Microphone(p.open), radio: () => radio, isDown: () => true, say: (s) => said.push(s) });
  const pressed = button.down();
  p.refuse(new Error("no device"));
  await pressed;
  assert.equal(radio.presses, 0);
  assert.equal(said.at(-1), "No microphone (no device), so you can only listen");
  const again = button.down();
  assert.equal(p.calls, 2);
  p.answer({});
  await again;
  assert.equal(radio.presses, 1);
});

test("left the Channel while it asked: nothing is pressed", async () => {
  const p = prompt();
  let radio = fakeRadio();
  const button = new TalkButton({ mic: new Microphone(p.open), radio: () => radio, isDown: () => true, say: () => {} });
  const pressed = button.down();
  const left = radio;
  radio = null;
  p.answer({});
  await pressed;
  assert.equal(left.presses, 0);
});

test("the microphone already open: a press goes straight to the Radio", async () => {
  const p = prompt();
  const mic = new Microphone(p.open);
  const started = mic.start();
  p.answer({});
  await started;
  const radio = fakeRadio();
  const button = new TalkButton({ mic, radio: () => radio, isDown: () => true, say: () => assert.fail("nothing to say") });
  await button.down();
  await tick();
  assert.equal(radio.presses, 1);
  assert.equal(p.calls, 1);
});

test("the setup's Join: only a browser that isn't a Radio, on the Portal's link, signs in (#522, #527)", () => {
  const link = { fromPortal: true, channel: "kitchen" };
  assert.equal(joinGoes({ ...link, paired: false }), "sign-in");
  assert.equal(joinGoes({ ...link, paired: true }), "join", "a paired Radio joins the Channel it picked");
  assert.equal(joinGoes({ ...link, paired: false, byName: true }), "join", "joining by name keeps the test token");
  assert.equal(joinGoes({ fromPortal: false, channel: "kitchen", paired: false }), "join");
  assert.equal(joinGoes({ fromPortal: true, channel: "", paired: false }), "join");
});

test("the Portal's mark is dropped from the link once used, and the rest kept", () => {
  assert.equal(withoutPortalMark("?base=http://127.0.0.1:8787&debug&channel=kitchen&from=portal"), "?base=http://127.0.0.1:8787&debug&channel=kitchen");
  assert.equal(withoutPortalMark("?from=portal&channel=kitchen"), "?channel=kitchen");
  assert.equal(withoutPortalMark("?from=portal"), "");
  assert.equal(withoutPortalMark("?channel=kitchen"), "?channel=kitchen");
});

test("the space bar talks on the radio screen only, never typing, and never from settings (#614)", () => {
  assert.equal(spaceTalks({ onRadio: true, typing: false, settingsOpen: false }), true);
  assert.equal(spaceTalks({ onRadio: true, typing: false, settingsOpen: true }), false, "a settings control works as itself");
  assert.equal(spaceTalks({ onRadio: true, typing: true, settingsOpen: false }), false);
  assert.equal(spaceTalks({ onRadio: false, typing: false, settingsOpen: false }), false);
});

test("a Turn coming in is the state moving to LISTENING, which closes settings (#510, #614)", () => {
  assert.equal(turnCameIn("READY", "LISTENING"), true);
  assert.equal(turnCameIn("CONNECTING", "LISTENING"), true);
  assert.equal(turnCameIn("LISTENING", "LISTENING"), false, "the same Turn, drawn again");
  assert.equal(turnCameIn("LISTENING", "READY"), false);
  assert.equal(turnCameIn("READY", "WAIT"), false);
});
