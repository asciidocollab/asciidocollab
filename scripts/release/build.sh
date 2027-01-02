#!/usr/bin/env bash
# Builds and tests the images, and makes everything that a release publishes: the second job of
# .github/workflows/release.yml.
#
#   TAG=v0.9.0 scripts/release/build.sh <folder>
#
# Makes in <folder>:
#   images/        an OCI layout, where each image has its own name as its tag
#   digests.json   the digest of each image
#   files/         the archive, its checksum, and the source of the GPL dictionaries
#   notes.md       the text of the release
#
# Publishing copies the layout unchanged, so the digests are those of the published images, and the archive can name
# them before anything is published.
set -euo pipefail

OUT="$(realpath -m "${1:?Usage: build.sh <folder>}")"
VERSION="${TAG#v}"
TESTED=asciidocollab-image-check
IMAGES=("$TESTED"/{migrate,api,collab,git-worker,mcp,web})
TESTED_VERSION=0.0.0-check

cd "$(dirname "${BASH_SOURCE[0]}")/../.."
command -v skopeo >/dev/null || { echo "skopeo is required." >&2; exit 1; }
mkdir -p "$OUT"

KEEP_IMAGES=1 bash scripts/ci/docker.sh \
  --label "org.opencontainers.image.source=$GITHUB_SERVER_URL/$GITHUB_REPOSITORY" \
  --label "org.opencontainers.image.version=$VERSION" \
  --label "org.opencontainers.image.revision=$GITHUB_SHA" \
  --label "org.opencontainers.image.licenses=Apache-2.0"

saved="$(mktemp --suffix .tar)"
trap 'rm -f "$saved"' EXIT
docker save --output "$saved" "${IMAGES[@]/%/:$TESTED_VERSION}"
digests=()
for image in "${IMAGES[@]}"; do
  name="${image##*/}"
  skopeo copy --quiet "docker-archive:$saved:$image:$TESTED_VERSION" "oci:$OUT/images:$name"
  digest="$(skopeo inspect --format '{{.Digest}}' "oci:$OUT/images:$name")"
  echo "$name $digest"
  digests+=("\"$name\": \"$digest\"")
done
(IFS=,; echo "{${digests[*]}}") > "$OUT/digests.json"

node scripts/release/build-bundle.mjs --version "$VERSION" --digests "$OUT/digests.json" --out "$OUT/files"
node scripts/release/dictionary-sources.mjs --out "$OUT/files"
node scripts/release/release-notes.mjs --tag "$TAG" --out "$OUT/notes.md"
