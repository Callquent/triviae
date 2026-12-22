const fs = require("fs");
const zlib = require("zlib");
const http = require("http");
const path = require("path");
const QRCode = require("qrcode");
const apps = require("./apps");
const pages = require("./pages");
const state = require("./state");
const win = require("./platform");
const sync = require("./sync");
const datadir = require("./datadir");
const importer = require("./importer");
const lsstore = require("./lsstore");
const tls = require("./tls");
const links = require("./links");
const linkstore = require("./linkstore");
const auth = require("./auth");
const cache = require("./cache");
const push = require("./push");
const linkbar = require("./linkbar");
const SW = require("./sw");
const { ASSETS, APPS_DIR, LOGS } = require("./config");
const { lanAddresses } = require("./netinfo");

const isLoopback = (req) => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress || "");

/**
 * Une page web quelconque ouverte dans le navigateur du PC ne doit pas pouvoir commander le hub :
 * l'en-tête Origin (s'il existe) doit être celui du hub, et l'adresse utilisée doit être une adresse IP ou « localhost »
 * (ce qui écarte aussi les attaques par « DNS rebinding »).
 */
function sameOrigin(req) {
  const host = String(req.headers.host || "");
  const name = host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  if (!(name === "localhost" || /^\d{1,3}(\.\d{1,3}){3}$/.test(name) || name.includes(":"))) return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
const send = (res, code, type, body, headers = {}) => {
  res.writeHead(code, { "content-type": type, "cache-control": "no-store", ...headers });
  res.end(body);
};
const html = (res, body, code = 200) => send(res, code, "text/html; charset=utf-8", body);
const json = (res, obj, code = 200) => send(res, code, "application/json", JSON.stringify(obj));

function appFor(url) {
  const m = /^\/apps\/([a-z0-9-]+)(?=[/?#]|$)/.exec(url);
  return m ? apps.get(m[1]) : undefined;
}

/** Lit tout le corps d'une requête (avec une limite). */
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("trop gros"));
        req.destroy();
      } else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/**
 * Routes de synchronisation d'une application (ex. /apps/plantes/api/sync/...) : réservées à un PC jumelé.
 * La requête doit être signée avec le secret du jumelage ; le hub ajoute alors le jeton interne de l'application.
 */
async function syncProxy(req, res, rec) {
  if (rec.status !== "running") return html(res, pages.waiting(rec), 503);
  let body;
  try {
    body = await readBody(req, sync.MAX_BODY);
  } catch {
    return send(res, 413, "text/plain", "Trop volumineux");
  }
  const check = sync.verify(req, body);
  if (check.error) return send(res, 401, "text/plain", check.error);
  const upstream = http.request(
    {
      host: "127.0.0.1",
      port: rec.port,
      method: req.method,
      path: req.url,
      headers: { "content-type": req.headers["content-type"] || "application/json", "content-length": body.length, "x-sync-token": rec.syncToken },
    },
    (up) => {
      res.writeHead(up.statusCode || 502, { "content-type": up.headers["content-type"] || "application/octet-stream", "cache-control": "no-store" });
      up.pipe(res);
    },
  );
  upstream.on("error", () => (res.headersSent ? res.destroy() : send(res, 502, "text/plain", "Application injoignable")));
  upstream.end(body);
}

/** « Données sur le PC » actif pour cette application ? (réglage de la page Réglages, sinon app.json / détection) */
function storageOn(rec) {
  const o = (state.read().storage || {})[rec.def.id];
  return typeof o === "boolean" ? o : !!rec.def.storage;
}

// Beaucoup d'applications appellent fetch("/api/...") sans tenir compte de leur sous-dossier /apps/<id> : le navigateur
// interrogerait alors la racine du hub (404). Ce petit script ajoute le préfixe aux requêtes vers le même site.
function pathShim(basePath) {
  const B = JSON.stringify(basePath);
  return `(function(){var B=${B},O=location.origin;function fix(u){if(typeof u!=="string")return u;if(u.indexOf(O+"/")===0)u=u.slice(O.length);if(u.charAt(0)==="/"&&u.charAt(1)!=="/"&&u.indexOf("/hub/")!==0&&u!==B&&u.indexOf(B+"/")!==0&&u.indexOf(B+"?")!==0&&u.indexOf(B+"#")!==0)return B+u;return u}
var f=window.fetch;if(f)window.fetch=function(i,o){try{if(typeof i==="string")i=fix(i);else if(typeof Request!=="undefined"&&i instanceof Request){var l=new URL(i.url);if(l.origin===O){var a=l.pathname+l.search,b=fix(a);if(a!==b)i=new Request(O+b,i)}}}catch(e){}return f.call(this,i,o)};
var x=window.XMLHttpRequest&&XMLHttpRequest.prototype.open;if(x)XMLHttpRequest.prototype.open=function(m,u){try{arguments[1]=fix(typeof u==="string"?u:String(u))}catch(e){}return x.apply(this,arguments)}})();`;
}

// Réglage des boutons « Triviae » / « Mode TV » (Réglages > Boutons dans les applications) : position et orientation.
const TB_POS = ["tl", "tc", "tr", "bl", "bc", "br"];
function toolbarCfg() {
  const t = state.read().toolbar || {};
  return { pos: TB_POS.includes(t.pos) ? t.pos : "bl", dir: t.dir === "v" ? "v" : "h", tv: t.tv !== false };
}

// Petit groupe d'outils discret, dans toutes les applications (en bas à gauche par défaut, réglable) :
//  - « Triviae » : retour à la liste des applications ;
//  - « Mode TV » : plein écran + écran en paysage (diffusion du téléphone vers une télévision) ; en mode TV, toucher une
//    image l'affiche en grand, entière, sur tout l'écran.
// Il est dans un « shadow DOM » : aucun conflit de style avec l'application.
function backTab() {
  return "window.__maCfg=" + JSON.stringify(toolbarCfg()) + ";" + `(function(){if(window.top!==window||window.__maBack)return;window.__maBack=1;var C=window.__maCfg||{pos:"bl",dir:"h",tv:true},zb,zi=0,host,root,g,tv,box,img,on=false,de=document.documentElement,canFs=C.tv&&!!(de.requestFullscreen||de.webkitRequestFullscreen);
function fs(){return document.fullscreenElement||document.webkitFullscreenElement}
var V=C.pos.charAt(0),Hh=C.pos.charAt(1);
var CSS='.g{position:fixed;display:flex;gap:8px;touch-action:manipulation;-webkit-user-select:none;user-select:none;'+(V==="t"?'top:calc(12px + env(safe-area-inset-top,0px));':'bottom:calc(12px + env(safe-area-inset-bottom,0px));')
+(Hh==="l"?'left:calc(12px + env(safe-area-inset-left,0px));':Hh==="r"?'right:calc(12px + env(safe-area-inset-right,0px));':'left:50%;transform:translateX(-50%);')
+(C.dir==="v"?'flex-direction:column;align-items:'+(Hh==="l"?'flex-start':Hh==="r"?'flex-end':'center')+';':'flex-direction:row;')+'}'
+'.i{display:flex;align-items:center;gap:9px;height:44px;max-width:44px;padding:0 13px;box-sizing:border-box;background:#1f5fa8;color:#fff;text-decoration:none;border:0;margin:0;border-radius:22px;font:600 14px/1 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;white-space:nowrap;overflow:hidden;cursor:pointer;-webkit-tap-highlight-color:transparent;box-shadow:0 2px 12px rgba(0,0,0,.35),inset 0 0 0 1px rgba(255,255,255,.45);opacity:.6;transition:max-width .2s ease,opacity .2s ease,background .2s}'
+(Hh==="r"?'.i{flex-direction:row-reverse}':'')
+'.i:hover,.i:focus-visible,.g.hint .i{max-width:220px;opacity:1}.i:focus-visible{outline:2px solid #fff;outline-offset:-4px}.t.tvon{background:#b4560e;opacity:.85}'
+'svg{width:18px;height:18px;flex:none;fill:#fff}.i span{opacity:0;transition:opacity .15s}.i:hover span,.i:focus-visible span,.g.hint span{opacity:1}'
+'.z{max-width:none;opacity:.85;background:#b4560e}.z[hidden]{display:none}.z b{font:700 13px/1 system-ui,sans-serif;white-space:nowrap}'
+'.v{position:fixed;inset:0;background:#000;display:none;align-items:center;justify-content:center;z-index:1}.v.s{display:flex}.v img{width:100vw;height:100vh;object-fit:contain}@media (prefers-reduced-motion:reduce){.i,span{transition:none}}@media print{.g{display:none}}';
var TVI='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-6l1.5 2H8.5L10 18H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zm0 2v9h16V7z"/></svg>';
var TVX='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.3 3.9 12 10.6l6.7-6.7 1.4 1.4-6.7 6.7 6.7 6.7-1.4 1.4-6.7-6.7-6.7 6.7-1.4-1.4 6.7-6.7-6.7-6.7z"/></svg>';
function mk(){if(host&&host.isConnected&&host.ownerDocument===document)return;if(!document.documentElement)return;
host=document.createElement("div");host.setAttribute("data-ma-back","");host.style.cssText="all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483000";
root=host.attachShadow({mode:"open"});
root.innerHTML='<style>'+CSS+'</style><div class="g"><a class="i b" draggable="false" href="/" aria-label="Retour à Triviae" title="Retour à Triviae"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="2.2"/><rect x="13" y="3" width="8" height="8" rx="2.2"/><rect x="3" y="13" width="8" height="8" rx="2.2"/><rect x="13" y="13" width="8" height="8" rx="2.2"/></svg><span>Triviae</span></a>'+(canFs?'<button type="button" class="i t" aria-label="Mode TV : plein écran en paysage" title="Mode TV (plein écran, paysage)">'+TVI+'<span>Mode TV</span></button><button type="button" class="i z" hidden aria-label="Taille de l\u2019affichage" title="Taille de l\u2019affichage (plus large = plus de contenu \u00e0 l\u2019\u00e9cran)"><b></b></button>':'')+'</div><div class="v"><img alt=""></div>';
g=root.querySelector(".g");tv=root.querySelector(".t");zb=root.querySelector(".z");box=root.querySelector(".v");img=box.querySelector("img");
try{if(!sessionStorage.getItem("ma-back-hint")){sessionStorage.setItem("ma-back-hint","1");g.classList.add("hint");setTimeout(function(){g.classList.remove("hint")},2600)}}catch(e){}
if(tv)tv.addEventListener("click",toggle);
if(zb)zb.addEventListener("click",function(){zi=(zi+1)%ZW.length;try{localStorage.setItem("ma-tvw",String(zi))}catch(e){}applyW()});
box.addEventListener("click",function(){box.classList.remove("s")});
if(on)setTv(true);
document.documentElement.appendChild(host)}
var ZW=[0,1024,1280,1600,1920];
var zst,vm,vm0,zt;
function clearW(){de.style.zoom="";if(zst&&zst.parentNode)zst.parentNode.removeChild(zst);zst=null;if(host)host.style.zoom="";if(vm){if(vm0===null)vm.setAttribute("content","width=device-width,initial-scale=1");else vm.setAttribute("content",vm0)}clearTimeout(zt)}
function zoomW(w0,W){var f=w0/W;if(!(f>0&&f<1))return;de.style.zoom=String(f);if(host)host.style.zoom=String(1/f);
zst=document.createElement("style");zst.textContent="body{min-height:calc(100vh / "+f+") !important}";document.head.appendChild(zst)}
function applyW(){if(!zb)return;zb.hidden=!on;zb.querySelector("b").textContent="Taille : "+(zi?ZW[zi]+" px":"auto");
clearW();if(!on||!zi)return;
var W=ZW[zi],w0=Math.min(innerWidth,screen.width||innerWidth);
if(!vm){vm=document.querySelector("meta[name=viewport]");if(!vm){vm=document.createElement("meta");vm.name="viewport";document.head.appendChild(vm);vm0=null}else vm0=vm.getAttribute("content")}
vm.setAttribute("content","width="+W+",initial-scale=1");
zt=setTimeout(function(){if(!on)return;if(Math.abs(innerWidth-W)<W*.1)return;/* le navigateur a gardé sa largeur : zoom CSS */
if(vm){vm.setAttribute("content",vm0===null?"width=device-width,initial-scale=1":vm0)}zoomW(w0,W)},350)}
function lock(){try{var o=screen.orientation;if(o&&o.lock)o.lock("landscape").catch(function(){})}catch(e){}}
function unlock(){try{var o=screen.orientation;if(o&&o.unlock)o.unlock()}catch(e){}}
function setTv(v){on=v;if(!tv)return;try{zi=Math.min(ZW.length-1,Math.max(0,+localStorage.getItem("ma-tvw")||0))}catch(e){}applyW();tv.classList.toggle("tvon",v);tv.innerHTML=(v?TVX:TVI)+"<span>"+(v?"Quitter le mode TV":"Mode TV")+"</span>";tv.title=v?"Quitter le mode TV":"Mode TV (plein écran, paysage)";if(!v)box.classList.remove("s")}
function toggle(){if(on){exit();return}
var r=(de.requestFullscreen||de.webkitRequestFullscreen).call(de);
var go=function(){setTv(true);lock()};
if(r&&r.then)r.then(go,function(){});else go()}
function exit(){setTv(false);unlock();try{if(fs())(document.exitFullscreen||document.webkitExitFullscreen).call(document)}catch(e){}}
document.addEventListener("fullscreenchange",function(){if(on&&!fs())exit()});
document.addEventListener("webkitfullscreenchange",function(){if(on&&!fs())exit()});
document.addEventListener("click",function(e){if(!on||e.defaultPrevented)return;var el=e.target;if(!el||el.tagName!=="IMG")return;
if(el.closest("a[href],button,label,[role=button],[role=link],input"))return;
if(!(el.naturalWidth>=200||el.clientWidth>=120))return;
img.src=el.currentSrc||el.src;box.classList.add("s");e.preventDefault();e.stopPropagation()},true);
function go(){mk();setInterval(function(){if(!host||!host.isConnected||host.ownerDocument!==document)mk()},700)}
function later(){setTimeout(go,1200)}
if(document.readyState==="complete")later();else addEventListener("load",later)})();`;
}

function proxy(req, res, rec) {
  if (rec.status !== "running") return html(res, pages.waiting(rec), 503);
  const headers = { ...req.headers, "x-forwarded-for": req.socket.remoteAddress || "" };
  delete headers["x-sync-token"]; // jamais fourni par un navigateur : seul le hub peut l'ajouter
  // Pages HTML : on y insère le correctif de chemins (et la copie du PC si « données sur le PC »), donc on les veut non compressées.
  const inject = req.method === "GET" && String(req.headers.accept || "").includes("text/html") && !req.headers.upgrade;
  if (inject) {
    delete headers["accept-encoding"];
    delete headers["if-none-match"];
    delete headers["if-modified-since"];
  }
  const upstream = http.request(
    { host: "127.0.0.1", port: rec.port, method: req.method, path: req.url, headers },
    (up) => {
      const enc = String(up.headers["content-encoding"] || "").toLowerCase();
      if (inject && up.statusCode === 200 && String(up.headers["content-type"] || "").includes("text/html") && (!enc || /^(gzip|br|deflate)$/.test(enc))) {
        const chunks = [];
        up.on("data", (c) => chunks.push(c));
        up.on("end", () => {
          let raw = Buffer.concat(chunks);
          try {
            if (enc === "gzip") raw = zlib.gunzipSync(raw);
            else if (enc === "br") raw = zlib.brotliDecompressSync(raw);
            else if (enc === "deflate") raw = zlib.inflateSync(raw);
          } catch {
            res.writeHead(200, up.headers);
            return res.end(Buffer.concat(chunks));
          }
          let page = raw.toString("utf8");
          // Si l'application impose une politique de sécurité (CSP), un script en ligne serait bloqué : on le charge alors depuis le hub.
          const csp = !!(up.headers["content-security-policy"] || /<meta[^>]+http-equiv=["']?content-security-policy/i.test(page));
          const code = pathShim(rec.def.basePath) + backTab() + linkbar;
          const tag = (csp ? `<script src="/hub/inject.js?b=${encodeURIComponent(rec.def.basePath)}"></script>` : `<script>${code}</script>`) + (storageOn(rec) ? lsstore.injection(rec.def.id, rec.def.basePath) : "");
          page = /<head[^>]*>/i.test(page) ? page.replace(/<head[^>]*>/i, (m) => m + tag) : tag + page;
          const out = Buffer.from(page, "utf8");
          const h = { ...up.headers, "content-length": String(out.length), "cache-control": "no-store" };
          delete h["transfer-encoding"];
          delete h["content-encoding"];
          delete h.etag;
          res.writeHead(200, h);
          res.end(out);
        });
        up.on("error", () => res.destroy());
        return;
      }
      res.writeHead(up.statusCode || 502, up.headers);
      up.pipe(res);
    },
  );
  upstream.on("error", () => (res.headersSent ? res.destroy() : html(res, pages.waiting(rec), 502)));
  res.on("close", () => upstream.destroy());
  req.pipe(upstream);
}

/** Échange des données localStorage avec le PC (appelé par la couche injectée, depuis n'importe quel appareil du Wi-Fi). */
async function storageRoute(req, res, rec) {
  if (!storageOn(rec)) return json(res, { ok: false, message: "désactivé" }, 404);
  if (req.method !== "POST") return send(res, 405, "text/plain", "POST uniquement");
  if (!sameOrigin(req) || !String(req.headers["content-type"] || "").startsWith("application/json")) return send(res, 403, "text/plain", "Requête refusée");
  let input;
  try {
    input = JSON.parse((await readBody(req, 8 * 1024 * 1024)).toString("utf8"));
  } catch {
    return json(res, { ok: false, message: "corps invalide" }, 400);
  }
  const out = lsstore.push(rec.def.id, input);
  return json(res, out, out.ok ? 200 : 400);
}

async function homePage(req, res, url, view = "home") {
  const host = req.headers.host || `localhost:${getPort()}`;
  const port = host.includes(":") ? host.split(":").pop() : "80";
  const addresses = lanAddresses().map((a) => ({ ...a, url: `http://${a.ip}${port === "80" ? "" : ":" + port}` }));
  const wanted = url.searchParams.get("ip");
  const chosen = addresses.find((a) => a.ip === wanted) || addresses[0];
  const qrSvg = chosen
    ? await QRCode.toString(chosen.url, { type: "svg", margin: 1, color: { dark: "#1a1f2b", light: "#ffffff" } })
    : "";
  const st = state.read();
  const local = isLoopback(req);
  if (view !== "home" && !local) {
    res.writeHead(302, { location: "/" });
    return res.end();
  }
  html(
    res,
    pages[view]({
      apps: apps.list(),
      tls: view === "settingsPage" ? tls.info() : undefined,
      links: view === "linksPage" ? await links.collect() : undefined,
      linkMgr:
        view === "linksPage"
          ? await (async () => {
              const prov = await linkstore.providers();
              return { links: linkstore.list(), feeds: linkstore.FEEDS, colors: linkstore.COLORS, providers: Object.fromEntries(Object.entries(prov).map(([k, v]) => [k, [...v]])) };
            })()
          : undefined,
      addresses,
      selected: chosen ? chosen.url : "",
      qrSvg,
      local,
      setup: st,
      appsDir: APPS_DIR,
      canAutostart: win.supported,
      canShortcut: typeof win.ensureShortcut === "function",
      autostart: win.autostartOn(),
      toolbar: toolbarCfg(),
      authOn: auth.enabled(),
      push: view === "settingsPage" ? await push.overview() : undefined,
      sync: sync.status(),
      storage: Object.fromEntries(apps.list().map((r) => [r.def.id, storageOn(r)])),
      data: datadir.info(),
      port,
    }),
  );
}

function create({ onQuit, getPort }) {
  pages.setTheme(state.read().theme);
  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://hub");
      const p = url.pathname;

      // Code d'accès (Réglages > Sécurité) : demandé aux appareils autres que ce PC.
      if (!isLoopback(req) && auth.enabled()) {
        if (p === "/hub/login" && req.method === "POST") {
          let input = {};
          try {
            input = JSON.parse((await readBody(req, 1024)).toString("utf8"));
          } catch {}
          const r = auth.login(req, input.code, !!req.socket.encrypted);
          return send(res, r.ok ? 200 : 401, "application/json", JSON.stringify({ ok: r.ok, wait: r.wait || 0 }), r.cookie ? { "set-cookie": r.cookie } : {});
        }
        const open = p === "/login" || p === "/hub/ping" || p === "/hub/ca.crt" || p.startsWith("/hub/sync/");
        if (!open && !auth.valid(req)) {
          if (req.method === "GET" && String(req.headers.accept || "").includes("text/html")) {
            res.writeHead(302, { location: "/login?next=" + encodeURIComponent(req.url || "/"), "cache-control": "no-store" });
            return res.end();
          }
          return send(res, 401, "application/json", JSON.stringify({ ok: false, message: "Code d'accès requis." }));
        }
        if (p === "/login") {
          if (auth.valid(req)) {
            res.writeHead(302, { location: "/", "cache-control": "no-store" });
            return res.end();
          }
          return html(res, auth.loginPage(url.searchParams.get("next")));
        }
      } else if (p === "/login" && req.method === "GET") {
        res.writeHead(302, { location: "/", "cache-control": "no-store" });
        return res.end();
      }

      const rec = appFor(p);
      if (rec) {
        if (p === rec.def.basePath + "/__ma/ls") return await storageRoute(req, res, rec);
        if (rec.def.sync && (p + "/").startsWith(rec.def.basePath + rec.def.sync.path + "/")) return await syncProxy(req, res, rec);
        return proxy(req, res, rec);
      }
      if (p.startsWith("/apps/")) return html(res, pages.notFound(), 404);

      if (p === "/" && req.method === "GET") return await homePage(req, res, url);
      // Anciennes adresses en français : redirigées vers les adresses en anglais (favoris, raccourcis, applications).
      const OLD = { "/synchronisation": "/sync", "/importer": "/import", "/reglages": "/settings", "/liens": "/links", "/hors-ligne": "/offline" };
      if (OLD[p] && req.method === "GET") {
        res.writeHead(301, { location: OLD[p] + url.search, "cache-control": "no-store" });
        return res.end();
      }
      if (p === "/sync" && req.method === "GET") return await homePage(req, res, url, "syncPage");
      if (p === "/import" && req.method === "GET") return await homePage(req, res, url, "importPage");
      if (p === "/settings" && req.method === "GET") return await homePage(req, res, url, "settingsPage");
      if (p === "/links" && req.method === "GET") return await homePage(req, res, url, "linksPage");
      if (p === "/hub/inject.js" && req.method === "GET") {
        const b = String(url.searchParams.get("b") || "");
        if (!/^\/apps\/[a-z0-9-]+$/.test(b)) return send(res, 400, "text/plain", "");
        return send(res, 200, "application/javascript; charset=utf-8", pathShim(b) + backTab() + linkbar);
      }
      if (p === "/notifications" && req.method === "GET") return html(res, pages.notificationsPage({}));
      if (p === "/hub/push/key" && req.method === "GET") return json(res, { key: push.publicKey() });
      if (p === "/hub/push/subscribe" || p === "/hub/push/unsubscribe") {
        if (req.method !== "POST") return send(res, 405, "text/plain", "");
        let b = {};
        try {
          b = JSON.parse((await readBody(req, 8192)).toString("utf8"));
        } catch {}
        try {
          if (p === "/hub/push/subscribe") push.addDevice(b.subscription, b.label);
          else push.removeDevice(String((b.endpoint) || ""));
        } catch (e) {
          return json(res, { ok: false, message: e.message }, 400);
        }
        return json(res, { ok: true });
      }
      if (p === "/offline" && req.method === "GET") return html(res, pages.offlinePage({}));
      if (p === "/offline/apps.json") {
        return json(res, apps.list().map((r) => ({ id: r.def.id, name: r.def.name, paths: r.def.actions.filter((a) => typeof a.path === "string" && a.path.startsWith("/")).map((a) => r.def.basePath + (a.path === "/" ? "/" : a.path)) })));
      }
      if (p === "/sw.js") return send(res, 200, "application/javascript; charset=utf-8", SW, { "service-worker-allowed": "/" });
      if (p === "/hub/ca.crt") {
        try {
          return send(res, 200, "application/x-x509-ca-cert", tls.caDer(), { "content-disposition": 'attachment; filename="Triviae.crt"' });
        } catch {
          return send(res, 500, "text/plain", "Certificat indisponible");
        }
      }
      if (p === "/hub/ping") return send(res, 200, "text/plain", "mes-applications");
      if (p === "/hub/status") return json(res, apps.list().map(pages.statusOf));

      if (p === "/manifest.webmanifest") {
        return json(res, {
          name: "Triviae",
          short_name: "Applications",
          start_url: "/",
          scope: "/",
          display: "standalone",
          background_color: "#ebf0ea",
          theme_color: "#24573f",
          icons: [
            { src: "/hub/icon-192.png", sizes: "192x192", type: "image/png" },
            { src: "/hub/icon-512.png", sizes: "512x512", type: "image/png" },
          ],
        });
      }
      const asset = /^\/hub\/(icon-(?:192|512)\.png)$/.exec(p);
      if (asset) return send(res, 200, "image/png", fs.readFileSync(path.join(ASSETS, asset[1])), { "cache-control": "max-age=86400" });

      // Jumelage et vérification d'identité entre PC (le jumelage est protégé par le code, le reste par la signature).
      if (p === "/hub/sync/pair" && req.method === "POST") {
        const out = sync.handlePairRequest(await readBody(req, 16 * 1024), req.socket.remoteAddress);
        return json(res, out.json, out.status);
      }
      if (p === "/hub/sync/hello" && req.method === "GET") {
        const check = sync.verify(req, Buffer.alloc(0));
        if (check.error) return send(res, 401, "text/plain", check.error);
        return json(res, sync.helloProof(check.peer, url.searchParams.get("nonce") || ""));
      }

      // Tout ce qui agit sur le PC (redémarrer, quitter, pare-feu…) n'est permis que depuis le PC lui-même.
      if (p.startsWith("/hub/")) {
        if (!isLoopback(req)) return send(res, 403, "text/plain", "Réservé au PC");
        if (req.method !== "GET" && req.method !== "HEAD" && !sameOrigin(req)) return send(res, 403, "text/plain", "Requête refusée");
        let m;
        if ((m = /^\/hub\/log\/([a-z0-9-]+)$/.exec(p))) {
          const r = apps.get(m[1]);
          if (!r) return html(res, pages.notFound(), 404);
          let text = "";
          try {
            text = fs.readFileSync(apps.logPath(m[1]), "utf8").split("\n").slice(-200).join("\n");
          } catch {}
          return html(res, pages.log(r, text));
        }
        if (req.method === "POST" && p === "/hub/data/pick") {
          const pk = datadir.pick();
          res.on("close", () => pk.cancel());
          let out;
          try {
            out = await pk.promise;
          } catch {
            out = { unavailable: true };
          }
          return json(res, out);
        }
        if (p === "/hub/data/browse") return json(res, datadir.browse(new URL(req.url, "http://x").searchParams.get("dir")));
        if (req.method === "POST" && p === "/hub/data/mkdir") {
          let input = {};
          try {
            input = JSON.parse((await readBody(req, 4096)).toString("utf8"));
          } catch {}
          const out = datadir.makeFolder(input.parent, input.name);
          return json(res, out, out.ok ? 200 : 400);
        }
        if (req.method === "POST" && p === "/hub/storage") {
          let input = {};
          try {
            input = JSON.parse((await readBody(req, 1024)).toString("utf8"));
          } catch {}
          const r = apps.get(String(input.id));
          if (!r) return json(res, { ok: false }, 404);
          state.update({ storage: { ...(state.read().storage || {}), [r.def.id]: !!input.on } });
          return json(res, { ok: true, on: !!input.on });
        }
        if (req.method === "POST" && p === "/hub/theme") {
          let input = {};
          try {
            input = JSON.parse((await readBody(req, 1024)).toString("utf8"));
          } catch {}
          const t = pages.setTheme(input.theme);
          state.update({ theme: t });
          return json(res, { ok: true, theme: t });
        }
        if (req.method === "POST" && p === "/hub/import") {
          try {
            return json(res, await importer.stage(req, decodeURIComponent(String(req.headers["x-filename"] || "")).slice(0, 200)));
          } catch (e) {
            if (!e.user) console.error("import :", e);
            res.setHeader("connection", "close");
            return json(res, { ok: false, message: e.user ? e.message : "L'analyse de l'archive a échoué." }, 400);
          }
        }
        if (p === "/hub/cache/size") return json(res, { bytes: await cache.size() });
        if (p === "/hub/import/job") return json(res, importer.jobStatus(url.searchParams.get("token")));
        if (req.method === "POST" && (p === "/hub/import/confirm" || p === "/hub/import/cancel")) {
          let input = {};
          try {
            input = JSON.parse((await readBody(req, 8192)).toString("utf8"));
          } catch {}
          if (p.endsWith("cancel")) return (importer.cancel(input.token), json(res, { ok: true }));
          try {
            return json(res, await importer.confirm(input.token, { name: input.name, description: input.description, id: input.id }));
          } catch (e) {
            return json(res, { ok: false, message: e.user ? e.message : "L'installation a échoué." }, 400);
          }
        }
        if (p === "/hub/data/status") return json(res, datadir.info());
        if (req.method === "POST" && p === "/hub/data/set") {
          let input = {};
          try {
            input = JSON.parse((await readBody(req, 4096)).toString("utf8"));
          } catch {}
          await apps.stopAll(); // le temps de copier : aucune application n'écrit dans les dossiers
          let out;
          try {
            out = datadir.set(input.dir ?? null);
          } catch (e) {
            console.error(e);
            out = { ok: false, message: `Le changement de dossier a échoué (${e.code || e.message}). Rien n'a été changé.` };
          }
          try {
            await apps.restartAll();
          } catch (e) {
            console.error(e);
          }
          return json(res, out, out.ok ? 200 : 400);
        }
        if (req.method === "POST" && p === "/hub/data/retry") {
          const ok = datadir.check();
          if (ok) await apps.restartAll();
          return json(res, { ok, message: datadir.getProblem() });
        }
        if ((m = /^\/hub\/links\/for\/([a-z0-9-]+)$/.exec(p)) && req.method === "GET") return json(res, { links: linkstore.forConsumer(m[1]), managed: linkstore.managed() });
        if (p === "/hub/sync/status") return json(res, sync.status());
        if (req.method === "POST" && p.startsWith("/hub/sync/")) {
          if (p === "/hub/sync/pair/start") return json(res, sync.startPairing());
          if (p === "/hub/sync/pair/cancel") return (sync.cancelPairing(), json(res, { ok: true }));
          if (p === "/hub/sync/join") {
            let input = {};
            try {
              input = JSON.parse((await readBody(req, 4096)).toString("utf8"));
            } catch {}
            try {
              return json(res, { ok: true, peer: await sync.joinPairing(input.address, input.code) });
            } catch (e) {
              return json(res, { ok: false, message: e.message }, 400);
            }
          }
          if (p === "/hub/sync/auto") {
            let input = {};
            try {
              input = JSON.parse((await readBody(req, 1024)).toString("utf8"));
            } catch {}
            return (sync.setAuto(input.on), json(res, { ok: true }));
          }
          if ((m = /^\/hub\/sync\/now\/([A-Za-z0-9-]+)$/.exec(p))) return json(res, await sync.now(m[1]));
          if ((m = /^\/hub\/sync\/unpair\/([A-Za-z0-9-]+)$/.exec(p))) return (sync.unpair(m[1]), json(res, { ok: true }));
        }
        if (req.method === "POST") {
          if ((m = /^\/hub\/restart\/([a-z0-9-]+)$/.exec(p))) return json(res, { ok: await apps.restart(m[1]) });
          if (p === "/hub/rescan") return json(res, { added: apps.scan() });
          if (p === "/hub/firewall") return json(res, { ok: await win.ensureFirewall(getPort(), true) });
          if (p === "/hub/links/add") {
            let input = {};
            try {
              input = JSON.parse((await readBody(req, 4096)).toString("utf8"));
            } catch {}
            try {
              return json(res, { ok: true, link: linkstore.add(input) });
            } catch (e) {
              return json(res, { ok: false, message: e.user ? e.message : "Impossible d'enregistrer le lien." }, e.user ? 400 : 500);
            }
          }
          if (p === "/hub/links/remove") {
            let input = {};
            try {
              input = JSON.parse((await readBody(req, 1024)).toString("utf8"));
            } catch {}
            return json(res, { ok: linkstore.remove(String(input.id || "")) });
          }
          if (p === "/hub/links/ignore") {
            linkstore.setManaged();
            return json(res, { ok: true });
          }
          if (p === "/hub/links/import") {
            const L = await links.collect(true);
            return json(res, { ok: true, added: await linkstore.importDeclared(L.edges) });
          }
          if (p === "/hub/toolbar") {
            let b = {};
            try {
              b = JSON.parse((await readBody(req, 1024)).toString("utf8"));
            } catch {}
            const cur = toolbarCfg();
            const next = {
              pos: TB_POS.includes(b.pos) ? b.pos : cur.pos,
              dir: b.dir === "v" || b.dir === "h" ? b.dir : cur.dir,
              tv: typeof b.tv === "boolean" ? b.tv : cur.tv,
            };
            state.update({ toolbar: next });
            return json(res, { ok: true, toolbar: next });
          }
          if (p === "/hub/auth/set" || p === "/hub/auth/clear" || p === "/hub/auth/logout") {
            let b = {};
            try {
              b = JSON.parse((await readBody(req, 1024)).toString("utf8"));
            } catch {}
            try {
              if (p === "/hub/auth/set") auth.setCode(b.code);
              else if (p === "/hub/auth/clear") auth.clearCode();
              else auth.logoutAll();
            } catch (e) {
              return json(res, { ok: false, message: e.message }, 400);
            }
            return json(res, { ok: true, enabled: auth.enabled() });
          }
          if (p === "/hub/cache/clear") return json(res, { ok: true, freed: await cache.clear() });
          if (p === "/hub/notify" || p === "/hub/push/config" || p === "/hub/push/test" || p === "/hub/push/remove") {
            let b = {};
            try {
              b = JSON.parse((await readBody(req, 8192)).toString("utf8"));
            } catch {}
            try {
              if (p === "/hub/notify") return json(res, { ok: true, ...(await push.notifyFromApp(String(b.app || ""), b)) });
              if (p === "/hub/push/config") push.configureApp(String(b.app || ""), b);
              else if (p === "/hub/push/remove") push.removeDevice(String(b.id || ""));
              else {
                const r = await push.sendAll({ title: "Triviae", body: "Les notifications fonctionnent.", tag: "triviae-test", url: "/" });
                return json(res, { ok: true, ...r });
              }
            } catch (e) {
              return json(res, { ok: false, message: e.message }, 400);
            }
            return json(res, { ok: true });
          }
          if (p === "/hub/shortcut") return json(res, { ok: !!win.ensureShortcut(true) });
          if (p === "/hub/autostart") return json(res, { on: win.setAutostart(!win.autostartOn()) });
          if (p === "/hub/quit") {
            json(res, { ok: true });
            return setTimeout(onQuit, 100);
          }
        }
      }
      html(res, pages.notFound(), 404);
    } catch (err) {
      console.error(err);
      try {
        fs.mkdirSync(LOGS, { recursive: true });
        fs.appendFileSync(path.join(LOGS, "hub.log"), `\n--- ${new Date().toLocaleString("fr-FR")} ${req.method} ${req.url}\n${(err && err.stack) || err}\n`);
      } catch {}
      if (!res.headersSent) {
        // les pages du hub lisent du JSON : on renvoie la vraie raison plutôt qu'un texte brut
        if (String(req.url || "").startsWith("/hub/")) json(res, { ok: false, message: `Erreur interne : ${(err && (err.code ? err.code + " " : "") + err.message) || err}. Détails dans le fichier hub.log du dossier des journaux.` }, 500);
        else send(res, 500, "text/plain", "Erreur interne");
      }
    }
  });

  // WebSocket éventuels des applications : on relaie le flux tel quel.
  server.on("upgrade", (req, socket, head) => {
    if (!isLoopback(req) && auth.enabled() && !auth.valid(req)) return socket.destroy();
    const rec = appFor(req.url || "");
    if (!rec || rec.status !== "running") return socket.destroy();
    const net = require("net");
    const up = net.connect(rec.port, "127.0.0.1", () => {
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n` + Object.entries(req.headers).map(([k, v]) => `${k}: ${v}`).join("\r\n") + "\r\n\r\n");
      up.write(head);
      socket.pipe(up).pipe(socket);
    });
    up.on("error", () => socket.destroy());
    socket.on("error", () => up.destroy());
  });
  return server;
}

module.exports = { create };
