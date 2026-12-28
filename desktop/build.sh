#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
app="$PWD/dist/Dispatch.app/Contents"
mkdir -p "$app/MacOS" "$app/Resources" .dispatch-build
export CARGO_TARGET_DIR="$PWD/.dispatch-build/target"
cargo build --locked --release --manifest-path desktop/terminal/Cargo.toml
cp "$CARGO_TARGET_DIR/release/dispatch-terminal" "$app/Resources/"
swiftc -module-name DispatchDesktop -module-cache-path "$PWD/.dispatch-build/modules" -target "$(uname -m)-apple-macos13.0" -O desktop/main.swift desktop/Profiles.swift desktop/ProfileRemoval.swift desktop/Dictation.swift -o "$app/MacOS/Dispatch"
node_modules/.bin/vite build --mode profile-panel
mkdir -p dist/panel
cp .dispatch-build/panel/panel.{js,css} dist/panel/
rm -rf "$app/Resources/Panel"
swift -module-cache-path "$PWD/.dispatch-build/modules" desktop/icon.swift docs/assets/dispatch-logo.svg "$app/Resources/Dispatch.icns"
cp desktop/Info.plist "$app/"
# Development bundle runs this checkout's service with the build-time Node.
# External symlinks fail strict bundle verification. Seal the same executable
# path into the generated plist so sandboxed tools still see the Node install.
if [ -L "$app/Resources/node" ]; then unlink "$app/Resources/node"; fi
plutil -insert CFBundleShortVersionString -string "$(node -p 'require("./package.json").version')" "$app/Info.plist"
if [ "${1:-}" != --release ]; then plutil -insert DispatchNodePath -string "$(node -p 'process.execPath')" "$app/Info.plist"; fi
# Bind the bundle ID, usage descriptions and resources in the development build.
codesign --force --sign - dist/Dispatch.app
codesign --verify --strict dist/Dispatch.app
touch dist/Dispatch.app
