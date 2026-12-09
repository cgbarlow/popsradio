// Who is open (RFC 0012, #651), in words: docs/client-behaviour.md's "Open mode", worded as
// core/members.c words it for the R1, the puck and the radio. Words and names (talk-names.js),
// so the page draws each name in a <bdi> (#559). Going open itself (#653): the switch here, the
// open Turns in talk-radio.js.

import { who } from "./talk-log.js?v=726";

// Going open (#652): core/vad.c and core/open.c in JS, the logic only. #653 wires them in.
export { Vad, vadLevel, VAD_STARTED, VAD_ENDED } from "./talk-vad.js?v=726";
export { OpenMachine, OPEN_STATE, OPEN_EV, OPEN_ACT, actions, OPEN_YOUR_TURN_WORDS } from "./talk-open-state.js?v=726";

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

/**
 * The talk button's words (#653): HOLD TO TALK at PUSH. At OPEN a 3 s hold pauses and carries on
 * (RFC 0014, #726), so it says so; a tap lines up, and the button then reads IN LINE.
 */
export function talkWords(open) {
  if (!open?.on) return "HOLD TO TALK";
  return open.paused ? "HOLD 3 S TO CARRY ON" : "HOLD 3 S TO PAUSE";
}

/**
 * The page's PUSH / OPEN switch (#653): local to this page, never kept across visits, so each
 * visit starts at PUSH. `radio()`: the Radio now, or null off the Channel. `mic`: the page's
 * Microphone (talk-press.js), opened before going open. `say(words)`: the line beneath the word.
 */
export class OpenSwitch {
  constructor({ radio, mic = null, say = () => {} }) {
    Object.assign(this, { radio, mic, say });
  }

  /** A tap on the switch: OPEN, once the microphone is open, or back to PUSH. */
  async flip() {
    const r = this.radio();
    if (!r) return;
    if (r.view().open.on) return r.setOpen(false);
    if (!this.mic.source) {
      this.say("Asking for the microphone…");
      const source = await this.mic.start();
      if (!source) return this.say(this.mic.problem || "No microphone");
      if (this.radio() !== r) return; // left the Channel while it asked
      r.source = source;
    }
    r.setOpen(true);
  }

  /**
   * The page left the screen or came back (visibilitychange): leaving closes OPEN, as RFC 0012
   * decided for now, and nothing opens it again but the person.
   */
  hidden(isHidden) {
    const r = this.radio();
    if (isHidden && r?.view().open.on) r.setOpen(false);
  }
}
