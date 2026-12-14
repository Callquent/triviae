# Triviae — sources

Hub Node qui héberge plusieurs applications Next.js ou Nuxt sur un PC (Windows ou Ubuntu) et les rend utilisables depuis le téléphone.

## Ce que reçoivent les utilisateurs

- **Windows** : `Triviae-Setup.exe` (installeur Inno Setup, `tools/windows/triviae.iss`) : installation dans le profil de
  l'utilisateur, sans mot de passe administrateur, raccourcis Menu Démarrer et Bureau, démarrage avec Windows en option,
  désinstallation par « Applications et fonctionnalités ». `Triviae.exe` n'ouvre aucune fenêtre noire (sous-système
  fenêtré, `hub/make-gui.py`) ; une icône de zone de notification (`hub/src/tray.js`) permet d'ouvrir et de quitter.
  Fabriqué par GitHub Actions (job `installeur`, il faut Windows).
- **Ubuntu / Debian** : `triviae_<version>_amd64.deb` (`scripts/package-deb.sh`) : Node inclus, entrée de menu, icône ;
  les applications ajoutées vont dans `~/.local/share/Triviae/apps` (le programme est en lecture seule dans `/opt`).
- Archives `Triviae-complet.zip`, `Triviae.zip` et `Triviae-ubuntu.tar.gz` : versions sans installation.

## Sécurité

- Réseau : Triviae n'écoute que sur le réseau local ; les pages d'administration (réglages, import, journal…) ne répondent qu'au PC lui-même.
- **Code d'accès** (Réglages > Sécurité, `hub/src/auth.js`) : s'il est défini, les autres appareils le saisissent une fois (session 90 jours, cookie
  HttpOnly signé). Le code est stocké sous forme d'empreinte scrypt, les essais sont limités. Le PC (localhost) n'est jamais bloqué.
- HTTPS local facultatif (certificat installable sur le téléphone) : chiffre le trafic sur le Wi-Fi.
- Chiffrement des données au repos : à confier au système (BitLocker sous Windows, chiffrement du disque à l'installation d'Ubuntu).

## Structure

- `hub/` : le code du hub
  - `src/` : serveur (passerelle, supervision des applications, import/compilation, pages, synchronisation, HTTPS local…)
  - `assets/` : icônes
  - `watchdog.js` : chargé dans chaque application (arrêt avec le hub, alias de modules)
  - `launcher-sea.js`, `sea-config.json`, `strip-signature.py` : fabrication de `Triviae.exe`
- `tools/` : fichiers copiés dans les paquets
  - `commun/` : `preparer-application.mjs`, `AJOUTER-UNE-APPLICATION.pdf`
  - `windows/` : lanceurs `.bat`, `telecharger-node.ps1`, LISEZMOI Windows
  - `linux/` : `triviae.sh`, `telecharger-node.sh`, LISEZMOI Ubuntu
- `scripts/` : fabrication
  - `assemble.sh <sortie> <linux|win> [node]` : assemble le dossier de l'application (hub empaqueté)
  - `package-win.sh` : `build/dist/Triviae-complet.zip` et `build/dist/Triviae.zip`
  - `package-linux.sh` : `build/dist/Triviae-ubuntu.tar.gz`
  - `package-deb.sh` : `build/dist/triviae_<version>_amd64.deb`
  - `package-all.sh` : tous les paquets
  - `make-exe.sh` : exécutable de démarrage
- `build/` : tout ce qui est généré (ignoré par git) — `dist/` (paquets), `cache/` (Node pour Windows), `dist-linux/` (dossier d'essai)

## Développer

    cd hub && npm install
    scripts/assemble.sh build/dist-linux linux
    MA_NO_BROWSER=1 MA_DATA=/tmp/ma HUB_PORT=8080 node build/dist-linux/hub/hub.js

Variables utiles : `MA_DATA` (dossier des données), `HUB_PORT`, `MA_NO_BROWSER=1`.
Les applications installées se placent dans `apps/<nom>/` du dossier assemblé (rien n'est livré par défaut).

## Guide « Ajouter une application »

Source : `tools/commun/guide-ajouter-application.html`. Le PDF livré dans les paquets (`AJOUTER-UNE-APPLICATION.pdf`) s'en génère avec Chromium :

    NODE_PATH=$(npm root -g) node scripts/make-guide.cjs

## Publication sur GitHub

- `git tag v1.0.0 && git push --tags` : le workflow `.github/workflows/paquets.yml` fabrique `Triviae.zip`, `Triviae-complet.zip` et `Triviae-ubuntu.tar.gz` et les joint à une Release.
- Les paquets ne sont jamais versionnés dans le dépôt (`build/` et `*.zip` sont ignorés).
- Aucune licence n'est fournie : à ajouter (fichier `LICENSE`) avant de rendre le dépôt public.

## Notifications

Triviae centralise les notifications du téléphone (Web Push) : clés, appareils et réglages dans `DATA/notifications.json`, page téléphone `/notifications`, réglages dans Réglages > Notifications. Une application expose `GET /api/digest` (`{title, body}` ou `{}`) pour son résumé quotidien, ou appelle `POST /hub/notify` (PC local uniquement) pour une notification immédiate.
