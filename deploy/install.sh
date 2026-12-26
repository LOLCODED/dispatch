#!/bin/sh
# Installs dispatch, which then updates itself. For the app on this computer:
#   curl -fsSL https://github.com/LOLCODED/dispatch/releases/download/preview/install.sh | sh
# For a server, add: -s -- --server
set -eu
[ "$(uname -s)-$(uname -m)" = Linux-x86_64 ] || { echo "This installer is for 64-bit Linux on Intel or AMD. See docs/DESKTOP.md for others." >&2; exit 1; }
for tool in curl tar git; do command -v "$tool" >/dev/null || { echo "Install $tool first." >&2; exit 1; }; done
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
feed=https://github.com/LOLCODED/dispatch/releases/download/preview
node=$(command -v node || true)
if [ -z "$node" ] || ! "$node" -e 'process.exit(process.versions.node.split(".")[0] >= 24 ? 0 : 1)'; then
  echo "Getting Node.js…"
  name=$(curl -fsSL https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt | tee "$work/sums" | sed -n 's/.*  \(node-v[0-9.]*-linux-x64\.tar\.gz\)$/\1/p')
  curl -fsSL -o "$work/$name" "https://nodejs.org/dist/latest-v24.x/$name"
  (cd "$work" && grep "  $name\$" sums | sha256sum -c - >/dev/null && mkdir node && tar -xzf "$name" -C node --strip-components=1)
  node=$work/node/bin/node
fi
file=$(curl -fsSL "$feed/release.json" | "$node" -e 'let t="";process.stdin.on("data",c=>t+=c).on("end",()=>{const a=JSON.parse(Buffer.from(JSON.parse(t).manifest,"base64")).platforms["linux-x64"].app;console.log(a.sha256+"  "+a.file)})')
echo "Getting dispatch…"
curl -fsSL -o "$work/${file#*  }" "$feed/${file#*  }"
(cd "$work" && echo "$file" | sha256sum -c - >/dev/null && mkdir app && tar -xzf "${file#*  }" -C app --strip-components=1)
"$node" "$work/app/bin/setup.mjs" "$@"
