// Bandeau « Triviae n'est pas connecté » : injecté dans les pages du hub et de chaque application.
// Il surveille /hub/ping ; si le PC ne répond plus (Triviae fermé, PC éteint, hors du Wi-Fi), le téléphone l'affiche
// au lieu de laisser une page qui semble figée. Il disparaît tout seul au retour de la connexion.
module.exports = `(function(){if(window.top!==window||window.__maLink)return;window.__maLink=1;
var host,bar,txt,fails=0,shown=false,busy=false;
var CSS='.b{position:fixed;left:0;right:0;top:0;display:flex;align-items:center;justify-content:center;gap:12px;flex-wrap:wrap;padding:calc(10px + env(safe-area-inset-top,0px)) 16px 10px;background:#b3392c;color:#fff;font:600 14px/1.35 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;text-align:center;box-shadow:0 2px 14px rgba(0,0,0,.35);transform:translateY(-110%);transition:transform .2s ease}.b.s{transform:none}.b.ok{background:#1d7a46}.b button{font:inherit;border:1px solid rgba(255,255,255,.7);background:transparent;color:#fff;border-radius:16px;padding:4px 12px;cursor:pointer}@media (prefers-reduced-motion:reduce){.b{transition:none}}@media print{.b{display:none}}';
function mk(){if(host&&host.isConnected)return;if(!document.documentElement)return;
host=document.createElement("div");host.setAttribute("data-ma-link","");host.style.cssText="all:initial;position:fixed;left:0;top:0;width:0;height:0;z-index:2147483600";
var r=host.attachShadow({mode:"open"});r.innerHTML='<style>'+CSS+'</style><div class="b" role="alert" aria-live="assertive"><span></span><button type="button">R\\u00e9essayer</button></div>';
bar=r.querySelector(".b");txt=bar.querySelector("span");bar.querySelector("button").addEventListener("click",function(){check(true)});
document.documentElement.appendChild(host)}
function show(){mk();if(!bar)return;shown=true;bar.className="b s";txt.textContent="Triviae n\\u2019est pas connect\\u00e9 : le PC est \\u00e9teint, Triviae est ferm\\u00e9 ou le t\\u00e9l\\u00e9phone n\\u2019est plus sur le Wi-Fi. Reconnexion automatique\\u2026";bar.querySelector("button").hidden=false}
function hide(){if(!shown||!bar)return;shown=false;bar.className="b ok s";txt.textContent="Reconnect\\u00e9 \\u00e0 Triviae";bar.querySelector("button").hidden=true;setTimeout(function(){if(!shown&&bar)bar.className="b"},2000)}
function check(now){if(busy)return;busy=true;var ctl=window.AbortController?new AbortController():null,t=setTimeout(function(){if(ctl)ctl.abort()},4000);
fetch(location.origin+"/hub/ping",{cache:"no-store",signal:ctl?ctl.signal:undefined}).then(function(r){if(!r.ok)throw 0;fails=0;hide()}).catch(function(){fails++;if(now||fails>=2)show()}).then(function(){clearTimeout(t);busy=false})}
setInterval(function(){if(!document.hidden)check(false)},5000);
document.addEventListener("visibilitychange",function(){if(!document.hidden)check(false)});
addEventListener("online",function(){check(false)});addEventListener("offline",function(){check(true)});
})();`;
