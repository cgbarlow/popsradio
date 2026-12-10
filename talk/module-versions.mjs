// One ?v= for every module a page loads (#625), so a deploy can't mix old and new modules.
//
// A page loads its entry script with ?v=, and every module that script reaches imports the
// next with the same ?v= in the specifier: `import { x } from "./talk-wire.js?v=604"`. A
// browser holding an old module (GitHub Pages caches each file 10 min) asks for a new URL
// after a deploy, so it gets the whole new set, never a mix. An import map would do the same,
// but it is an inline <script>, which the pages' strict CSP blocks; a service worker can't
// use one at all.
//
// moduleGraph() finds what a page reaches; talk/module-versions.test.mjs checks each URL
// carries the page's ?v=. To bump a page and everything it reaches to a new version:
//   node talk/module-versions.mjs talk.html 626
//   node talk/module-versions.mjs portal/index.html 626-x     (the Portal's two pages share one)
import { readFileSync, writeFileSync } from "node:fs";
import { join, dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The pages whose modules load as one version, and the scripts their page loads. */
export const PAGES = ["talk.html", "portal/index.html", "portal/beta/index.html", "beta.html", "android.html"];

/** Module URLs written in a script: imports, re-exports, import(), and new URL(…, import.meta.url). */
export function specifiers(text) {
  const out = [];
  for (const m of text.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s*["']([^"']+)["']/gm)) out.push(m[1]);
  for (const m of text.matchAll(/^\s*import\s*["']([^"']+)["']/gm)) out.push(m[1]);
  for (const m of text.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) out.push(m[1]);
  for (const m of text.matchAll(/new URL\(\s*["'`]([^"'`]+)["'`]\s*,\s*import\.meta\.url\s*\)/g)) out.push(m[1]);
  return out;
}

/** The module scripts a page loads: <script type="module" src=…>. */
export function entries(html) {
  return [...html.matchAll(/<script\b[^>]*\btype\s*=\s*["']module["'][^>]*>/gi)]
    .map((m) => m[0].match(/\bsrc\s*=\s*["']([^"']+)["']/i)?.[1])
    .filter(Boolean);
}

/** A URL on this site: not https:, data: or //host. */
const local = (spec) => !/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(spec);
const split = (spec) => {
  const [path, query = ""] = spec.split("?");
  return { path, v: new URLSearchParams(query).get("v") };
};

/**
 * Every local URL a page's modules load, from the page and each script it reaches:
 * { from, spec, file, v } where `from` and `file` are paths from the repo root and `v` is
 * the URL's ?v= (null without one).
 */
export function moduleGraph(page, read = (f) => readFileSync(join(ROOT, f), "utf8")) {
  const found = [];
  const seen = new Set();
  const visit = (from, specs) => {
    for (const spec of specs.filter(local)) {
      const { path, v } = split(spec);
      const abs = path.startsWith("/") ? join(ROOT, path) : resolve(join(ROOT, dirname(from)), path);
      const file = relative(ROOT, abs);
      found.push({ from, spec, file, v });
      if (seen.has(file) || !/\.m?js$/.test(file)) continue;
      seen.add(file);
      visit(file, specifiers(read(file)));
    }
  };
  visit(page, entries(read(page)));
  return found;
}

/** The ?v= of a page's entry script. */
export const pageVersion = (page, read) => moduleGraph(page, read)[0]?.v ?? null;

/** Rewrites `old` to `next` in every ?v= of a page and the scripts it reaches. */
export function bump(page, next) {
  const old = pageVersion(page);
  const files = new Set([page, ...moduleGraph(page).map((u) => u.file).filter((f) => /\.m?js$/.test(f))]);
  for (const f of files) {
    const text = readFileSync(join(ROOT, f), "utf8");
    const after = text.split(`?v=${old}"`).join(`?v=${next}"`);
    if (after !== text) writeFileSync(join(ROOT, f), after);
  }
  return { old, files: [...files] };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [page, next] = process.argv.slice(2);
  if (!PAGES.includes(page) || !next) {
    console.error(`usage: node talk/module-versions.mjs <${PAGES.join("|")}> <new version>`);
    process.exit(2);
  }
  // The Portal's pages share their modules, so they move together.
  const pages = page.startsWith("portal/") ? PAGES.filter((p) => p.startsWith("portal/")) : [page];
  for (const p of pages) console.log(`${p}: ?v=${bump(p, next).old} -> ?v=${next}`);
}
