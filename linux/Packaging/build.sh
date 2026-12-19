#!/usr/bin/env bash
# Run from a clean checkout on Linux x86_64 with .NET 8, Node 24 and npm.
set -euo pipefail
cd "$(dirname "$0")/../.."
out=$(realpath -m "${1:-release/linux}")
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
host="$work/web"
mkdir -p "$host/runtime" "$host/launcher"
fetch() {
    local url=$1 expected=$2 file=$3
    curl -fLSs --retry 3 "$url" -o "$file"
    echo "$expected  $file" | sha256sum --check -
}
nodever=v24.22.1
node="node-$nodever-linux-x64"
fetch "https://nodejs.org/dist/$nodever/$node.tar.xz" \
    6c172a9ab6718f7b801fb5a7bd486af2ee5e32758086a04b84fcce2aa77095e6 "$work/node.tar.xz"
tar -xJf "$work/node.tar.xz" -C "$work" "$node/bin/node" "$node/LICENSE"
cp "$work/$node/bin/node" "$host/runtime/"
cp "$work/$node/LICENSE" "$host/runtime/Node-LICENSE.txt"
fetch 'https://github.com/cloudflare/cloudflared/releases/download/2026.12.2/cloudflared-linux-amd64' \
    758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2 "$host/runtime/cloudflared"
fetch https://raw.githubusercontent.com/cloudflare/cloudflared/2026.12.2/LICENSE \
    58d1e17ffe5109a7ae296caafcadfdbe6a7d176f0bc4ab01e12a689b0499d8bd "$host/runtime/cloudflared-LICENSE.txt"
if [ -n "${APPIMAGE_RUNTIME:-}" ]; then
    cp "$APPIMAGE_RUNTIME" "$work/runtime"
else
    fetch 'https://github.com/AppImage/type2-runtime/releases/download/continuous/runtime-x86_64' \
      617aa77314d57c8b8e4fae9c3f0b35af7b30d5529cb69e98f64f92510ed98a46 "$work/runtime"
fi
cp launcher/{run,link-check}.mjs "$host/launcher/"
npm ci
npm run build -- --outDir "$host/dist"
node scripts/bundle.mjs "$host"
dotnet publish linux/Meowcord.Linux.csproj -r linux-x64 -c Release --self-contained true -o "$work/client"
bash linux/Packaging/pack.sh "$work/client" "$host" "$out" "$work/runtime"
