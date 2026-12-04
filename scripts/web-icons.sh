#!/usr/bin/env bash
# Renders the PWA / favicon PNGs from the master SVGs into public/icons.
# Desktop and Android icons come from `yarn tauri icon assets/icon.svg`.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d)
yarn tauri icon assets/icon.svg -o "$tmp/std" -p 32 -p 180 -p 192 -p 256 -p 512 >/dev/null
yarn tauri icon assets/icon-maskable.svg -o "$tmp/mask" -p 512 >/dev/null
mkdir -p public/icons
cp "$tmp/std/32x32.png" public/icons/favicon-32.png
cp "$tmp/std/180x180.png" public/icons/apple-touch-icon.png
cp "$tmp/std/192x192.png" public/icons/icon-192.png
cp "$tmp/std/256x256.png" public/icons/icon-256.png
cp "$tmp/std/512x512.png" public/icons/icon-512.png
cp "$tmp/mask/512x512.png" public/icons/icon-maskable-512.png
rm -rf "$tmp"
echo "Web icons written to public/icons"
