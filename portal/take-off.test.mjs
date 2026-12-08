// Taking a Radio off a Channel from the Channel's card (#635): the Remove… button's confirm.
import { test } from "node:test";
import assert from "node:assert/strict";
import { takeOffConfirm, tookOffText, mayTakeOff } from "./take-off.js";
import { plain } from "../talk/talk-names.js";

const r1a = { ref: "a".repeat(32), name: "R1 A", person: null, on: true };
const linked = { ...r1a, person: "pat@example.nz" };
const names = (parts) => parts.filter((p) => typeof p !== "string").map((p) => p.name);

test("a Radio with its own Channels: asked once, and it stays paired", () => {
  const c = takeOffConfirm(r1a, "family");
  assert.equal(plain(c.text), "Take R1 A off #family? It leaves the Channel now, and stays paired.");
  assert.equal(c.yes, "Remove");
  assert.equal(c.unlink, false);
  assert.deepEqual(names(c.text), ["R1 A", "family"]);
});

test("a Radio on no other Channel: it says it goes back to its pairing screen", () => {
  const c = takeOffConfirm(r1a, "family", undefined, 0);
  assert.equal(
    plain(c.text),
    "Take R1 A off #family? It leaves the Channel now, and stays paired. It has no other Channel, so it goes back to its pairing screen until it's added to one.",
  );
  assert.ok(!plain(takeOffConfirm(r1a, "family", undefined, 2).text).includes("pairing screen"));
  assert.ok(plain(takeOffConfirm(linked, "family", "none", 0).text).includes("It has no other Channel, so it goes back to its pairing screen"));
});

test("a Radio that follows a Person with no role: unlink and take off, or take the Person off instead", () => {
  const c = takeOffConfirm(linked, "family", "none");
  assert.equal(
    plain(c.text),
    "R1 A follows pat@example.nz's Channels, so it can't leave #family on its own. Unlink it and take it off #family? " +
      "It stays paired, keeps its other Channels as its own, and stops following pat@example.nz. " +
      "Or keep it linked: take pat@example.nz off #family on the People tab.",
  );
  assert.equal(c.yes, "Unlink and remove");
  assert.equal(c.unlink, true);
});

test("a Radio that follows an Owner or Admin: only unlinking takes it off, since they have every Channel", () => {
  for (const [role, who] of [["owner", "an Owner"], ["admin", "an Admin"]]) {
    const c = takeOffConfirm(linked, "family", role);
    assert.match(plain(c.text), /^R1 A follows pat@example\.nz's Channels, so it can't leave #family on its own\. Unlink it and take it off #family\?/);
    assert.ok(plain(c.text).endsWith(`pat@example.nz is ${who}, who has every Channel, so unlinking is the only way.`));
    assert.equal(c.unlink, true);
  }
});

test("a Radio that follows a Person whose role isn't known yet: no advice about their role", () => {
  const c = takeOffConfirm(linked, "family", undefined);
  assert.ok(plain(c.text).endsWith("and stops following pat@example.nz."));
  assert.equal(c.unlink, true);
});

test("what the page says once it's done", () => {
  assert.equal(plain(tookOffText(r1a, "family")), "Took R1 A off family. It stays paired.");
  assert.equal(plain(tookOffText(linked, "family")), "Unlinked R1 A from pat@example.nz and took it off family. It stays paired.");
});

test("only Owners and Admins see the button", () => {
  assert.equal(mayTakeOff("owner"), true);
  assert.equal(mayTakeOff("admin"), true);
  assert.equal(mayTakeOff("none"), false);
  assert.equal(mayTakeOff(undefined), false);
});

test("names are isolated, so a right-to-left mark can't turn the words round", () => {
  const rlo = "Shed‮ 2";
  assert.deepEqual(names(takeOffConfirm({ ...r1a, name: rlo }, rlo).text), [rlo, rlo]);
  assert.deepEqual(names(takeOffConfirm({ ...linked, name: rlo }, "family", "none").text), [rlo, "family", "family", "family"]);
});
