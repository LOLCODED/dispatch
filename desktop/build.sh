#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
app="$PWD/dist/Dispatch.app/Contents"
mkdir -p "$app/MacOS" "$app/Resources" .dispatch-build
export CARGO_TARGET_DIR="$PWD/.dispatch-build/target"
# A release runs on both kinds of Mac. A checkout only needs its own.
if [ "${1:-}" = --release ]; then archs="arm64 x86_64"; else archs=$(uname -m); fi
parts=.dispatch-build/mac
mkdir -p "$parts"
shells=() terminals=()
for arch in $archs; do
  rust=${arch/arm64/aarch64}-apple-darwin
  if [ "${1:-}" = --release ]; then rustup target add "$rust"; fi
  cargo build --locked --release --target "$rust" --manifest-path desktop/terminal/Cargo.toml
  terminals+=("$CARGO_TARGET_DIR/$rust/release/dispatch-terminal")
  swiftc -module-name DispatchDesktop -module-cache-path "$PWD/.dispatch-build/modules" -target "$arch-apple-macos13.0" -O desktop/main.swift desktop/Profiles.swift desktop/ProfileRemoval.swift desktop/Dictation.swift -o "$parts/Dispatch-$arch"
  shells+=("$parts/Dispatch-$arch")
done
lipo -create "${terminals[@]}" -output "$app/Resources/dispatch-terminal"
lipo -create "${shells[@]}" -output "$app/MacOS/Dispatch"
node_modules/.bin/vite build --mode profile-panel
mkdir -p "$app/Resources/Panel"
cp .dispatch-build/panel/panel.{js,css} "$app/Resources/Panel/"
swift -module-cache-path "$PWD/.dispatch-build/modules" desktop/icon.swift docs/assets/dispatch-logo.svg "$app/Resources/Dispatch.icns"
cp desktop/Info.plist "$app/"
# Development bundle runs this checkout's service with the build-time Node.
# External symlinks fail strict bundle verification. Seal the same executable
# path into the generated plist so sandboxed tools still see the Node install.
if [ -L "$app/Resources/node" ]; then unlink "$app/Resources/node"; fi
plutil -insert CFBundleShortVersionString -string "$(node -p 'require("./package.json").version')" "$app/Info.plist"
plutil -insert DispatchNodePath -string "$(node -p 'process.execPath')" "$app/Info.plist"
# Bind the bundle ID, usage descriptions and resources in the development build.
codesign --force --sign - dist/Dispatch.app
codesign --verify --strict dist/Dispatch.app
touch dist/Dispatch.app
