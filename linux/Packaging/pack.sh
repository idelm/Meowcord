#!/usr/bin/env bash
# Package a clean self-contained linux-x64 publish. Never use a running host as input.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
client=$(realpath "$1")
base=$(realpath "$2")
out=$(mkdir -p "$3" && realpath "$3")
runtime=$(realpath "$4")
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
version=2.3.1
test -f "$client/Meowcord" && test -f "$client/Meowcord.dll"
test -f "$base/server/index.mjs" && test -f "$base/dist/index.html"
if find "$client" "$base" \( -type l -o -name data -o -name '*.sqlite*' -o -name 'credentials.json' -o -name '*.pem' -o -name 'hostname.txt' -o -name '.env*' -o -name '*.key' -o -name '*.log' -o -name 'uploads*' \) -print -quit | grep -q .; then
    echo "Refusing to package private data or symlinks" >&2
    exit 1
fi
verify() { echo "$1  $2" | sha256sum --check -; }
verify 617aa77314d57c8b8e4fae9c3f0b35af7b30d5529cb69e98f64f92510ed98a46 "$runtime"
verify 758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2 "$base/runtime/cloudflared"
verify 58d1e17ffe5109a7ae296caafcadfdbe6a7d176f0bc4ab01e12a689b0499d8bd "$base/runtime/cloudflared-LICENSE.txt"
test -s "$base/runtime/Node-LICENSE.txt"
test -s "$base/runtime/cloudflared-LICENSE.txt"

# The portable client and the installed application share the same payload.
app="$work/AppDir"
mkdir -p "$app/usr/lib/meowcord"
cp -r "$client/." "$app/usr/lib/meowcord/"
cp "$here/../NOTICES.txt" "$here/../../CREDITS.txt" "$here/../../ARTWORK.md" "$app/usr/lib/meowcord/"
mkdir -p "$app/usr/lib/meowcord/Media"
cp "$here/../Media/README.md" "$app/usr/lib/meowcord/Media/"
sed '/^!\[/d' "$here/../README.md" > "$app/usr/lib/meowcord/README.md"
chmod 755 "$app/usr/lib/meowcord/Meowcord"
cp "$here/Meowcord.desktop" "$app/"
cp "$here/../../public/meowcord.svg" "$app/"
ln -s meowcord.svg "$app/.DirIcon"
printf '%s\n' '#!/bin/sh' 'exec "$APPDIR/usr/lib/meowcord/Meowcord" "$@"' > "$app/AppRun"
chmod 755 "$app/AppRun"
cp "$here/AppImage-LICENSE" "$app/"
image="$out/Meowcord-x86_64.AppImage"
mksquashfs "$app" "$work/app.sqfs" -all-root -noappend -no-progress -comp gzip -b 256K -processors 2
cat "$runtime" "$work/app.sqfs" > "$image"
chmod 755 "$image"

deb="$work/deb"
mkdir -p "$deb"/{DEBIAN,usr/bin,usr/share/applications,usr/share/icons/hicolor/scalable/apps}
cp -r "$app/usr/lib" "$deb/usr/"
ln -s ../lib/meowcord/Meowcord "$deb/usr/bin/Meowcord"
cp "$app/Meowcord.desktop" "$deb/usr/share/applications/"
cp "$app/meowcord.svg" "$deb/usr/share/icons/hicolor/scalable/apps/"
cat > "$deb/DEBIAN/control" <<EOF
Package: meowcord
Version: $version
Architecture: amd64
Section: net
Priority: optional
Maintainer: idelm <idelm@users.noreply.github.com>
Homepage: https://github.com/idelm/Meowcord
Depends: libc6 (>= 2.35), libgcc-s1, libstdc++6, zlib1g, libssl3, libicu70 | libicu72 | libicu74 | libicu76 | libicu78, libx11-6, libice6, libsm6, libxrandr2, libxrender1, libxi6, libgl1, libxext6, libxfixes3, libxcursor1, libfontconfig1, libxkbcommon-x11-0, libsecret-tools, pulseaudio-utils, python3-gi, gir1.2-gstreamer-1.0, gstreamer1.0-plugins-base, gstreamer1.0-plugins-good, gstreamer1.0-pulseaudio, gstreamer1.0-libav, gstreamer1.0-pipewire, xdg-desktop-portal, x11-xserver-utils
Recommends: fonts-noto-color-emoji, xwayland, xdg-utils
Description: Native Meowcord client for chat, voice and video
 Connect to an existing Meowcord host with your account or private invitation.
EOF
dpkg-deb --root-owner-group -Zgzip --build "$deb" "$out/Meowcord-amd64.deb"

host="$work/Meowcord"
mkdir -p "$host/launcher"
cp -r "$app/usr/lib/meowcord/." "$host/"
cp -r "$base"/{server,dist,runtime} "$host/"
cp "$base/launcher/"{run,link-check}.mjs "$host/launcher/"
cp "$here/../../README.md" "$host/HOSTING.md"
chmod 755 "$host/runtime/node" "$host/runtime/cloudflared"
"$host/Meowcord" --check-connector
tar --owner=0 --group=0 --numeric-owner -C "$work" -czf "$out/Meowcord-Host-Linux-x64.tar.gz" Meowcord
(cd "$out" && sha256sum Meowcord-x86_64.AppImage Meowcord-amd64.deb Meowcord-Host-Linux-x64.tar.gz > SHA256SUMS-linux.txt)
