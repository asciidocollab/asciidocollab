#!/usr/bin/env bash
# Installs the version of OSV-Scanner that a release is scanned with, on a GitHub runner.
set -euo pipefail

VERSION=2.8.1
SHA256=57f5f728d1d2e5fe74c38e9e900d3ce707316b206360cfc3a798eb997d183b1f

file="$(mktemp)"
trap 'rm -f "$file"' EXIT
curl -fsSL --retry 3 -o "$file" "https://github.com/google/osv-scanner/releases/download/v$VERSION/osv-scanner_linux_amd64"
echo "$SHA256  $file" | sha256sum --check
sudo install "$file" /usr/local/bin/osv-scanner
