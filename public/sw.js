// Mixel service worker.
// Caches ONLY public static assets (build files, icons, logo, offline page).
// Pages, server actions and any response containing employee or company data
// are never cached: they always go to the network.
// Also handles Web Push: shows the notification and, on tap, opens the
// notification-specific page (/n/<id>, validated by the server) — never an
// external URL and never an automatic approve/complete/delete.
const VERSION = "mixel-static-v2";
const PRECACHE = ["/offline.html", "/brand/mixel-logo.png", "/icons/icon-192.png", "/icons/icon-512.png"];
// Registered as /sw.js?dev=1 by `next dev`: no caching there (dev chunks change).
const DEV = new URL(self.location.href).searchParams.get("dev") === "1";

self.addEventListener("install", (event) => {
  event.waitUntil((DEV ? Promise.resolve() : caches.open(VERSION).then((c) => c.addAll(PRECACHE))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => DEV || k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

function isStaticAsset(url) {
  return (
    url.origin === self.location.origin &&
    (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/") || url.pathname.startsWith("/brand/"))
  );
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return; // server actions (POST) are never touched
  if (DEV) return;
  const url = new URL(req.url);

  if (req.mode === "navigate") {
    // Network only; show the offline page if there is no connection.
    event.respondWith(fetch(req).catch(() => caches.match("/offline.html")));
    return;
  }

  if (isStaticAsset(url)) {
    event.respondWith(
      caches.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok) {
              const copy = res.clone();
              caches.open(VERSION).then((c) => c.put(req, copy));
            }
            return res;
          }),
      ),
    );
  }
  // Everything else (RSC payloads, data) goes straight to the network.
});

// ------------------------------------------------------------------ Web Push

/** Only same-origin notification / app paths may be opened (no open redirect). */
function safeTarget(raw) {
  if (typeof raw !== "string" || !/^\/(n\/[A-Za-z0-9-]{1,64}|notifications|tasks(\/[A-Za-z0-9-]{1,64})?|requests|account)?$/.test(raw.split("?")[0])) return "/notifications";
  const u = new URL(raw, self.location.origin);
  return u.origin === self.location.origin ? u.pathname + u.search : "/notifications";
}

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = typeof data.title === "string" && data.title ? data.title.slice(0, 80) : "Mixel";
  const body = typeof data.body === "string" ? data.body.slice(0, 200) : "";
  const id = typeof data.id === "string" && /^[A-Za-z0-9-]{1,64}$/.test(data.id) ? data.id : null;
  const options = {
    body,
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    tag: id || undefined,
    data: { id, url: safeTarget(data.url) },
  };
  event.waitUntil(
    self.registration.showNotification(title, options).then(() => {
      // App icon badge where supported (Android Chrome / installed iOS web apps).
      if (self.navigator && "setAppBadge" in self.navigator) return self.navigator.setAppBadge().catch(() => {});
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = safeTarget(event.notification.data && event.notification.data.url);
  const absolute = new URL(target, self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      // Reuse an open Mixel window instead of opening a duplicate.
      for (const client of list) {
        if (new URL(client.url).origin === self.location.origin && "focus" in client) {
          return client.focus().then((c) => (c && "navigate" in c ? c.navigate(absolute) : self.clients.openWindow(absolute)));
        }
      }
      return self.clients.openWindow(absolute);
    }),
  );
});

// The browser rotated the subscription: the app re-registers it on next open
// (the server endpoint requires the signed-in session, which a worker lacks).
self.addEventListener("pushsubscriptionchange", () => {});
