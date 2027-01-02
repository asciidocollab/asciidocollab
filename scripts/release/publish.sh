#!/usr/bin/env bash
# Publishes what build.sh made: the last job of .github/workflows/release.yml.
#
#   TAG=v0.9.0 scripts/release/publish.sh <folder>
#
# In this order: the images under their version, the tag with the release on GitHub, and last `0.9` and `latest`, so
# that those never name a version whose release failed halfway. It can run again after a failure, and then goes on with
# the same images.
#
# It needs GH_TOKEN, DOCKERHUB_USER and DOCKERHUB_TOKEN. So it uses only the tools of the runner, and runs nothing from
# <folder>, which a job made that runs the code of many packages.
set -euo pipefail

FOLDER="${1:?Usage: publish.sh <folder>}"
VERSION="${TAG#v}"
IMAGES=(migrate api collab git-worker mcp web)
REGISTRIES=(ghcr.io/asciidocollab docker.io/asciidocollab)
export GH_REPO="$GITHUB_REPOSITORY"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
export REGISTRY_AUTH_FILE="$work/registries.json"
fail() { echo "::error::$*"; exit 1; }

# A link could name a file of this job, such as the one with the registry passwords.
links="$(find "$FOLDER" ! -type f ! -type d)"
[ -z "$links" ] || fail "The artifact holds something else than files: $links"

releases="$(gh release list --limit 1000 --json tagName,isDraft,isPrerelease \
  --jq '.[] | select(.isDraft | not) | "\(.tagName) \(.isPrerelease)"')"

# A version that is out stays as it is: only the same images may go on from here.
released=false
if grep -E "^$TAG (true|false)$" <<<"$releases" >/dev/null; then
  released=true
  gh release download "$TAG" --pattern '*.tar.gz.sha256' --dir "$work/published"
  cmp "$work/published/asciidocollab-$VERSION.tar.gz.sha256" "$FOLDER/files/asciidocollab-$VERSION.tar.gz.sha256" \
    || fail "$TAG is out already, with other images. Release a new version."
else
  taken="$(gh api "repos/$GH_REPO/git/matching-refs/tags/$TAG" --jq "any(.[]; .ref == \"refs/tags/$TAG\")")"
  [ "$taken" = false ] || fail "Somebody made the tag $TAG since this run started. Delete it, or release a new version."
  # GitHub lets a workflow tag only a commit that has the workflow files of main. Asked here, because after the images
  # are out it is too late.
  workflows() { gh api "repos/$GH_REPO/contents/.github?ref=$1" --jq '.[] | select(.name == "workflows") | .sha'; }
  built="$(workflows "$GITHUB_SHA")"
  now="$(workflows main)"
  if [ -z "$built" ] || [ "$built" != "$now" ]; then
    fail "A workflow file changed on main since this run started, so GitHub would refuse the tag. Start a new run."
  fi
fi

# `0.9` and `latest` only move forward: not for a candidate, and not for a fix of an older version.
newest() { # of the versions that start with $1, this one included
  { sed -n 's/ false$//p' <<<"$releases"; echo "$TAG"; } \
    | grep -E '^v[0-9]+\.[0-9]+\.[0-9]+$' | grep -F "$1" | sort -V | tail -n 1
}
moving=()
latest=false
if [[ "$VERSION" != *-* ]]; then
  minor="${VERSION%.*}"
  if [ "$(newest "v$minor.")" = "$TAG" ]; then moving+=("$minor"); fi
  if [ "$(newest v)" = "$TAG" ]; then moving+=(latest); latest=true; fi
fi
echo "Tags: $VERSION ${moving[*]}"

skopeo login ghcr.io --username "$GITHUB_ACTOR" --password-stdin <<<"$GH_TOKEN"
skopeo login docker.io --username "$DOCKERHUB_USER" --password-stdin <<<"$DOCKERHUB_TOKEN"

digest_of() { jq -er --arg image "$1" '.[$image]' "$FOLDER/digests.json"; }

# Copies every image to both registries under the tag $1. The archive names the images by digest, so each has to be the
# one it names.
copy_images() {
  local registry image expected found
  for registry in "${REGISTRIES[@]}"; do
    for image in "${IMAGES[@]}"; do
      expected="$(digest_of "$image")"
      skopeo copy --quiet --preserve-digests --retry-times 3 --digestfile "$work/digest" \
        "oci:$FOLDER/images:$image" "docker://$registry/$image:$1"
      found="$(cat "$work/digest")"
      [ "$found" = "$expected" ] || fail "$registry/$image has the digest $found, but the archive names $expected."
      echo "$registry/$image:$1@$found"
    done
  done
}
copy_images "$VERSION"

# GitHub makes a new package private, and then nobody could install the release.
for registry in "${REGISTRIES[@]}"; do
  for image in "${IMAGES[@]}"; do
    digest="$(digest_of "$image")"
    skopeo inspect --no-creds --retry-times 3 --format '{{.Digest}}' "docker://$registry/$image@$digest" \
      || fail "$registry/$image cannot be downloaded without signing in. Make it public, then run this job again."
  done
done

# This also makes the tag, on the commit that was built.
if [ "$released" = false ]; then
  options=("--latest=$latest")
  if [[ "$VERSION" == *-* ]]; then options+=(--prerelease); fi
  gh release create "$TAG" "$FOLDER"/files/* --target "$GITHUB_SHA" --title "AsciiDoCollab $VERSION" \
    --notes-file "$FOLDER/notes.md" "${options[@]}"
fi

for tag in "${moving[@]}"; do copy_images "$tag"; done
