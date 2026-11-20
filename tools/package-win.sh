#!/bin/sh
# 윈도우 PC에 옮길 설치 묶음을 만든다: dist/settop-win.zip
#   settop.exe, install.cmd, install.ps1, pc-checklist.md
set -e
cd "$(dirname "$0")/.."
VERSION="$(git describe --always --dirty 2>/dev/null || echo dev) $(date +%Y-%m-%d)"
OUT=dist/settop-win
rm -rf "$OUT" dist/settop-win.zip
mkdir -p "$OUT"
GOOS=windows GOARCH=amd64 go build -ldflags "-H=windowsgui -s -w -X 'main.version=$VERSION'" -o "$OUT/settop.exe" ./cmd/settop
cp install/install.cmd install/install.ps1 docs/pc-checklist.md "$OUT/"
(cd dist && zip -qr settop-win.zip settop-win)
echo "dist/settop-win.zip ($VERSION)"
