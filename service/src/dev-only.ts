// The dev-only switches (#572): vars that are for `wrangler dev` on this machine only.
// ADMIN_PLACEHOLDER opens /admin/* to the test token, ACCESS_CERTS_URL (with it on) names
// the keys Access tokens are checked with, and FAKE_TRANSCRIPT is every Turn's words.
// wrangler.jsonc never sets them, and test/dev-only-vars.mjs fails CI and `npm run deploy`
// if it does. Should one reach the deployed service anyway, as a mistaken var or
// `wrangler secret put`, the Worker answers nothing but 500 there.
//
// `wrangler dev` hands the Worker its requests as for wrangler.jsonc's `dev.host`, which is
// localhost, whatever host the request came to (127.0.0.1, or 10.0.2.2 from an emulator).

/** The dev-only switches' names. */
export const DEV_ONLY = ["ADMIN_PLACEHOLDER", "ACCESS_CERTS_URL", "FAKE_TRANSCRIPT"] as const;

/** The hosts a request may come to while a switch is set. */
const LOCAL = new Set(["localhost", "127.0.0.1"]);

/** The answer to every request while a switch is set off localhost: fixed, so it says nothing more. */
export const REFUSED = "The service is misconfigured\n";

let logged = false;

/**
 * The refusal (500) for a request when a dev-only switch is set and the request's host
 * isn't localhost or 127.0.0.1; undefined to serve it. Logged once per isolate, by name only.
 */
export function devOnlyRefusal(url: URL, env: Env): Response | undefined {
  const vars = env as unknown as Record<string, unknown>;
  const set = DEV_ONLY.filter((name) => vars[name] !== undefined && vars[name] !== "");
  if (set.length === 0 || LOCAL.has(url.hostname)) return undefined;
  if (!logged) {
    logged = true;
    console.error(`dev-only ${set.join(", ")} set off localhost: refusing every request (#572)`);
  }
  return new Response(REFUSED, { status: 500 });
}
