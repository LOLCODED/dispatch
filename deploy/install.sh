#!/bin/sh
# Installs dispatch, which then updates itself. For the app on this computer:
#   curl -fsSL https://github.com/LOLCODED/dispatch/releases/latest/download/install.sh | sh
# For a server, add: -s -- --server
# To remove the app, add: -s -- --uninstall
set -eu

remove() {
  current=${DISPATCH_APP_INSTALL:-$HOME/.local/share/dispatch-app}/current
  [ -x "$current/node" ] || { echo "dispatch is not installed for this account." >&2; exit 1; }
  [ -f "$current/src/updates/uninstall.mjs" ] || { echo "This version cannot remove itself yet. Open dispatch, update it, then run this again." >&2; exit 1; }
  exec "$current/node" "$current/bin/setup.mjs" "$@"
}

install() {
# A terminal opened with Rosetta calls an Apple silicon Mac an Intel one.
machine=$(uname -m)
[ "$(uname -s)" = Darwin ] && [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ] && machine=arm64
case "$(uname -s)-$machine" in
  Linux-x86_64) platform=linux-x64 ;;
  Darwin-arm64) platform=darwin-arm64 ;;
  *) echo "This installer is for Macs with Apple silicon and for 64-bit Linux on Intel or AMD. See docs/DESKTOP.md for others." >&2; exit 1 ;;
esac
[ "$platform" != linux-x64 ] || [ -e /lib64/ld-linux-x86-64.so.2 ] || { echo "dispatch needs glibc in its usual place, which this system does not have. Alpine and NixOS are not supported." >&2; exit 1; }
if command -v sha256sum >/dev/null; then matches() { sha256sum -c - >/dev/null; }; else matches() { shasum -a 256 -c - >/dev/null; }; fi
for tool in curl tar git; do command -v "$tool" >/dev/null || { echo "Install $tool first." >&2; exit 1; }; done
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
channel=preview
case $channel in stable) path=latest/download ;; *) path=download/$channel ;; esac
feed=https://github.com/LOLCODED/dispatch/releases/$path
node=$(command -v node || true)
if [ -z "$node" ] || ! "$node" -e 'process.exit(process.versions.node.split(".")[0] >= 24 ? 0 : 1)'; then
  echo "Getting Node.js…"
  name=$(curl -fsSL https://nodejs.org/dist/latest-v24.x/SHASUMS256.txt | tee "$work/sums" | sed -n 's/.*  \(node-v[0-9.]*-'"$platform"'\.tar\.gz\)$/\1/p')
  curl -fsSL -o "$work/$name" "https://nodejs.org/dist/latest-v24.x/$name"
  (cd "$work" && grep "  $name\$" sums | matches && mkdir node && tar -xzf "$name" -C node --strip-components=1)
  node=$work/node/bin/node
fi
file=$(curl -fsSL "$feed/release.json" | "$node" -e 'let t="";process.stdin.on("data",c=>t+=c).on("end",()=>{const a=JSON.parse(Buffer.from(JSON.parse(t).manifest,"base64")).platforms[process.argv[1]]?.app;if(a)console.log(a.sha256+"  "+a.file)})' "$platform")
[ -n "$file" ] || { echo "The newest version has no download for this kind of computer yet. Try again in half an hour." >&2; exit 1; }
echo "Getting dispatch…"
curl -fsSL -o "$work/${file#*  }" "$feed/${file#*  }"
(cd "$work" && echo "$file" | matches && mkdir app && tar -xzf "${file#*  }" -C app --strip-components=1)
"$node" "$work/app/bin/setup.mjs" --channel "$channel" "$@"
}

# Called on the last line, so a download that breaks off halfway runs nothing.
case " $* " in *" --uninstall "*) remove "$@" ;; *) install "$@" ;; esac
