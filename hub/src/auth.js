// Code d'accès facultatif : quand il est défini (Réglages > Sécurité), tout appareil autre que ce PC doit le saisir une fois
// (puis il est reconnu pendant 90 jours). Le PC lui-même (localhost) n'est jamais bloqué.
//  - le code n'est jamais stocké : seulement son empreinte scrypt (sel aléatoire) ;
//  - la session est un cookie HttpOnly signé (HMAC) ; changer le code ou « Déconnecter les appareils » les invalide tous ;
//  - essais limités : après 5 erreurs, attente croissante (30 s, 1 min, 2 min… jusqu'à 15 min) pour cette adresse.
const crypto = require("crypto");
const state = require("./state");

const COOKIE = "triviae_auth";
const DAYS = 90;
const fails = new Map(); // ip -> { n, until }

const enabled = () => !!state.read().authHash;

function secret() {
  let s = state.read().authSecret;
  if (!s) {
    s = crypto.randomBytes(32).toString("hex");
    state.update({ authSecret: s });
  }
  return s;
}

function hashCode(code, salt = crypto.randomBytes(16).toString("hex")) {
  return `scrypt$${salt}$${crypto.scryptSync(String(code), salt, 32).toString("hex")}`;
}

function checkCode(code) {
  const stored = String(state.read().authHash || "");
  const [, salt, h] = stored.split("$");
  if (!salt || !h) return false;
  const got = Buffer.from(hashCode(code, salt).split("$")[2], "hex");
  const want = Buffer.from(h, "hex");
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

function setCode(code) {
  const c = String(code || "");
  if (c.length < 4 || c.length > 64) throw new Error("Le code doit faire entre 4 et 64 caractères.");
  state.update({ authHash: hashCode(c), authSecret: crypto.randomBytes(32).toString("hex") });
}

function clearCode() {
  state.update({ authHash: null, authSecret: null });
}

/** Invalide toutes les sessions (tous les appareils devront ressaisir le code). */
function logoutAll() {
  state.update({ authSecret: crypto.randomBytes(32).toString("hex") });
}

function sign(exp) {
  return crypto.createHmac("sha256", secret()).update(String(exp)).digest("hex");
}

function cookieValue(req) {
  const m = new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(String(req.headers.cookie || ""));
  return m ? m[1] : "";
}

function valid(req) {
  const [exp, sig] = cookieValue(req).split(".");
  if (!exp || !sig || !(Number(exp) > Date.now())) return false;
  const want = Buffer.from(sign(exp), "hex");
  let got;
  try {
    got = Buffer.from(sig, "hex");
  } catch {
    return false;
  }
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

function ipOf(req) {
  return String(req.socket.remoteAddress || "?");
}

/** Vérifie le code saisi. Renvoie { ok, cookie? , wait? } */
function login(req, code, secure) {
  const ip = ipOf(req);
  const f = fails.get(ip) || { n: 0, until: 0 };
  if (f.until > Date.now()) return { ok: false, wait: Math.ceil((f.until - Date.now()) / 1000) };
  if (checkCode(code)) {
    fails.delete(ip);
    const exp = Date.now() + DAYS * 864e5;
    return { ok: true, cookie: `${COOKIE}=${exp}.${sign(exp)}; Path=/; Max-Age=${DAYS * 86400}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}` };
  }
  f.n += 1;
  if (f.n >= 5) {
    f.until = Date.now() + Math.min(15 * 60_000, 30_000 * 2 ** (f.n - 5));
  }
  fails.set(ip, f);
  if (fails.size > 500) fails.clear();
  return { ok: false, wait: f.until > Date.now() ? Math.ceil((f.until - Date.now()) / 1000) : 0 };
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** Page de saisie du code (autonome : pas de ressource externe). */
function loginPage(next) {
  const nx = typeof next === "string" && /^\/(?!\/)/.test(next) ? next : "/";
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Triviae</title>
<style>:root{color-scheme:light dark;--bg:#e9f0f9;--card:#fff;--ink:#14212e;--muted:#5d6f80;--c:#1f5fa8;--line:#c9d6e4}@media(prefers-color-scheme:dark){:root{--bg:#0e1621;--card:#16222f;--ink:#e6edf4;--muted:#93a4b5;--c:#5b9ae0;--line:#2a3b4d}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--ink);font:16px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:16px}
main{width:min(380px,100%);background:var(--card);border-radius:18px;padding:28px 24px;box-shadow:0 6px 30px rgba(0,0,0,.15)}
h1{margin:0 0 4px;font-size:1.4rem}p{margin:0 0 18px;color:var(--muted)}label{display:block;font-weight:600;margin-bottom:6px}
input{width:100%;font:inherit;padding:12px 14px;border-radius:12px;border:1.5px solid var(--line);background:transparent;color:inherit}input:focus{outline:2px solid var(--c);border-color:var(--c)}
button{margin-top:14px;width:100%;font:inherit;font-weight:600;padding:12px;border:0;border-radius:12px;background:var(--c);color:#fff;cursor:pointer}button:disabled{opacity:.6}
#e{min-height:1.3em;margin:10px 0 0;color:#c0392b;font-size:.92rem}</style></head><body><main>
<h1>Triviae</h1><p>Entrez le code d'accès pour utiliser vos applications.</p>
<form id="f"><label for="c">Code d'accès</label><input id="c" type="password" autocomplete="current-password" autofocus required><button id="b">Entrer</button><p id="e" role="alert"></p></form></main>
<script>const NEXT=${JSON.stringify(nx)};document.getElementById('f').addEventListener('submit',async ev=>{ev.preventDefault();const b=document.getElementById('b'),e=document.getElementById('e');b.disabled=true;e.textContent='';
try{const r=await fetch('/hub/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code:document.getElementById('c').value})});const j=await r.json();
if(j.ok){location.replace(NEXT)}else{e.textContent=j.wait?('Trop d\\u2019essais. Réessayez dans '+j.wait+' s.'):'Code incorrect.';document.getElementById('c').select()}}catch(x){e.textContent='Triviae ne répond pas.'}b.disabled=false})</script></body></html>`;
}

module.exports = { enabled, login, valid, setCode, clearCode, logoutAll, loginPage, esc };
