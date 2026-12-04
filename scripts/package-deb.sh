#!/usr/bin/env bash
# Fabrique le paquet Ubuntu / Debian : build/dist/triviae_<version>_amd64.deb
# Installation : double-clic dans « Logiciels » (ou sudo apt install ./triviae_*.deb). Node.js est inclus.
set -euo pipefail
cd "$(dirname "$0")/.."
VERSION=${VERSION:-$(node -p "require('./hub/package.json').version")}
VERSION=${VERSION#v}
REV=${REV:-$(date +%y%m%d%H%M)}   # révision : chaque fabrication peut s'installer par-dessus la précédente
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
for s in 48 64 128 192 256 512; do
  mkdir -p "$PKG/usr/share/icons/hicolor/${s}x${s}/apps"
  python3 - "$s" "$PKG/usr/share/icons/hicolor/${s}x${s}/apps/triviae.png" <<'EOPY'
import sys
from PIL import Image
n=int(sys.argv[1]); Image.open("hub/assets/icon-512.png").convert("RGBA").resize((n,n),Image.LANCZOS).save(sys.argv[2])
EOPY
done
mkdir -p "$PKG/usr/share/icons/hicolor/scalable/apps" "$PKG/usr/share/metainfo" "$PKG/usr/share/pixmaps"
cp hub/assets/icon.svg "$PKG/usr/share/icons/hicolor/scalable/apps/triviae.svg"
cp hub/assets/icon-192.png "$PKG/usr/share/pixmaps/triviae.png"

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
Keywords=triviae;applications;apps;hub;nextjs;nuxt;
StartupNotify=false
StartupWMClass=triviae
Actions=Uninstall;

[Desktop Action Uninstall]
Name=Désinstaller Triviae
Exec=pkexec apt-get remove -y triviae
Icon=edit-delete
EOS
cat > "$PKG/usr/share/metainfo/triviae.metainfo.xml" <<EOS
<?xml version="1.0" encoding="UTF-8"?>
<component type="desktop-application">
  <id>triviae</id>
  <name>Triviae</name>
  <summary>Vos applications, sur le PC et sur le téléphone</summary>
  <metadata_license>CC0-1.0</metadata_license>
  <project_license>LicenseRef-proprietary</project_license>
  <description>
    <p>Triviae fait tourner vos applications web (Next.js, Nuxt) sur cet ordinateur et les rend utilisables depuis le téléphone par le Wi-Fi de la maison.</p>
  </description>
  <launchable type="desktop-id">triviae.desktop</launchable>
  <provides><binary>triviae</binary></provides>
  <categories><category>Utility</category></categories>
  <content_rating type="oars-1.1"/>
  <releases><release version="$VERSION" date="$(date +%F)"/></releases>
</component>
EOS

SIZE=$(du -sk "$PKG" | cut -f1)
cat > "$PKG/DEBIAN/control" <<EOS
Package: triviae
Version: $VERSION-$REV
Section: web
Priority: optional
Architecture: amd64
Depends: xdg-utils
Recommends: policykit-1 | polkitd
Installed-Size: $SIZE
Maintainer: Triviae <noreply@example.invalid>
Description: Triviae - vos applications sur le PC et sur le téléphone
 Fait tourner vos applications web (Next.js, Nuxt) sur cet ordinateur et les
 rend utilisables depuis le téléphone par le Wi-Fi de la maison.
 Node.js est inclus : rien d'autre à installer.
EOS
cat > "$PKG/DEBIAN/postinst" <<'EOS'
#!/bin/sh
# Menu et recherche (touche Super) : rafraîchit les caches pour que Triviae apparaisse tout de suite
if [ "$1" = "configure" ]; then
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database -q /usr/share/applications || true
  command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true
fi
exit 0
EOS
cat > "$PKG/DEBIAN/postrm" <<'EOS'
#!/bin/sh
case "$1" in remove|purge)
  command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database -q /usr/share/applications || true
  command -v gtk-update-icon-cache >/dev/null 2>&1 && gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true ;;
esac
exit 0
EOS
chmod 755 "$PKG/DEBIAN/postinst" "$PKG/DEBIAN/postrm"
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
