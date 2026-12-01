#!/usr/bin/env bash
# Release notes for a version: its CHANGELOG.md section ("## [<version>]" up to the next "## [") and a download
# table built from the installer file names that exist (a system with none is "not built yet").
# Used by .github/workflows/release.yml (installers just built) and release-missing.yml (assets on the release).
#
#   scripts/release-notes.sh <version> <file name>... > notes.md
set -euo pipefail
v="$1"; shift
names=("$@")
here="$(cd "$(dirname "$0")/.." && pwd)"

# the CHANGELOG section of this version
section=$(awk -v v="$v" 'index($0, "## [" v "]") == 1 { on = 1; next } on && /^## \[/ { exit } on { print }' "$here/CHANGELOG.md")
if [ -n "$section" ]; then printf '%s\n' "$section"; else echo "Code Atlas v$v."; fi

# the first file name matching a pattern, as `code`, or nothing
pick() { local n; for n in "${names[@]}"; do case "$n" in $1) echo "\`$n\`"; return;; esac; done; }
# one row per system: installer and archive, or "not built yet"
row() {
  local i a; i=$(pick "$2"); a=$(pick "$3")
  if [ -n "$i$a" ]; then echo "| $1 | ${i:-—} | ${a:-—} |"; else echo "| $1 | not built yet | — |"; fi
}

echo
echo "## Downloads"
echo
echo "| System | Installer | Archive |"
echo "| --- | --- | --- |"
row "macOS, Apple silicon" "*mac-arm64.dmg" "*mac-arm64.zip"
row "macOS, Intel" "*mac-x64.dmg" "*mac-x64.zip"
row "Windows" "*.exe" "*win*.zip"
row "Linux" "*.AppImage" "*.tar.gz"
echo
echo "Checksums: \`SHA256SUMS.txt\`. The builds are unsigned for now: see [Getting started](https://arjunwadkarajay.github.io/CodeAtlas/guide/getting-started) for the first launch. A system marked *not built yet* is added automatically when its build finishes."
