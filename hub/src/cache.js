// Cache de téléchargement de npm (toolchain/npm-cache) : il ne sert qu'à accélérer une prochaine compilation et peut être
// supprimé sans risque (les paquets seront simplement re-téléchargés). Il est vidé tout seul au-delà de MAX.
const fs = require("fs");
const path = require("path");
const { DATA } = require("./config");

const DIR = path.join(DATA, "toolchain", "npm-cache");
const MAX = Number(process.env.MA_CACHE_MAX) || 1024 * 1024 * 1024; // 1 Go

/** Taille du dossier (parcours asynchrone, sans bloquer le hub). */
async function size(dir = DIR, stopAt = Infinity) {
  let total = 0;
  const stack = [dir];
  let n = 0;
  while (stack.length) {
    const d = stack.pop();
    let entries;
    try {
      entries = await fs.promises.readdir(d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) stack.push(f);
      else if (e.isFile()) {
        try {
          total += (await fs.promises.stat(f)).size;
        } catch {}
        if (total > stopAt) return total;
      }
      if (++n % 2000 === 0) await new Promise((r) => setImmediate(r));
    }
  }
  return total;
}

async function clear() {
  const before = await size();
  await fs.promises.rm(DIR, { recursive: true, force: true, maxRetries: 3 });
  return before;
}

/** Vide le cache s'il dépasse MAX. Ne lève jamais d'erreur. */
async function prune() {
  try {
    if (!fs.existsSync(DIR)) return;
    if ((await size(DIR, MAX)) > MAX) await clear();
  } catch {}
}

module.exports = { size, clear, prune, DIR, MAX };
