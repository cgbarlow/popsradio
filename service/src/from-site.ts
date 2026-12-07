/**
 * Where a browser's change may come from: the site's own pages, as JSON. The routes that
 * Access's cookie reaches, /radio/sign-in and the Portal API, ask this before anything
 * else. A request with no Origin is a script or a phone app, which carries its own
 * credential rather than a cookie, so it passes the origin check; it must still say JSON.
 */

/** The site: talk.html and the Portal, on the host where Access's cookie is. */
export const SITE = "https://popsradio.chrisbarlow.nz";

/** The methods that change nothing, which need neither check. */
const READS = ["GET", "HEAD", "OPTIONS"];

/** The origins a change is taken from: the site's; and, local only (ADMIN_PLACEHOLDER on, never deployed), a page on this machine. */
export function goodOrigin(origin: string | null, env: Env): boolean {
  if (origin === null || origin === SITE) return true;
  const local = (env as Env & { ADMIN_PLACEHOLDER?: string }).ADMIN_PLACEHOLDER === "on";
  return local && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

/**
 * Why a change isn't taken from where it came, as its status and error; or null if it is,
 * or if it is a read. 403 for another site's page, by its Origin or, with none, its
 * Sec-Fetch-Site; 415 for a body that isn't said to be JSON, whether or not it has one.
 */
export function notFromSite(request: Request, env: Env): [403 | 415, string] | null {
  if (READS.includes(request.method)) return null;
  const origin = request.headers.get("Origin");
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  const otherSite = origin === null && fetchSite !== null && fetchSite !== "same-origin" && fetchSite !== "none";
  if (!goodOrigin(origin, env) || otherSite) return [403, "Bad origin"];
  if (!/^application\/json\s*(;|$)/i.test(request.headers.get("Content-Type") ?? "")) return [415, "The body is application/json"];
  return null;
}
