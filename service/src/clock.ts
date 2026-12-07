// The time, for what lasts a while (#338: an Invite's 7 days; #332: a declined or
// withdrawn Application's 90 days; #345: a deleted Account's 30 days). Tests give the Worker a
// stand-in clock as CLOCK (test/accounts-world.mjs), so an Invite can expire without
// waiting a week while Access tokens keep the real time.

/** How long an Invite lasts (spec #327, "Invites"): 7 days. */
export const INVITE_DAYS = 7;
export const INVITE_MS = INVITE_DAYS * 24 * 60 * 60 * 1000;

/** The time now, in ms since the epoch: CLOCK's in a test, otherwise the real one. */
export function now(env: Env): number {
  return (env as Env & { CLOCK?: () => number }).CLOCK?.() ?? Date.now();
}

/** How long a declined or withdrawn Application is kept (spec #327, "Beta Applications"): 90 days. */
export const ERASE_DAYS = 90;
export const ERASE_MS = ERASE_DAYS * 24 * 60 * 60 * 1000;

/** How long a deleted Account stays closed, and an Owner can cancel, before it is erased (#345, spec #327 "Deleting an Account"): 30 days. */
export const DELETE_DAYS = 30;
export const DELETE_MS = DELETE_DAYS * 24 * 60 * 60 * 1000;

/**
 * How long an email is kept once nothing needs it, so the Portal and the Steward area can
 * still show what just happened: 30 days. Then an Invite that was used, revoked or expired
 * is forgotten, an `access synced` entry loses its emails, and an Account's record of
 * changes forgets the email of anyone no longer in the Account.
 */
export const FORGET_DAYS = 30;
export const FORGET_MS = FORGET_DAYS * 24 * 60 * 60 * 1000;
