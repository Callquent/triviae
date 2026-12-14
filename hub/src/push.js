// Notifications globales de Triviae (Web Push) : un seul endroit pour tout le PC.
//  - les appareils (téléphone, tablette…) s'abonnent une fois, depuis la page « Notifications » de Triviae ;
//  - une application peut avoir un « résumé du jour » : si elle répond à GET /api/digest -> { title, body } (ou {} s'il n'y a rien),
//    Triviae l'interroge chaque jour à l'heure choisie et l'envoie à tous les appareils ;
//  - toute application locale peut aussi envoyer une notification : POST <hub>/hub/notify { app, title, body, url? } (depuis ce PC).
const fs = require("fs");
const path = require("path");
const http = require("http");
const crypto = require("crypto");
const webpush = require("web-push");
const { DATA } = require("./config");
const apps = require("./apps");

const FILE = path.join(DATA, "notifications.json");
const PUSH_HOSTS = ["fcm.googleapis.com", "android.googleapis.com", "updates.push.services.mozilla.com", "web.push.apple.com", ".notify.windows.com"];
const SUBJECT = "mailto:triviae@example.invalid";
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function read() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, "utf8"));
    return { vapid: j.vapid || null, subs: Array.isArray(j.subs) ? j.subs : [], apps: j.apps && typeof j.apps === "object" ? j.apps : {} };
  } catch {
    return { vapid: null, subs: [], apps: {} };
  }
}
function write(d) {
  fs.mkdirSync(DATA, { recursive: true });
  const tmp = FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(d, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE);
}

/** Clés qui identifient Triviae auprès des services de notification ; créées une fois puis conservées. */
function vapid() {
  const d = read();
  if (!d.vapid) {
    d.vapid = webpush.generateVAPIDKeys();
    write(d);
  }
  return d.vapid;
}
const publicKey = () => vapid().publicKey;

// ---------------------------------------------------------------------------------------------------------------- appareils
function validateSub(raw) {
  const s = raw || {};
  const key = /^[A-Za-z0-9_-]{16,200}$/;
  if (typeof s.endpoint !== "string" || s.endpoint.length > 2000) throw new Error("Abonnement invalide.");
  let host;
  try {
    const u = new URL(s.endpoint);
    if (u.protocol !== "https:") throw 0;
    host = u.hostname;
  } catch {
    throw new Error("Abonnement invalide.");
  }
  if (!PUSH_HOSTS.some((h) => (h.startsWith(".") ? host.endsWith(h) : host === h))) throw new Error("Service de notification du navigateur non reconnu.");
  const k = s.keys || {};
  if (typeof k.p256dh !== "string" || typeof k.auth !== "string" || !key.test(k.p256dh) || !key.test(k.auth)) throw new Error("Clés de l'abonnement invalides.");
  return { endpoint: s.endpoint, p256dh: k.p256dh, auth: k.auth };
}

function addDevice(raw, label) {
  const sub = validateSub(raw);
  const d = read();
  const name = String(label || "").replace(/[<>]/g, "").trim().slice(0, 60) || "Appareil";
  const old = d.subs.find((x) => x.endpoint === sub.endpoint);
  if (old) Object.assign(old, sub, { label: name });
  else {
    if (d.subs.length >= 30) throw new Error("Trop d'appareils enregistrés : supprimez-en dans Réglages > Notifications.");
    d.subs.push({ id: crypto.randomBytes(6).toString("hex"), ...sub, label: name, createdAt: Date.now() });
  }
  write(d);
}
function removeDevice(idOrEndpoint) {
  const d = read();
  d.subs = d.subs.filter((x) => x.id !== idOrEndpoint && x.endpoint !== idOrEndpoint);
  write(d);
}

// ---------------------------------------------------------------------------------------------------------------- envoi
async function sendAll(payload) {
  const keys = vapid();
  const d = read();
  const body = JSON.stringify({ title: String(payload.title || "Triviae").slice(0, 120), body: String(payload.body || "").slice(0, 1200), tag: payload.tag || "triviae", url: payload.url || "/" });
  const gone = new Set();
  const res = await Promise.all(
    d.subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, { vapidDetails: { subject: SUBJECT, ...keys }, TTL: 6 * 3600, timeout: 10_000 });
        return "sent";
      } catch (e) {
        if (e && (e.statusCode === 404 || e.statusCode === 410)) {
          gone.add(s.id);
          return "removed";
        }
        return "failed";
      }
    }),
  );
  if (gone.size) {
    const d2 = read();
    d2.subs = d2.subs.filter((x) => !gone.has(x.id));
    write(d2);
  }
  const n = (k) => res.filter((r) => r === k).length;
  return { sent: n("sent"), failed: n("failed"), removed: n("removed"), devices: d.subs.length };
}

/** Notification envoyée par une application (POST /hub/notify, depuis ce PC). Une application mise en sourdine est ignorée. */
async function notifyFromApp(appId, p) {
  const rec = apps.list().find((r) => r.def.id === appId);
  if (!rec) throw new Error("Application inconnue.");
  const cfg = read().apps[appId];
  if (cfg && cfg.muted) return { sent: 0, failed: 0, removed: 0, devices: 0, muted: true };
  const url = typeof p.url === "string" && /^\/(?!\/)/.test(p.url) ? p.url : `/apps/${appId}/`;
  return sendAll({ title: p.title || rec.def.name, body: p.body, tag: String(p.tag || appId).slice(0, 60), url });
}

// ---------------------------------------------------------------------------------------------------------------- résumé du jour
function getJson(rec, route) {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port: rec.port, path: rec.def.basePath + route, timeout: 20_000, headers: { accept: "application/json" } }, (res) => {
      if (res.statusCode !== 200 || !String(res.headers["content-type"] || "").includes("json")) {
        res.resume();
        return resolve(null);
      }
      let b = "";
      res.setEncoding("utf8");
      res.on("data", (c) => {
        b += c;
        if (b.length > 200_000) req.destroy();
      });
      res.on("end", () => {
        try {
          const j = JSON.parse(b);
          resolve(j && typeof j === "object" ? j : null);
        } catch {
          resolve(null);
        }
      });
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(null));
  });
}

let probe = { at: 0, v: [] };
/** Applications en marche qui proposent un résumé du jour (GET /api/digest). Reprend aussi l'ancien réglage de l'agenda une fois. */
async function digestApps() {
  if (Date.now() - probe.at < 20_000) return probe.v;
  const running = apps.list().filter((r) => r.status === "running");
  const found = [];
  await Promise.all(
    running.map(async (r) => {
      const j = await getJson(r, "/api/digest");
      if (j) found.push({ id: r.def.id, name: r.def.name, legacy: j.legacy });
    }),
  );
  const d = read();
  let dirty = false;
  for (const a of found) {
    if (!d.apps[a.id]) {
      const l = a.legacy || {};
      d.apps[a.id] = { enabled: l.enabled === true, time: TIME.test(l.time) ? l.time : "08:00", lastSentOn: "", lastError: "" };
      dirty = true;
    }
  }
  if (dirty) write(d);
  probe = { at: Date.now(), v: found.map(({ id, name }) => ({ id, name })) };
  return probe.v;
}

function configureApp(id, b) {
  const d = read();
  const cur = d.apps[id] || { enabled: false, time: "08:00", lastSentOn: "", lastError: "" };
  if (typeof b.enabled === "boolean") cur.enabled = b.enabled;
  if (typeof b.time === "string") {
    if (!TIME.test(b.time)) throw new Error("Heure invalide.");
    cur.time = b.time;
    cur.lastSentOn = ""; // nouvelle heure : le résumé d'aujourd'hui peut encore partir
  }
  if (typeof b.muted === "boolean") cur.muted = b.muted;
  d.apps[id] = cur;
  write(d);
}

async function overview() {
  const list = await digestApps();
  const d = read();
  return {
    apps: list.map((a) => ({ ...a, ...(d.apps[a.id] || { enabled: false, time: "08:00" }) })),
    devices: d.subs.map((s) => ({ id: s.id, label: s.label, createdAt: s.createdAt })),
  };
}

const pad = (n) => String(n).padStart(2, "0");
const todayStr = (now) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
const last = new Map();
let busy = false;

/** Chaque minute : envoie le résumé du jour de chaque application activée, une fois par jour, à l'heure choisie (ou dès que possible après). */
async function runDaily(now = new Date()) {
  if (busy) return;
  busy = true;
  try {
    await digestApps();
    const d = read();
    const today = todayStr(now);
    const hhmm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    for (const [id, cfg] of Object.entries(d.apps)) {
      if (!cfg.enabled || cfg.lastSentOn === today || hhmm < cfg.time) continue;
      if (Date.now() - (last.get(id) || 0) < 5 * 60_000) continue;
      last.set(id, Date.now());
      const rec = apps.list().find((r) => r.def.id === id && r.status === "running");
      if (!rec) continue;
      let error = "";
      try {
        const j = await getJson(rec, "/api/digest");
        if (!j) throw new Error("L'application n'a pas répondu.");
        if (typeof j.title === "string" && j.title) {
          const r = await sendAll({ title: j.title, body: j.body, tag: `${id}-jour`, url: `/apps/${id}/` });
          if (r.devices === 0) throw new Error("Aucun appareil n'est activé pour recevoir les notifications.");
          if (r.sent === 0) throw new Error("Aucune notification n'a pu être remise (service de notification injoignable ?).");
        }
      } catch (e) {
        error = e.message || "Erreur inconnue";
      }
      const d2 = read();
      if (d2.apps[id]) {
        d2.apps[id].lastError = error;
        if (!error) d2.apps[id].lastSentOn = today; // rien à signaler aujourd'hui = rien envoyé
        write(d2);
      }
    }
  } catch {
  } finally {
    busy = false;
  }
}

function start() {
  setTimeout(runDaily, 25_000).unref();
  setInterval(runDaily, 60_000).unref();
}

module.exports = { publicKey, addDevice, removeDevice, sendAll, notifyFromApp, configureApp, overview, start, read };
