#!/bin/sh
# Makes the signed release tag v<version> for a commit on master, locally. It never pushes: pushing the tag starts
# .forgejo/workflows/release.yml, which builds and attaches the product package to a draft release.
#
#   sh tools/tag-release.sh [--dry-run] <version> [<commit>]       (default: the newest commit of origin/master)
#
# The first release is 1.0.0. After it <version> is the next last number (repairs only), the next middle one (new functions or
# a change of the database) or the next first one (something the admin must act on), counted from the newest release tag.
# Refused: any other version, a commit that is not on origin/master, one that has a release tag already, and one that does not
# come after the newest release. The tag is signed (git tag -s), so the signing step later can check it with git verify-tag
# (docs/offline-updates.md, 3.4). --dry-run checks everything and prints the tag it would make.
set -eu

dry=
[ "${1:-}" = --dry-run ] && { dry=1; shift; }
fail() { echo "tag-release: $*" >&2; exit 1; }
# The versions of the tags in the input that are release tags, oldest first; as in .forgejo/scripts/release-version.sh
releases() {
  sed -nE 's/^v((0|[1-9][0-9]{0,2})(\.(0|[1-9][0-9]{0,2})){2})$/\1/p' | LC_ALL=C sort -t . -k 1,1n -k 2,2n -k 3,3n
}

version=${1:?usage: tag-release.sh [--dry-run] <version> [<commit>]}
[ "$(printf 'v%s\n' "$version" | releases)" = "$version" ] || fail "not a version: $version (three numbers, such as 1.0.0)"
git fetch -q --tags origin master || fail "could not fetch origin"
commit=$(git rev-parse --verify -q "${2:-origin/master}^{commit}") || fail "not a commit: ${2:-origin/master}"
# A commit of master itself, not one inside a merged branch (which can be newer than a merge yet lack its changes).
git rev-list --first-parent origin/master | grep -x "$commit" >/dev/null || fail "$commit is not a commit of origin/master itself"

tag="v$version"
git rev-parse -q --verify "refs/tags/$tag" >/dev/null && fail "the tag $tag already exists"
tags=$(git for-each-ref --format='%(refname:strip=2)' refs/tags) || fail "the tags cannot be read"
newest=$(printf '%s\n' "$tags" | releases | tail -n 1)
if [ -z "$newest" ]; then
  allowed=1.0.0
else
  first=${newest%%.*} last=${newest##*.} middle=${newest#*.}
  middle=${middle%.*}
  allowed="$first.$middle.$((last + 1)) $first.$((middle + 1)).0 $((first + 1)).0.0"
fi
case " $allowed " in
  *" $version "*) ;;
  *) fail "$version does not follow the newest release tag (${newest:-none}); allowed: $allowed" ;;
esac
if [ -n "$newest" ]; then
  since=$(git rev-parse --verify "refs/tags/v$newest^{commit}")
  [ "$commit" != "$since" ] || fail "$commit is released already, as v$newest"
  git merge-base --is-ancestor "$since" "$commit" || fail "$commit does not come after v$newest"
fi

if [ -n "$dry" ]; then
  echo "would tag $commit as $tag (newest release tag: ${newest:-none})"
  exit 0
fi
git tag -s -m "ItemLogistics $version" "$tag" "$commit"
echo "tagged $commit as $tag. Check it, then start the release with: git push origin $tag"
