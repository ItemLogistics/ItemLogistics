#!/bin/sh
# Makes the signed release tag v<version> for a commit on master, locally. It never pushes: pushing the tag starts
# .forgejo/workflows/release.yml, which builds and attaches the product package to a draft release.
#
#   sh tools/tag-release.sh [--dry-run] [<commit>]       (default: the newest commit of origin/master)
#
# <version> is the one version rule, .forgejo/scripts/release-version.sh. Refused: a commit that is not on
# origin/master, a version that already has a tag, and a version not newer than the newest release tag. The tag is
# signed (git tag -s), so the signing step later can check it with git verify-tag (docs/offline-updates.md, 3.4).
# --dry-run checks everything and prints the tag it would make.
set -eu

here=$(cd "$(dirname "$0")" && pwd)
dry=
[ "${1:-}" = --dry-run ] && { dry=1; shift; }
fail() { echo "tag-release: $*" >&2; exit 1; }

git fetch -q --tags origin master || fail "could not fetch origin"
commit=$(git rev-parse --verify -q "${1:-origin/master}^{commit}") || fail "not a commit: ${1:-origin/master}"
# A commit of master itself, not one inside a merged branch (which can be newer than a merge yet lack its changes).
git rev-list --first-parent origin/master | grep -qx "$commit" || fail "$commit is not a commit of origin/master itself"

version=$(sh "$here/../.forgejo/scripts/release-version.sh" "$commit")
tag="v$version"
git rev-parse -q --verify "refs/tags/$tag" >/dev/null && fail "the tag $tag already exists"
# Only tags of the same shape count; the version digits have a fixed width, so text order is release order.
newest=$(git tag -l "v[0-9][0-9].[0-9][0-9][0-9][0-9].[0-9][0-9][0-9][0-9]-${version##*-}" | LC_ALL=C sort | tail -n 1)
if [ -n "$newest" ] && [ "$(printf '%s\n%s\n' "$newest" "$tag" | LC_ALL=C sort | tail -n 1)" != "$tag" ]; then
  fail "$tag is not newer than the newest release tag $newest"
fi

if [ -n "$dry" ]; then
  echo "would tag $commit as $tag (newest release tag: ${newest:-none})"
  exit 0
fi
git tag -s -m "ItemLogistics $version" "$tag" "$commit"
echo "tagged $commit as $tag. Check it, then start the release with: git push origin $tag"
