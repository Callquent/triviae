# Triviae

**Vos applications Next.js et Nuxt, hébergées sur votre PC et utilisables depuis votre téléphone.**

Triviae est un hub Node pour Windows et Ubuntu : il installe vos applications, les démarre, les surveille et les rend accessibles sur le réseau local.

![Page d’accueil de Triviae avec quatre applications en ligne](docs/captures/accueil.png)

*Les captures montrent des applications de démonstration et une adresse réseau d’exemple.*

## Sommaire

- [Fonctionnalités](#fonctionnalités)
- [Installation](#installation)
- [Utilisation](#utilisation)
- [Sécurité](#sécurité)
- [Développement](#développement)

## Fonctionnalités

- **Import d’un `.zip`** : projet Next.js ou Nuxt, fichiers en vrac ou application déjà compilée.
- **Accès depuis le téléphone** par QR code, avec une copie utilisable sans le PC.
- **Liens entre applications** qui échangent des données.
- **Synchronisation** des données entre Windows et Ubuntu, ou entre plusieurs PC.
- **Notifications** sur le téléphone (Web Push).
- **Prisma + SQLite** : base créée dans le dossier de données et complétée au démarrage.

## Installation

| Système | Fichier | À savoir |
| --- | --- | --- |
| Windows | `Triviae-Setup.exe` | Sans mot de passe administrateur. Raccourcis Menu Démarrer et Bureau, démarrage avec Windows en option. |
| Ubuntu / Debian | `triviae_<version>_amd64.deb` | Node inclus, entrée de menu et icône. |
| Sans installation | `Triviae.zip`, `Triviae-complet.zip`, `Triviae-ubuntu.tar.gz` | Décompresser puis lancer. |

Sous Windows, l’icône de la zone de notification permet d’ouvrir et de quitter Triviae, qui n’affiche aucune fenêtre noire. Sous Linux avec le paquet `.deb`, les applications ajoutées vont dans `~/.local/share/Triviae/apps` (le programme est en lecture seule dans `/opt`).

## Utilisation

### 1. Ajouter une application

Cliquez sur **Ajouter**, déposez le `.zip`, vérifiez, puis installez. Une connexion Internet est nécessaire lorsqu’il faut compiler le projet.

![Écran d’import d’une application](docs/captures/import.png)

Le guide détaillé est livré dans les paquets : `AJOUTER-UNE-APPLICATION.pdf`.

### 2. Ouvrir sur le téléphone

Connectez le téléphone au même Wi-Fi que le PC, cliquez sur **Téléphone**, puis scannez le QR code.

![QR code pour ouvrir Triviae sur le téléphone](docs/captures/qr.png)

<p align="center">
  <img src="docs/captures/tel-accueil.png" width="300" alt="Triviae affiché sur un téléphone">
</p>

### 3. Relier les applications

La page **Liens** montre quelles applications échangent des données. Ici, l’agenda rassemble les dates des trois autres.

![Schéma des liens entre applications](docs/captures/liens.png)

### 4. Synchroniser les données

Sur un PC à double démarrage, choisissez un dossier de données commun à Windows et Ubuntu. Entre plusieurs PC, utilisez l’onglet **Plusieurs PC**.

![Page de synchronisation](docs/captures/synchro.png)

### 5. Régler Triviae

Démarrage automatique, couleur, applications, notifications, code d’accès et téléphone. Les réglages ne sont visibles que depuis le PC.

![Page des réglages](docs/captures/reglages.png)

## Sécurité

- **Réseau local uniquement.** Les pages d’administration (réglages, import, journal…) ne répondent qu’au PC.
- **Code d’accès** facultatif (*Réglages > Sécurité*) : saisi une fois par appareil (session de 90 jours, cookie `HttpOnly` signé), stocké sous forme d’empreinte scrypt, essais limités. Le PC n’est jamais bloqué.
- **HTTPS local** facultatif, avec un certificat à installer sur le téléphone. Il est nécessaire pour les notifications.
- **Données au repos** : leur chiffrement est à confier au système (BitLocker, chiffrement du disque sous Ubuntu).

## Développement

```bash
(cd hub && npm install)
scripts/assemble.sh build/dist-linux linux
MA_NO_BROWSER=1 MA_DATA=/tmp/ma HUB_PORT=8080 node build/dist-linux/hub/hub.js
```

| Variable | Rôle |
| --- | --- |
| `MA_DATA` | Dossier des données |
| `HUB_PORT` | Port du hub |
| `MA_NO_BROWSER=1` | Ne pas ouvrir le navigateur |

Les applications installées se placent dans `apps/<nom>/` du dossier assemblé. Aucune n’est livrée par défaut.

### Intégrer une application

| Besoin | Contrat |
| --- | --- |
| Déclarer des liens | `links` dans `app.json`, ou `GET /api/links` |
| Résumé quotidien | `GET /api/digest` renvoie `{title, body}` ou `{}` |
| Notification immédiate | `POST /hub/notify` (PC local uniquement) |

Les clés, appareils et réglages des notifications sont dans `DATA/notifications.json`.

### Structure du dépôt

```text
hub/
  src/          serveur : passerelle, supervision, import, pages, synchronisation, HTTPS
  assets/       icônes
  watchdog.js   chargé dans chaque application (arrêt avec le hub, alias de modules)
  launcher-sea.js, sea-config.json, strip-signature.py   fabrication de Triviae.exe
tools/          fichiers copiés dans les paquets (commun, windows, linux)
scripts/        fabrication des paquets
docs/captures/  images de ce README
build/          fichiers générés, ignorés par git
```

### Fabriquer les paquets

| Script | Résultat (dans `build/dist/`) |
| --- | --- |
| `package-win.sh` | `Triviae.zip`, `Triviae-complet.zip` |
| `package-linux.sh` | `Triviae-ubuntu.tar.gz` |
| `package-deb.sh` | `triviae_<version>_amd64.deb` |
| `package-all.sh` | Tous les paquets ci-dessus |

`assemble.sh <sortie> <linux|win> [node]` assemble le dossier de l’application et `make-exe.sh` fabrique l’exécutable de démarrage. `Triviae-Setup.exe` est fabriqué par GitHub Actions, car il faut Windows.

Le guide PDF se régénère depuis `tools/commun/guide-ajouter-application.html` (Chromium requis) :

```bash
NODE_PATH=$(npm root -g) node scripts/make-guide.cjs
```
