// Who is open (RFC 0012, #651), in words: docs/client-behaviour.md's "Open mode", worded as
// core/members.c words it for the R1, the puck and the radio. Words and names (talk-names.js),
// so the page draws each name in a <bdi> (#559). Only showing: talk.html going open is #653.

import { who } from "./talk-log.js?v=652";

// Going open (#652): core/vad.c and core/open.c in JS, the logic only. #653 wires them in.
export { Vad, vadLevel, VAD_STARTED, VAD_ENDED } from "./talk-vad.js?v=652";
export { OpenMachine, OPEN_STATE, OPEN_EV, OPEN_ACT, actions } from "./talk-open-state.js?v=652";

/** How long "Pop opened the Channel" / "Pop closed the Channel" shows. */
export const OPEN_NOTICE_MS = 5000;

/** A Member wherever the page lists who is on: "Pop · OPEN" while open, "Me (you)" for us. */
export function memberLabel(m) {
  const parts = who({ name: m.name, you: m.you });
  return m.open ? [...parts, " · OPEN"] : parts;
}

/**
 * READY's line while another Member is open: "Pop is open", "Pop and Bob are open", "Pop and
 * 2 more are open". We are left out: our own open shows on our own band. null when none is.
 */
export function readyLine(members) {
  const open = members.filter((m) => m.open && !m.you);
  if (open.length === 0) return null;
  if (open.length === 1) return [{ name: open[0].name }, " is open"];
  if (open.length === 2) return [{ name: open[0].name }, " and ", { name: open[1].name }, " are open"];
  return [{ name: open[0].name }, ` and ${open.length - 1} more are open`];
}

/** The short line, for OPEN_NOTICE_MS, when another Member opens or closes the Channel. */
export function openNotice({ name, on }) {
  return [{ name }, on ? " opened the Channel" : " closed the Channel"];
}
