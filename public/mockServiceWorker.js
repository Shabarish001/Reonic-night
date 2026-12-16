/**
 * Kill switch. Do not delete.
 *
 * Earlier demo builds registered a Mock Service Worker at this exact URL. Browsers re-fetch a registered
 * worker's script on navigation, so serving this file makes every old registration unregister itself and
 * reload its pages. It has no fetch handler, so it can never intercept a request. Remove it only after
 * all demo-era browsers (including shared devices used at the hackathon) have loaded the app once.
 */
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      await self.registration.unregister();
      const clients = await self.clients.matchAll({ type: "window" });
      clients.forEach((client) => client.navigate(client.url));
    })(),
  );
});
