// Names in words (#559). Run: node --test talk/talk-names.test.mjs
// The Portal's phone check (portal/phone.test.mjs) draws them in Chrome, with a U+202E name.
import { test } from "node:test";
import assert from "node:assert/strict";
import { named, nameList, plain, drawn } from "./talk-names.js";

const RLO = "‮";

test("named makes each value in the template a name", () => {
  assert.deepEqual(named`Remove ${"Shed"}?`, ["Remove ", { name: "Shed" }, "?"]);
  assert.deepEqual(named`${"Nana"} turned Private on`, [{ name: "Nana" }, " turned Private on"]);
  assert.deepEqual(named`#${"family"} as ${"Nana"}`, ["#", { name: "family" }, " as ", { name: "Nana" }]);
});

test("plain gives the words back, names and all, and takes a string as it is", () => {
  assert.equal(plain(named`Remove ${`Shed${RLO} 2`}?`), `Remove Shed${RLO} 2?`);
  assert.equal(plain("just words"), "just words");
  assert.equal(plain(null), "");
});

test("nameList joins names with commas, and a last word if given", () => {
  assert.deepEqual(nameList(["a"]), [{ name: "a" }]);
  assert.equal(plain(nameList(["a", "b", "c"])), "a, b, c");
  assert.equal(plain(nameList(["a", "b", "c"], " and ")), "a, b and c");
  assert.deepEqual(nameList([]), []);
});

test("drawn puts each name in a <bdi>, and the words around it as text", () => {
  const doc = { createElement: (tag) => ({ tag, textContent: "" }) };
  const name = `${RLO}ylimaf`;
  assert.deepEqual(drawn(named`To talk on #${name}`, doc), ["To talk on #", { tag: "bdi", textContent: name }]);
  assert.deepEqual(drawn("words", doc), ["words"]);
  assert.deepEqual(drawn(undefined, doc), []);
});
