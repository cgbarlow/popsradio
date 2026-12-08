// The talk button's first press and the setup's Join (#521, #522, #527), apart from the page
// so they can be tested.
//
// A Channel link joins at once, before the microphone is open: the browser asks for it on the
// person's own tap, the first press of HOLD TO TALK (#521). The microphone opens once, however
// many taps ask for it meanwhile, so no stream is left open behind another.

/** The microphone, opened once: `open()` resolves to a source for the Radio (talk-mic.js, talk-codec.js). */
export class Microphone {
  constructor(open) {
    this.open = open;
    this.source = null;
    this.problem = ""; // why there's none, after a refusal or a failure
    this.opening = null;
  }

  /** Opens it, or waits for the opening already under way: the source, or null with `problem` set. */
  start() {
    if (this.source) return Promise.resolve(this.source);
    this.opening ??= (async () => {
      try {
        this.source = await this.open();
        this.problem = "";
      } catch (e) {
        this.source = null;
        this.problem = `No microphone (${e.name && e.name !== "Error" ? e.name : e.message}), so you can only listen`;
        console.warn("talk:", this.problem);
      } finally {
        this.opening = null;
      }
      return this.source;
    })();
    return this.opening;
  }
}

/**
 * HOLD TO TALK. With the microphone not open yet, a press asks for it (and a second press
 * meanwhile does nothing), gives it to the Radio, and sends the Turn if still held.
 * `radio()`: the Radio now, or null off the Channel. `isDown()`: the button is still held.
 * `say(words)`: the line beneath the state word.
 */
export class TalkButton {
  constructor({ mic, radio, isDown, say }) {
    Object.assign(this, { mic, radio, isDown, say });
    this.asking = false;
  }

  async down() {
    if (!this.mic.source) {
      if (this.asking) return;
      this.asking = true;
      this.say("Asking for the microphone…");
      const source = await this.mic.start();
      this.asking = false;
      const radio = this.radio();
      if (!radio) return; // left the Channel while it asked
      if (!source) return this.say(this.mic.problem || "No microphone");
      radio.source = source;
      if (!this.isDown()) return; // let go while it asked
    }
    this.radio()?.press();
  }
}

/**
 * Where the setup's Join goes: "sign-in" only for a browser that isn't a Radio, on the Portal's
 * link (#522), whose one button signs in and joins; "join" otherwise. A paired Radio joins the
 * Channel it picked, whatever link it came by (#527).
 */
export function joinGoes({ paired, byName = false, fromPortal, channel }) {
  return !paired && !byName && fromPortal && channel ? "sign-in" : "join";
}

/** The page's query without the Portal's mark (?from=portal), the rest as it was: used once, it's dropped (#527). */
export function withoutPortalMark(search) {
  const kept = search.replace(/^\?/, "").split("&").filter((p) => p && p !== "from=portal");
  return kept.length ? `?${kept.join("&")}` : "";
}

/**
 * Whether the space bar talks (#614): on the radio screen, not typing in a field, and settings
 * closed. In settings it does what it does on that control, and never starts a Turn (#510).
 */
export function spaceTalks({ onRadio, typing, settingsOpen }) {
  return onRadio && !typing && !settingsOpen;
}

/** A Turn coming in (#510, #614): the state moving to LISTENING, which closes settings. */
export function turnCameIn(before, now) {
  return now === "LISTENING" && before !== "LISTENING";
}
