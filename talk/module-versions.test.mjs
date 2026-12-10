// Every module a page loads carries the page's ?v= (#625), so a deploy can't mix old and new.
//   node --test talk/module-versions.test.mjs
// To move a page and its modules to a new version: node talk/module-versions.mjs talk.html <v>
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, PAGES, moduleGraph, pageVersion, specifiers, entries } from "./module-versions.mjs";

const read = (f) => readFileSync(join(ROOT, f), "utf8");

/** What's wrong with a page's module URLs: each one without the page's ?v=. */
function strays(page, r = read) {
  const v = pageVersion(page, r);
  return moduleGraph(page, r).filter((u) => u.v !== v).map((u) => `${u.from} loads ${u.spec} (wants ?v=${v})`);
}

test("specifiers finds imports, re-exports, import() and new URL(…, import.meta.url)", () => {
  const text = [
    `import { a } from "./a.js?v=1";`,
    `import {\n  b,\n} from "./b.js";`,
    `export { c } from "../c.js?v=1";`,
    `import "./d.js";`,
    `const e = await import("./e.js");`,
    `ctx.audioWorklet.addModule(new URL("./f.js?v=1", import.meta.url));`,
    `// a comment that says where things come from "./g.js"`,
  ].join("\n");
  assert.deepEqual(specifiers(text).sort(), ["../c.js?v=1", "./a.js?v=1", "./b.js", "./d.js", "./e.js", "./f.js?v=1"]);
  assert.deepEqual(entries(`<script type="module" src="talk/talk.js?v=9"></script><script src="x.js"></script>`), ["talk/talk.js?v=9"]);
});

for (const page of PAGES) {
  test(`${page}: every module it reaches loads with its ?v=`, () => {
    assert.ok(pageVersion(page), `${page} loads its entry script with a ?v=`);
    assert.deepEqual(strays(page), []);
  });
}

test("talk.html reaches every script in talk/, its worklets and its service worker", () => {
  const reached = new Set(moduleGraph("talk.html").map((u) => u.file));
  const scripts = readdirSync(join(ROOT, "talk")).filter((n) => n.endsWith(".js")).map((n) => `talk/${n}`);
  assert.deepEqual(scripts.filter((f) => !reached.has(f)), [], "a script in talk/ that talk.html doesn't reach: is it loaded some other way?");
  for (const f of ["talk-sw.js", "talk/talk-mic-worklet.js", "talk/talk-player-worklet.js"]) assert.ok(reached.has(f), f);
});

test("the check fails when a module drops its ?v=, or carries another", () => {
  const dropped = (f) => (f === "talk/talk-radio.js" ? read(f).replace(/"\.\/talk-wire\.js\?v=[^"]+"/, `"./talk-wire.js"`) : read(f));
  assert.match(strays("talk.html", dropped).join("\n"), /talk\/talk-radio\.js loads \.\/talk-wire\.js \(/);
  const other = (f) => (f === "talk-sw.js" ? read(f).replace(/talk-notify\.js\?v=[^"]+"/, `talk-notify.js?v=old"`) : read(f));
  assert.match(strays("talk.html", other).join("\n"), /talk-sw\.js loads \.\/talk\/talk-notify\.js\?v=old/);
});

test("the Portal's two pages share their modules, so they share a ?v=", () => {
  assert.equal(pageVersion("portal/index.html"), pageVersion("portal/beta/index.html"));
});
