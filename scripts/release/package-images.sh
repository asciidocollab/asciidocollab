#!/usr/bin/env bash
# Writes the images that scripts/ci/docker.sh tested and kept (KEEP_IMAGES=1) as one OCI layout, with their digests.
#
#   scripts/release/package-images.sh <folder>
#
# Makes <folder>/images, where each image has its own name as its tag, and <folder>/digests.json. Publishing copies
# the layout unchanged, so the digests are those of the published images, and the release archive can name them
# before anything is published.
set -euo pipefail

OUT="${1:?Usage: package-images.sh <folder>}"
TESTED=asciidocollab-image-check
IMAGES=("$TESTED"/{migrate,api,collab,git-worker,mcp,web})
TESTED_VERSION=0.0.0-check

command -v skopeo >/dev/null || { echo "skopeo is required." >&2; exit 1; }
mkdir -p "$OUT"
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
