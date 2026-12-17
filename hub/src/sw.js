// Service worker « copie hors ligne » : servi par le hub à /sw.js, actif seulement en https (ou localhost).
// Réseau d'abord (les données restent fraîches), copie locale si le PC est injoignable.
module.exports = `
var V = "ma-copie-v1";
var SKIP = /^\\/(hub\\/(?!icon)|synchronisation|importer|reglages|sync|import|settings|notifications|sw\\.js|offline\\/)/;
self.addEventListener("install", function (e) { self.skipWaiting(); });
self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return k !== V; }).map(function (k) { return caches.delete(k); })); }).then(function () { return self.clients.claim(); }));
});
function offline() {
  return new Response("<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>Triviae non connect\\u00e9</title><body style='font:16px system-ui;padding:24px;max-width:36em;margin:auto'><h1>Triviae n\\u2019est pas connect\\u00e9</h1><p>Le PC est \\u00e9teint, Triviae est ferm\\u00e9 ou le t\\u00e9l\\u00e9phone n\\u2019est plus sur le Wi-Fi de la maison. Cette page n\\u2019est pas dans la copie du t\\u00e9l\\u00e9phone.</p><p><button onclick='location.reload()' style='font:inherit;padding:10px 18px'>R\\u00e9essayer</button> <a href='/'>Triviae</a></p><script>setInterval(function(){fetch('/hub/ping',{cache:'no-store'}).then(function(r){if(r.ok)location.reload()}).catch(function(){})},5000)</script>", { status: 503, headers: { "content-type": "text/html; charset=utf-8" } });
}
self.addEventListener("fetch", function (e) {
  var r = e.request;
  if (r.method !== "GET" || r.headers.has("range")) return;
  var u = new URL(r.url);
  if (u.origin !== location.origin || SKIP.test(u.pathname)) return;
  e.respondWith(
    caches.open(V).then(function (c) {
      var immutable = /\\/_next\\/static\\//.test(u.pathname);
      var hit = immutable ? c.match(r, { ignoreVary: true }) : Promise.resolve(null);
      return hit.then(function (h) {
        if (h) return h;
        return new Promise(function (resolve) {
          var settled = false;
          var t = setTimeout(function () {
            c.match(r, { ignoreVary: true }).then(function (m) { if (m && !settled) { settled = true; resolve(m); } });
          }, 6000);
          fetch(r).then(function (res) {
            clearTimeout(t);
            if (res && res.status === 200 && res.type === "basic") c.put(r, res.clone());
            if (!settled) { settled = true; resolve(res); }
          }).catch(function () {
            clearTimeout(t);
            c.match(r, { ignoreVary: true }).then(function (m) {
              if (settled) return;
              settled = true;
              if (m) return resolve(m);
              if (r.mode === "navigate") return c.match("/").then(function (home) { resolve(home && u.pathname.indexOf("/apps/") !== 0 ? home : offline()); });
              resolve(new Response("", { status: 504 }));
            });
          });
        });
      });
    })
  );
});

self.addEventListener("push", function (e) {
  var d = {};
  try { d = e.data ? e.data.json() : {}; } catch (x) { d = { body: e.data ? e.data.text() : "" }; }
  e.waitUntil(self.registration.showNotification(d.title || "Triviae", {
    body: d.body || "", tag: d.tag || "triviae", icon: "/hub/icon-192.png", badge: "/hub/icon-192.png", data: { url: d.url || "/" }
  }));
});
self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  var url = new URL((e.notification.data && e.notification.data.url) || "/", self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) if (list[i].url.indexOf(url) === 0 && "focus" in list[i]) return list[i].focus();
    return self.clients.openWindow(url);
  }));
});
`;
