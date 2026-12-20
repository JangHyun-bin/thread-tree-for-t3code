#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")"
runtime=$1
destination=$2
icon=${3:-}
if [[ $(uname -s) != Darwin || ! -x "$runtime/Contents/MacOS/Electron" ]]; then
  echo "Supply the Electron.app runtime from the desktop package on macOS." >&2
  exit 1
fi
if [[ $destination != /*.app || -e "$destination" || -L "$destination" ]]; then
  echo "Provide a new absolute .app path. Existing apps are never replaced." >&2
  exit 1
fi
version=$(node -p 'require("../node_modules/electron/package.json").version')
if [[ $(cat "$(dirname "$runtime")/version") != "$version" ]]; then
  echo "Electron runtime must match $version." >&2
  exit 1
fi
../node_modules/.bin/tsc -p .
cp index.html style.css dist/
stage=$(mktemp -d "$(dirname "$destination")/.thread-tree-build.XXXXXX")
trap 'rm -rf "$stage"' EXIT
bundle="$stage/Thread Tree.app"
ditto "$runtime" "$bundle"
contents="$bundle/Contents"
resources="$contents/Resources"
app="$resources/app"
mkdir "$app"
rm "$resources/default_app.asar"
cp dist/{main.mjs,preload.cjs,renderer.js,codex.js,layout.js,service.js,snapshot.js,organize.js,index.html,style.css} "$app/"
cp "$(dirname "$runtime")"/{LICENSE,LICENSES.chromium.html} "$resources/"
cp ../../../LICENSE "$resources/LICENSE.t3code"
cat > "$app/package.json" <<'JSON'
{"name":"thread-tree","productName":"Thread Tree","version":"0.2.0","private":true,"type":"module","main":"main.mjs"}
JSON
mv "$contents/MacOS/Electron" "$contents/MacOS/Thread Tree"
plist="$contents/Info.plist"
plutil -replace CFBundleExecutable -string "Thread Tree" "$plist"
plutil -replace CFBundleIdentifier -string "dev.janghyunbin.thread-tree" "$plist"
plutil -replace CFBundleName -string "Thread Tree" "$plist"
plutil -replace CFBundleDisplayName -string "Thread Tree" "$plist"
plutil -replace CFBundleShortVersionString -string "0.2.0" "$plist"
plutil -replace CFBundleVersion -string "2" "$plist"
if [[ -n "$icon" ]]; then
  cp "$icon" "$resources/ThreadTree.icns"
  plutil -replace CFBundleIconFile -string "ThreadTree.icns" "$plist"
fi
plutil -lint "$plist"
codesign --force --sign - --deep "$bundle"
codesign --verify --strict --deep "$bundle"
mv "$bundle" "$destination"
printf 'Built %s\n' "$destination"
