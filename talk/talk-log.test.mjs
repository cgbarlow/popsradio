// Tests for the browser Radio's Transcript log (talk-log.js). Run: node --test talk/talk-log.test.mjs
// The list itself and its times are checked in talk-history.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { who } from "./talk-log.js";
import { plain } from "./talk-names.js";

test("who marks your own lines", () => {
  assert.equal(plain(who({ name: "Nana", you: false })), "Nana");
  assert.equal(plain(who({ name: "Chris", you: true })), "Chris (you)");
});

test("who keeps the name apart from (you), for the page to draw in a <bdi> (#559)", () => {
  assert.deepEqual(who({ name: "Chris", you: true }), [{ name: "Chris" }, " (you)"]);
  assert.deepEqual(who({ name: "Nana", you: false }), [{ name: "Nana" }]);
});
