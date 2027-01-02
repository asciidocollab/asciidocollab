#!/usr/bin/env bash
# Looks for known vulnerabilities in images: in the Alpine packages, the npm packages and the Go programs they hold. The
# npm packages in the web app's scripts and the Ruby gems in its PDF engine can't be recognised there any more, so their
# lockfiles are scanned as well. Not covered: the Ruby that the PDF engine is compiled from, and the images of other
# projects that the stack uses, Caddy and PostgreSQL.
#
#   scripts/release/scan-images.sh <OCI layout> <image>...
#
# Fails on one rated High or worse (CVSS 7.0), as the security scan of the repository does, and on a package that is
# known malware. The scanner does not know the Node.js that the images run on, so that is compared with the releases of
# Node.js: a later one of the same major version that fixes a vulnerability stops the release too. It prints the rest,
# and gives a warning on the page of the run for those that nobody rated.
# osv-scanner.toml beside this script holds the ones that are let pass, with the reason.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CONFIG="$ROOT/scripts/release/osv-scanner.toml"
LAYOUT="${1:?Usage: scan-images.sh <OCI layout> <image>...}"
shift
[ $# -gt 0 ] || { echo "Name at least one image." >&2; exit 1; }
for tool in skopeo osv-scanner jq curl; do command -v "$tool" >/dev/null || { echo "$tool is required." >&2; exit 1; }; done

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
curl -fsSL --retry 3 -o "$work/node.json" https://nodejs.org/dist/index.json
stopping=0
unrated=0

# Scans with the given options of osv-scanner, and prints and counts what it found. $1 is what to call it, $2 the
# ecosystems that the report has to name, by their beginning, because otherwise the scanner could not read them.
scan() {
  local name="$1" ecosystems="$2" status=0
  shift 2
  echo "── $name"
  # The scanner exits with 1 when it found something, and with another code when it could not scan.
  osv-scanner scan "$@" --all-packages --format json > "$work/report.json" 2> "$work/log" || status=$?
  if [ "$status" -gt 1 ] || ! jq -e --arg ecosystems "$ecosystems" \
    '[.results[].packages[].package.ecosystem] as $found | all($ecosystems | split(" ")[]; . as $one | any($found[]; startswith($one)))' "$work/report.json" >/dev/null; then
    cat "$work/log" >&2
    echo "The scan of $name failed." >&2
    exit 1
  fi
  # One line for each advisory: its score, the package, the name of the advisory, and the version with the fix. A
  # score that is missing is printed as "?", for a person to look at.
  jq -r '
    [.results[].packages[] | .package as $package | (.vulnerabilities // []) as $all | .groups[]?
      | .ids as $ids
      | [$all[] | select(.id | IN($ids[])) | .affected[] | select(.package.name == $package.name and .package.ecosystem == $package.ecosystem) | .ranges[]?.events[]?.fixed // empty] as $fixed
      | [(.max_severity | tonumber? // "?"), $package.name, $package.version, ($ids | join(" ")),
         if $fixed == [] then "no fix yet" else "fixed in " + ($fixed | unique | join(", ")) end]]
    | unique | sort_by(.[0] | if . == "?" then 11 else . end) | reverse | .[] | @tsv' "$work/report.json" | tee "$work/found"
  stopping=$((stopping + $(awk -F '\t' '($1 != "?" && $1 >= 7) || $4 ~ /MAL-/' "$work/found" | wc -l)))
  unrated=$((unrated + $(awk -F '\t' '$1 == "?" && $4 !~ /MAL-/' "$work/found" | wc -l)))
}

scan pnpm-lock.yaml npm source --lockfile "$ROOT/pnpm-lock.yaml"
scan Gemfile.lock RubyGems source --lockfile "$ROOT/packages/asciidoc-pdf/ruby/Gemfile.lock" --config "$CONFIG"

for image in "$@"; do
  skopeo copy --quiet "oci:$LAYOUT:$image" "docker-archive:$work/image.tar:$image:scan"
  ecosystems="Alpine npm"
  # Git LFS is a Go program, and no other image has to have one.
  [ "$image" != git-worker ] || ecosystems+=" Go"
  # Without the second plugin the scanner leaves out the npm packages in an image.
  scan "$image" "$ecosystems" image --archive "$work/image.tar" --config "$CONFIG" --x-plugins artifact --x-plugins javascript/packagejson
  rm "$work/image.tar"

  node="$(skopeo inspect --config "oci:$LAYOUT:$image" | jq -er '.config.Env[] | select(startswith("NODE_VERSION=")) | ltrimstr("NODE_VERSION=")')"
  fixed="$(jq -r --arg node "$node" '
    def parts: ltrimstr("v") | split(".") | map(tonumber);
    [.[] | select(.security and (.version | parts)[0] == ($node | parts)[0] and (.version | parts) > ($node | parts)) | .version]
    | join(", ")' "$work/node.json")"
  if [ -n "$fixed" ]; then
    echo "Node.js $node has vulnerabilities that were fixed in $fixed. Take a newer base image in docker/Dockerfile."
    stopping=$((stopping + 1))
  fi
done

if [ "$unrated" -gt 0 ]; then
  echo "::warning::The scan found $unrated known vulnerabilities without a rating. Read them in the log of the scan before you approve the release."
fi
if [ "$stopping" -gt 0 ]; then
  echo "Rated High or worse, or malware: $stopping. Update what they name, then start the release again." >&2
  exit 1
fi
echo "The scanned images have no malware, and no known vulnerability that is rated High or worse."
