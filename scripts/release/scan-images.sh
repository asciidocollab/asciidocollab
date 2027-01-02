#!/usr/bin/env bash
# Looks for known vulnerabilities in images: in the Alpine packages, the npm packages and the Go programs they hold.
#
#   scripts/release/scan-images.sh <OCI layout> <image>...
#
# Fails on one rated High or worse (CVSS 7.0), as the security scan of the repository does, and prints the rest.
# osv-scanner.toml beside this script holds the ones that are let pass, with the reason.
set -euo pipefail

CONFIG="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/osv-scanner.toml"
LAYOUT="${1:?Usage: scan-images.sh <OCI layout> <image>...}"
shift
[ $# -gt 0 ] || { echo "Name at least one image." >&2; exit 1; }
for tool in skopeo osv-scanner jq; do command -v "$tool" >/dev/null || { echo "$tool is required." >&2; exit 1; }; done

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
high=0

for image in "$@"; do
  echo "── $image"
  skopeo copy --quiet "oci:$LAYOUT:$image" "docker-archive:$work/image.tar:$image:scan"
  # The scanner exits with 1 when it found something, and with another code when it could not scan.
  status=0
  osv-scanner scan image --archive "$work/image.tar" --all-packages --config "$CONFIG" --format json > "$work/report.json" 2> "$work/log" || status=$?
  rm "$work/image.tar"
  # An image without Alpine packages is one the scanner could not read.
  if [ "$status" -gt 1 ] || ! jq -e 'any(.results[].packages[]; .package.ecosystem | startswith("Alpine"))' "$work/report.json" >/dev/null; then
    cat "$work/log" >&2
    echo "The scan of $image failed." >&2
    exit 1
  fi
  # One line for each advisory: its score, the package, the name of the advisory, and the version with the fix. A
  # score that is missing is printed as "?", for a person to look at.
  jq -r '
    [.results[].packages[] | .package as $package | (.vulnerabilities // []) as $all | .groups[]?
      | .ids as $ids
      | [$all[] | select(.id | IN($ids[])) | .affected[] | select(.package.name == $package.name and .package.ecosystem == $package.ecosystem) | .ranges[]?.events[]?.fixed // empty] as $fixed
      | [(.max_severity | if . == null or . == "" then "?" else . end), $package.name, $package.version, .ids[0],
         if $fixed == [] then "no fix yet" else "fixed in " + ($fixed | unique | join(", ")) end]]
    | unique | sort_by(.[0] | tonumber? // 11) | reverse | .[] | @tsv' "$work/report.json" | tee "$work/found"
  high=$((high + $(awk -F '\t' '$1 ~ /^[0-9.]+$/ && $1 >= 7' "$work/found" | wc -l)))
done

if [ "$high" -gt 0 ]; then
  echo "Rated High or worse: $high. Update what they name, and release the next version." >&2
  exit 1
fi
echo "No image has a known vulnerability that is rated High or worse."
