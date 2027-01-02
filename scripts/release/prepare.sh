#!/usr/bin/env bash
# Checks that the commit can be released, and chooses its tag: the first job of .github/workflows/release.yml.
#
#   KIND=candidate|release scripts/release/prepare.sh
#
# Writes the tag to GITHUB_OUTPUT: v0.9.0 for a release, and v0.9.0-rc.1, then rc.2, for a candidate.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."
fail() { echo "::error::$*"; exit 1; }

[ "$GITHUB_REF" = refs/heads/main ] || fail "Start this on main. $GITHUB_REF is not released."
result="$(gh api "repos/$GITHUB_REPOSITORY/actions/workflows/ci.yml/runs?head_sha=$GITHUB_SHA&branch=main&event=push" \
  --jq '.workflow_runs[0] | .conclusion // .status // "missing"')"
[ "$result" = success ] || fail "CI on main did not pass for $GITHUB_SHA (it is: $result). Start this again once it has."

tag="v$(jq -er .version apps/web/package.json)"
tags="$(gh api --paginate "repos/$GITHUB_REPOSITORY/git/matching-refs/tags/$tag" --jq '.[].ref | ltrimstr("refs/tags/")')"
if grep -xF "$tag" <<<"$tags" >/dev/null; then fail "$tag is out already. Raise the version in every package.json first."; fi
if [ "$KIND" != release ]; then
  last="$(grep -F "$tag-rc." <<<"$tags" | sed 's/.*-rc\.//' | sort -n | tail -n 1 || true)"
  tag="$tag-rc.$((${last:-0} + 1))"
fi

# Stops when a package, the changelog or the guide is not ready for the version.
node scripts/release/release-notes.mjs --tag "$tag" --out /dev/null
echo "$tag"
echo "tag=$tag" >> "$GITHUB_OUTPUT"
