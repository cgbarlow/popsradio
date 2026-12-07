// Fails if a wrangler config's vars set a dev-only switch (#572): ADMIN_PLACEHOLDER,
// ACCESS_CERTS_URL or FAKE_TRANSCRIPT, at the top or in any `env`. They are for
// `wrangler dev` on this machine only (src/dev-only.ts). CI runs it, and so does
// `npm run deploy`, before it deploys:
//
//   node test/dev-only-vars.mjs [wrangler.jsonc]
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// The same names as src/dev-only.ts's DEV_ONLY; test/dev-only-vars.test.mjs keeps them in step.
export const DEV_ONLY = ["ADMIN_PLACEHOLDER", "ACCESS_CERTS_URL", "FAKE_TRANSCRIPT"];

/** JSONC as JSON: comments outside strings dropped, and commas before a closing bracket. */
export function jsonc(text) {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j;
    } else if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 1;
    } else out += c;
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1"));
}

/** Each dev-only switch the config's vars set, as "vars.NAME" or "env.<env>.vars.NAME". */
export function devOnlyVars(text) {
  const config = jsonc(text);
  const where = [["vars", config.vars], ...Object.entries(config.env ?? {}).map(([name, e]) => [`env.${name}.vars`, e?.vars])];
  return where.flatMap(([at, vars]) => DEV_ONLY.filter((n) => vars && Object.hasOwn(vars, n)).map((n) => `${at}.${n}`));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.argv[2] ?? fileURLToPath(new URL("../wrangler.jsonc", import.meta.url));
  const found = devOnlyVars(readFileSync(file, "utf8"));
  if (found.length) {
    console.error(`${file} sets dev-only switches, which are for wrangler dev on this machine only (#572): ${found.join(", ")}`);
    process.exit(1);
  }
  console.log(`${file}: no dev-only switches in its vars`);
}
