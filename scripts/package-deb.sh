#!/usr/bin/env bash
# Fabrique le paquet Ubuntu / Debian : build/dist/triviae_<version>_amd64.deb
# Installation : double-clic dans « Logiciels » (ou sudo apt install ./triviae_*.deb). Node.js est inclus.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=${VERSION:-$(node -p "require('./hub/package.json').version")}
VERSION=${VERSION#v}
NODE_VER=22.23.4
mkdir -p build/cache
NODE_BIN=build/cache/pkglinux/package/bin/node
[ -f "$NODE_BIN" ] || { (cd build/cache && npm pack node-linux-x64@$NODE_VER >/dev/null && rm -rf pkglinux && mkdir pkglinux && tar -xzf node-linux-x64-$NODE_VER.tgz -C pkglinux); }

PKG=build/dist/deb/triviae_${VERSION}_amd64
rm -rf build/dist/deb; mkdir -p "$PKG/DEBIAN" "$PKG/usr/bin" "$PKG/usr/share/applications" "$PKG/usr/share/doc/triviae"
bash scripts/assemble.sh "$PKG/opt/triviae" linux "$NODE_BIN"
rmdir "$PKG/opt/triviae/apps" 2>/dev/null || true   # les applications vont dans ~/.local/share/Triviae/apps (voir config.js)
mkdir -p "$PKG/opt/triviae/outils"
cp tools/commun/preparer-application.mjs "$PKG/opt/triviae/outils/"
cp tools/commun/AJOUTER-UNE-APPLICATION.pdf "$PKG/usr/share/doc/triviae/"
for s in 192 512; do
  mkdir -p "$PKG/usr/share/icons/hicolor/${s}x${s}/apps"
  cp hub/assets/icon-$s.png "$PKG/usr/share/icons/hicolor/${s}x${s}/apps/triviae.png"
done

cat > "$PKG/usr/bin/triviae" <<'EOS'
#!/bin/sh
# Lanceur de Triviae (paquet .deb)
export MA_PACKAGED=1
export MA_LAUNCHER=/usr/bin/triviae
exec /opt/triviae/runtime/node /opt/triviae/hub/hub.js "$@"
EOS

cat > "$PKG/usr/share/applications/triviae.desktop" <<'EOS'
[Desktop Entry]
Type=Application
Name=Triviae
GenericName=Vos applications
Comment=Vos applications, sur le PC et sur le téléphone
Exec=/usr/bin/triviae
Icon=triviae
Terminal=false
Categories=Utility;Network;
StartupNotify=false
EOS

SIZE=$(du -sk "$PKG" | cut -f1)
cat > "$PKG/DEBIAN/control" <<EOS
Package: triviae
Version: $VERSION
Section: web
Priority: optional
Architecture: amd64
Depends: xdg-utils
Installed-Size: $SIZE
Maintainer: Triviae <noreply@example.invalid>
Description: Triviae - vos applications sur le PC et sur le téléphone
 Fait tourner vos applications web (Next.js, Nuxt) sur cet ordinateur et les
 rend utilisables depuis le téléphone par le Wi-Fi de la maison.
 Node.js est inclus : rien d'autre à installer.
EOS
cat > "$PKG/DEBIAN/prerm" <<'EOS'
#!/bin/sh
# Arrête Triviae avant une mise à jour ou une désinstallation
case "$1" in remove|upgrade) pkill -f /opt/triviae/hub/hub.js 2>/dev/null || true ;; esac
exit 0
EOS
chmod 755 "$PKG/DEBIAN/prerm" "$PKG/usr/bin/triviae" "$PKG/opt/triviae/runtime/node"
find "$PKG" -type d -exec chmod 755 {} +
find "$PKG/opt" "$PKG/usr/share" -type f ! -path "*/runtime/node" -exec chmod 644 {} +
dpkg-deb --root-owner-group -Zxz -b "$PKG" "build/dist/triviae_${VERSION}_amd64.deb" >/dev/null
ls -la build/dist/*.deb | awk '{printf "%.1f Mo  %s\n", $5/1048576, $9}'
