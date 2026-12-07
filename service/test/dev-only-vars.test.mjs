// test/dev-only-vars.mjs (#572): a wrangler config whose vars set a dev-only switch fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { devOnlyVars, DEV_ONLY, jsonc } from "./dev-only-vars.mjs";

const WRANGLER = new URL("../wrangler.jsonc", import.meta.url);
const SCRIPT = new URL("./dev-only-vars.mjs", import.meta.url).pathname;

test("the names are the Worker's", async () => {
  const worker = await import("../src/dev-only.ts");
  assert.deepEqual([...worker.DEV_ONLY], DEV_ONLY);
});

test("wrangler.jsonc as it is sets none", () => {
  assert.deepEqual(devOnlyVars(readFileSync(WRANGLER, "utf8")), []);
});

test("JSONC: comments and trailing commas go, and strings keep their slashes", () => {
  assert.deepEqual(jsonc('{\n // a\n "a": "http://x/*y*/", /* b */ "b": [1,],\n}'), { a: "http://x/*y*/", b: [1] });
});

test("each switch, at the top or in an env, is found; one in a comment is not", () => {
  const real = readFileSync(WRANGLER, "utf8");
  for (const name of DEV_ONLY) {
    const top = real.replace('"vars": {', `"vars": {\n    "${name}": "on",`);
    assert.deepEqual(devOnlyVars(top), [`vars.${name}`]);
    const env = real.replace(/\}\s*$/, `, "env": { "staging": { "vars": { "${name}": "" } } }\n}`);
    assert.deepEqual(devOnlyVars(env), [`env.staging.vars.${name}`]);
    assert.deepEqual(devOnlyVars(real.replace('"vars": {', `"vars": {\n    // "${name}": "on",`)), []);
  }
});

test("the script fails on a test copy that sets one, and passes on wrangler.jsonc", () => {
  const dir = mkdtempSync(join(tmpdir(), "dev-only-vars-"));
  const copy = join(dir, "wrangler.jsonc");
  writeFileSync(copy, readFileSync(WRANGLER, "utf8").replace('"vars": {', '"vars": {\n    "ADMIN_PLACEHOLDER": "on",'));
  const bad = spawnSync(process.execPath, [SCRIPT, copy], { encoding: "utf8" });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /vars\.ADMIN_PLACEHOLDER/);
  const good = spawnSync(process.execPath, [SCRIPT], { encoding: "utf8" });
  assert.equal(good.status, 0, good.stderr);
});
