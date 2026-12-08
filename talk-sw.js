// talk.html's service worker (#482, RFC 0009): shows a notification for each Web Push the
// Channel service sends, opens talk.html on that Channel when it is tapped, and registers a
// new subscription when the browser changes it. The handling is in talk/talk-notify.js.
//
// It sits at the site's root, beside talk.html, because a worker controls only pages under
// its own folder, and GitHub Pages can't send the Service-Worker-Allowed header that would let
// one in talk/ reach up. talk.js registers it with the scope "talk", which covers talk.html
// (and talk/) and nothing else on the site. It is a module worker, so it shares talk/'s modules.
//
// It reads what it needs from this browser's IndexedDB, as the page does: the Radio's key
// (a non-extractable CryptoKey: it signs, and nothing can read it out) and the page's notify
// state (the service's base and the Channel list). No token is kept for it, or needed.

import { RadioService } from "./talk/talk-pairing.js?v=691";
import { idbStore } from "./talk/talk-key.js?v=691";
import { DEFAULT_BASE } from "./talk/talk-wire.js?v=691";
import { onPush, onClick, onSubscriptionChange } from "./talk/talk-notify.js?v=691";

const notify = idbStore(indexedDB, "notify");

/** The Radio as the page is: its key, and the service it uses. */
async function radio() {
  const s = (await notify.get().catch(() => null)) ?? {};
  return new RadioService({ base: s.base || DEFAULT_BASE, store: idbStore(indexedDB) });
}

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  e.waitUntil((async () => {
    const service = await radio();
    let data = null;
    try {
      data = e.data?.text() ?? null;
    } catch {}
    await onPush(data, {
      state: notify.get,
      keep: notify.set,
      channels: () => service.channels(),
      lookup: (ref, turn) => service.lookupTurn(ref, turn),
      show: (title, options) => self.registration.showNotification(title, options),
      scope: self.registration.scope.replace(/[^/]*$/, ""),
      defaultBase: DEFAULT_BASE,
    });
  })());
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    await onClick(e.notification.data, { windows, open: (url) => self.clients.openWindow(url) });
  })());
});

self.addEventListener("pushsubscriptionchange", (e) => {
  e.waitUntil((async () => onSubscriptionChange(e.newSubscription ?? null, { state: notify, service: await radio(), push: self.registration.pushManager }))());
});
