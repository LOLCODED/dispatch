#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
app="$PWD/dist/Dispatch.app/Contents"
mkdir -p "$app/MacOS" "$app/Resources" .dispatch-build
export CARGO_TARGET_DIR="$PWD/.dispatch-build/target"
cargo build --locked --release --manifest-path desktop/terminal/Cargo.toml
cp "$CARGO_TARGET_DIR/release/dispatch-terminal" "$app/Resources/"
node_modules/.bin/vite build --mode profile-panel
mkdir -p "$app/Resources/Panel"
cp .dispatch-build/panel/panel.{js,css} "$app/Resources/Panel/"
swift -module-cache-path "$PWD/.dispatch-build/modules" desktop/icon.swift docs/assets/dispatch-logo.svg "$app/Resources/Dispatch.icns"
cp desktop/Info.plist "$app/"
# Development bundle runs this checkout's service with the build-time Node.
ln -sfn "$(node -p 'process.execPath')" "$app/Resources/node"
swiftc -module-name DispatchDesktop -module-cache-path "$PWD/.dispatch-build/modules" -O desktop/main.swift desktop/Profiles.swift desktop/Dictation.swift -o "$app/MacOS/Dispatch"
touch dist/Dispatch.app
