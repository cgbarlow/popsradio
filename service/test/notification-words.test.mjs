// The Notifications words (#477, RFC 0009): the doc is the source, so a word changed in
// docs/client-behaviour.md and not in a client fails here, as RadioState's tests read the
// states table. Every client's tests read this table; this is the one the fold's own CI runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const doc = readFileSync(new URL("../../docs/client-behaviour.md", import.meta.url), "utf8");

/** Everything after `marker`, or the empty string. */
const after = (text, marker) => text.slice(text.indexOf(marker) + marker.length);

/** The Notifications section of the doc, up to the next second-level heading. */
const section = after(doc, "## Notifications").split("\n## ")[0];

/** The section's one table: its rows of cells, without the header or its rule. */
function rows() {
  return section
    .split("\n")
    .filter((line) => line.startsWith("|") && !line.startsWith("|---"))
    .slice(1)
    .map((line) => line.split("|").slice(1, -1).map((cell) => cell.trim()));
}

test("the Notifications table has the seven rows, with the words the clients show", () => {
  assert.deepEqual(rows(), [
    ["`talking`", "The Channel name", "\"Pat is talking\""],
    ["`ended`, with `text`", "The Channel name", "\"Pat: Dinner's ready\""],
    ["`ended`, no `text`", "The Channel name", "\"Pat spoke\""],
    ["`null`, or the lookup failed, on a `turn` push", "The Channel name", "\"Someone is talking\""],
    ["`null`, or the lookup failed, on a `transcript` push", "The Channel name", "\"Someone spoke\""],
    ["`ended`, no `text`, with `note`", "The Channel name", "\"Pat wrote\""],
    ["`null`, or the lookup failed, on a `transcript` push with `note`", "The Channel name", "\"Someone wrote\""],
  ]);
});

test("a Note's rows (#601, RFC 0011): its words show as a Transcript's, and its own rows win", () => {
  assert.match(section, /its `ended`, with `text`, row is "Pat: Dinner's ready" as for a Transcript/);
  assert.match(section, /Where a Note's row and a Turn's both fit, the Note's wins/);
});

test("the title is the Channel name, never the Talker's", () => {
  for (const [, title] of rows()) assert.equal(title, "The Channel name");
});

test("a Radio that stays on one Channel shows one line, the title and the body together", () => {
  assert.match(section, /"family · Pat is talking"/);
  assert.match(section, /"family · Pat: Dinner's ready"/);
  assert.match(section, /The `transcript` line replaces the `turn` line/);
});

test("the notice tone is the one new sound, and only when it alerts", () => {
  assert.match(section, /the notice tone, a short soft two-note chime/);
  assert.match(section, /isn't quiet and the Radio's own Channel is READY/);
});
