#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
app="build/Hazenix Drafts.app"
mkdir -p "$app/Contents/MacOS"
swiftc "$@" Draft.swift Editor.swift Tests.swift -o build/Tests
build/Tests
swiftc "$@" Draft.swift Listener.swift Editor.swift main.swift -o "$app/Contents/MacOS/HazenixDrafts"
cp Info.plist "$app/Contents/Info.plist"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
