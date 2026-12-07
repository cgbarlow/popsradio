// Ready for a strict CSP (#559, #558): talk.html, the Portal's pages and talk/'s files have
// no inline <script>, no style= attribute and no on…= handler, so the site's
// Content-Security-Policy can leave out 'unsafe-inline'.
//   node --test talk/talk-csp.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** Every file under `dir` whose name passes `keep`. */
function files(dir, keep) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p, keep) : keep(n) ? [p] : [];
  });
}

const PAGES = [join(ROOT, "talk.html"), ...files(join(ROOT, "portal"), (n) => n.endsWith(".html")), ...files(join(ROOT, "talk"), (n) => n.endsWith(".html"))];
const SCRIPTS = files(join(ROOT, "talk"), (n) => n.endsWith(".js")).concat(files(join(ROOT, "portal"), (n) => n.endsWith(".js")));

/** What a strict CSP would block in `text`, as short descriptions. */
function inlineBits(text) {
  const found = [];
  for (const m of text.matchAll(/<script\b([^>]*)>/gi)) if (!/\bsrc\s*=/i.test(m[1])) found.push(`inline <script${m[1]}>`);
  for (const m of text.matchAll(/<style\b/gi)) found.push("a <style> element");
  for (const m of text.matchAll(/\sstyle\s*=\s*["']/gi)) found.push("a style= attribute");
  for (const m of text.matchAll(/<[a-z][^>]*\son[a-z]+\s*=\s*["']/gi)) found.push("an on…= handler");
  for (const m of text.matchAll(/javascript:/gi)) found.push("a javascript: URL");
  return found;
}

test("inlineBits finds what a strict CSP blocks, and passes what it allows", () => {
  assert.deepEqual(inlineBits(`<script>go()</script><p style="x"><button onclick="y">`), ["inline <script>", "a style= attribute", "an on…= handler"]);
  assert.deepEqual(inlineBits(`<script type="module" src="a.js"></script><p class="x">`), []);
});

test("talk.html, the Portal's pages and talk/'s pages have nothing inline for a strict CSP to block", () => {
  assert.ok(PAGES.length >= 4, `found ${PAGES.length} pages`);
  for (const p of PAGES) assert.deepEqual(inlineBits(readFileSync(p, "utf8")), [], relative(ROOT, p));
});

test("talk/'s and the Portal's scripts write no style= or inline handler into the page", () => {
  for (const p of SCRIPTS) {
    const text = readFileSync(p, "utf8");
    assert.doesNotMatch(text, /setAttribute\(\s*["'](style|on[a-z]+)["']/, relative(ROOT, p));
    assert.doesNotMatch(text, /["'`][^"'`]*\sstyle\s*=\s*\\?["']/, relative(ROOT, p));
  }
});
