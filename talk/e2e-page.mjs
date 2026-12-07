// The end-to-end scripts' way of asking the page (#551): evaluate() runs an expression in
// talk.html over the DevTools protocol, and until() waits for one to be truthy.
//
// After Page.navigate or Page.reload, the page may still be loading: its elements aren't
// there yet, so `document.getElementById("pairing").hidden` throws. until() waits for the
// page's load (document.readyState "complete") before it tests, and takes an expression that
// throws as "not yet", until its timeout; then it says what it last saw go wrong, where the
// page was, and the page's console.
//
// E2E_CPU_THROTTLE (a CPU slow-down, as 4 for four times slower) and E2E_LATENCY_MS (added to
// every request the page makes) slow the page down, to check the waits on a slow machine.
import { sleep } from "../service/test/radio.mjs";

/**
 * @param {(method: string, params?: object) => Promise<any>} cdp sends a command to the page's target, resolving with its reply
 * @param {string[]} consoleLines the page's console so far, shown when a wait times out
 */
export function pageTools(cdp, consoleLines = []) {
  /** The expression's value; throws if it throws, or if there is no page to run it in. */
  const evaluate = async (expr) => {
    const r = await cdp("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.error) throw new Error(`${expr}: ${r.error.message}`);
    if (r.result?.exceptionDetails) throw new Error(`${expr}: ${JSON.stringify(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text)}`);
    return r.result?.result?.value;
  };

  /** The expression's first truthy value, once the page has loaded; throws after `ms`. */
  async function until(expr, ms = 15000) {
    let last = null;
    for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) {
      try {
        const ready = await evaluate("document.readyState");
        if (ready !== "complete") { last = `the page was still loading (${ready})`; continue; }
        const v = await evaluate(expr);
        if (v) return v;
        last = `it was ${JSON.stringify(v)}`;
      } catch (e) {
        last = e.message.split("\n")[0];
      }
    }
    const where = await evaluate(`location.href + "\\n" + (document.body?.innerText ?? "").slice(0, 600)`).catch((e) => `? (${e.message})`);
    throw new Error(`timed out after ${ms / 1000} s waiting for ${expr}\nlast: ${last}\nat ${where}\n${consoleLines.join("\n")}`);
  }

  /** Slows the page down as E2E_CPU_THROTTLE and E2E_LATENCY_MS ask; says so if it does. */
  async function slowDown(log = console.log) {
    const rate = Number(process.env.E2E_CPU_THROTTLE ?? 1);
    const latency = Number(process.env.E2E_LATENCY_MS ?? 0);
    if (rate > 1) await cdp("Emulation.setCPUThrottlingRate", { rate });
    if (latency > 0) {
      await cdp("Network.enable");
      await cdp("Network.emulateNetworkConditions", { offline: false, latency, downloadThroughput: -1, uploadThroughput: -1 });
    }
    if (rate > 1 || latency > 0) log(`slowed down: CPU ${rate}x slower, ${latency} ms more on each request`);
  }

  return { evaluate, until, slowDown };
}
