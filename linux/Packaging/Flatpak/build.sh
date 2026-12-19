#!/usr/bin/env bash
# Export a desktop client from a clean, self-contained .NET 8 linux-x64 publish.
set -euo pipefail
if [[ $# != 2 ]]; then
    echo "Usage: $0 CLIENT_PUBLISH_DIR OUTPUT_DIR" >&2
    exit 2
fi
here=$(cd "$(dirname "$0")" && pwd)
client=$(realpath "$1")
output=$(mkdir -p "$2" && realpath "$2")
app=io.github.idelm.Meowcord
runtime=org.gnome.Platform
branch=50
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
build=$work/build
bundle=Meowcord-x86_64.flatpak

# No native compilation takes place during packaging. Use the installed
# platform itself to stage the files without downloading the development SDK.
flatpak build-init --arch=x86_64 "$build" "$app" "$runtime" "$runtime" "$branch"
files=$build/files
mkdir -p "$files"/{bin,lib/meowcord,share/applications,share/doc/meowcord,share/icons/hicolor/256x256/apps}

# Use the deployment manifest as an allowlist. In particular, never collect a
# host folder recursively: it may contain chats, keys, a tunnel and user data.
python3 -I - "$client" "$files/lib/meowcord" <<'PY'
import json
from pathlib import Path
import re
import shutil
import sys

source, dest = map(Path, sys.argv[1:])
manifest = source / "Meowcord.deps.json"
if not manifest.is_file() or manifest.is_symlink():
    sys.exit("Expected a clean publish directory")
deps = json.loads(manifest.read_text(encoding="utf-8-sig"))
target = deps["runtimeTarget"]["name"]
if not target.endswith("/linux-x64"):
    sys.exit("Expected a self-contained linux-x64 build")
names = {"Meowcord", "Meowcord.runtimeconfig.json", "Meowcord.deps.json"}
for item in deps["targets"][target].values():
    for group in ("runtime", "native"):
        for asset in item.get(group, {}):
            name = Path(asset).name
            if name != "createdump" and not re.fullmatch(r"[A-Za-z0-9_+.-]+\.(dll|so)", name):
                sys.exit("Unexpected asset " + name)
            names.add(name)
if not {"Meowcord.dll", "libcoreclr.so", "libSkiaSharp.so"}.issubset(names):
    sys.exit("Incomplete desktop publish")
for name in sorted(names):
    file = source / name
    if not file.is_file() or file.is_symlink():
        sys.exit("Missing or linked asset " + name)
    shutil.copyfile(file, dest / name)
    (dest / name).chmod(0o755 if name in ("Meowcord", "createdump") else 0o644)
PY
ln -s ../lib/meowcord/Meowcord "$files/bin/Meowcord"
sed "s/^Icon=.*/Icon=$app/" "$here/../Meowcord.desktop" > "$files/share/applications/$app.desktop"
# Use the existing 256px PNG inside the desktop icon. This works on headless
# builders even when the optional SVG loader for gdk-pixbuf isn't installed.
python3 -I - "$here/../../../launcher/Meowcord.ico" "$files/share/icons/hicolor/256x256/apps/$app.png" <<'PY'
from pathlib import Path
import struct
import sys

icon = Path(sys.argv[1]).read_bytes()
for index in range(struct.unpack_from("<H", icon, 4)[0]):
    w, h, size, start = struct.unpack_from("<BB6xII", icon, 6 + 16 * index)
    if w == h == 0 and icon[start:start + 8] == b"\x89PNG\r\n\x1a\n":
        Path(sys.argv[2]).write_bytes(icon[start:start + size])
        break
else:
    sys.exit("Missing 256px PNG in Meowcord.ico")
PY
install -m644 "$here/../../NOTICES.txt" "$here/README.md" "$files/share/doc/meowcord/"
install -m644 "$here/../../../CREDITS.txt" "$here/../../../ARTWORK.md" "$files/share/doc/meowcord/"

# Avalonia 11 uses X11 or XWayland. Screen and camera access use desktop
# portals, as do file selection and libsecret's app-scoped key storage.
flatpak build-finish --command=Meowcord \
    --share=network --share=ipc --socket=x11 --socket=pulseaudio "$build"
flatpak build-export --arch=x86_64 "$work/repo" "$build" stable
flatpak build-bundle --arch=x86_64 \
    --runtime-repo=https://dl.flathub.org/repo/flathub.flatpakrepo \
    "$work/repo" "$work/$bundle" "$app" stable
install -m644 "$work/$bundle" "$output/$bundle"
(cd "$output" && sha256sum "$bundle")
