// The note under the state word when a Turn ends. Run: node --test talk/talk-end-note.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { endNote } from "./talk-radio.js";
import { plain } from "./talk-names.js";

test("someone else's Turn: a let-go just says they finished", () => {
  assert.equal(plain(endNote("R1 B", "end")), "R1 B finished");
});

test("someone else's Turn ended by the service says why, in words", () => {
  assert.equal(plain(endNote("R1 B", "silence")), "R1 B's Turn ended: 1.5 s of quiet");
  assert.equal(plain(endNote("R1 B", "limit")), "R1 B's Turn ended: 60 s is the most");
  assert.equal(plain(endNote("R1 B", "left")), "R1 B dropped off");
});

test("a reason we don't know still reads as a sentence", () => {
  assert.equal(plain(endNote("R1 B", "something-new")), "R1 B's Turn ended");
  assert.equal(plain(endNote(undefined, "end")), "Turn finished");
});

test("our own Turn, ended by the service while held, says why and what to do", () => {
  assert.equal(endNote(null, "silence", { yours: true }), "Your Turn ended: 1.5 s of quiet. Let go and press again");
  assert.equal(endNote(null, "limit", { yours: true }), "Your Turn ended: 60 s is the most. Let go and press again");
});

test("an open Turn that gave way to a press says so (RFC 0012, #651)", () => {
  assert.equal(plain(endNote("Pop", "yield")), "Pop's open Turn gave way");
  assert.deepEqual(endNote("Pop", "yield"), [{ name: "Pop" }, "'s open Turn gave way"]);
  assert.equal(plain(endNote(undefined, "yield")), "The open Turn gave way");
});

test("the Talker's name is a name, for the page to draw in a <bdi> (#559)", () => {
  assert.deepEqual(endNote("R1 B", "end"), [{ name: "R1 B" }, " finished"]);
  assert.deepEqual(endNote(null, "left"), ["Turn", " dropped off"]);
});
