#!/bin/sh
# Prints the version of a commit:
#
#   sh .forgejo/scripts/release-version.sh [<commit>]      (default HEAD)
#
#   1.0.0                      the commit has a release tag, v1.0.0
#   1.0.1-dev.12.g0be5171e     a build between releases: the number after the newest release tag behind it, the commits since
#                              (first parents only), the commit
#   1.0.0-dev.431.g0be5171e    before the first release: all commits of master up to it
#
# The one version rule (docs/offline-updates.md, section 3.3). package-linux.sh stamps it into the app (App Info shows it),
# writes it to app/VERSION and names the package after it; release.yml refuses a tag that differs from it. Only a tag of
# exactly three numbers with at most three digits each is a release tag, so none with a date counts, such as v26.1208.1127.
# Two release tags on one commit and a clone without the whole history are errors, never a guess.
set -eu

fail() { echo "release-version: $*" >&2; exit 1; }

commit=$(git rev-parse -q --verify "${1:-HEAD}^{commit}") || fail "not a commit: ${1:-HEAD}"
[ "$(git rev-parse --is-shallow-repository)" = false ] \
  || fail "this clone lacks the whole history, so no version can be told (git fetch --unshallow --tags)"

# The versions of the release tags that git for-each-ref finds with $1, oldest first
releases() {
  tags=$(git for-each-ref --format='%(refname:strip=2)' "$1=$commit" refs/tags) || fail "the tags cannot be read"
  printf '%s\n' "$tags" | sed -nE 's/^v((0|[1-9][0-9]{0,2})(\.(0|[1-9][0-9]{0,2})){2})$/\1/p' \
    | LC_ALL=C sort -t . -k 1,1n -k 2,2n -k 3,3n
}

own=$(releases --points-at)
case $own in
  '') ;;
  *[!0-9.]*) fail "$commit has more than one release tag: $(printf '%s' "$own" | tr '\n' ' ')" ;;
  *) printf '%s\n' "$own"; exit 0 ;;
esac

behind=$(releases --merged)
newest=$(printf '%s\n' "$behind" | tail -n 1)
if [ -n "$newest" ]; then
  next=${newest%.*}.$((${newest##*.} + 1))
  since=$(git rev-list --first-parent --count "$commit" "^refs/tags/v$newest")
else
  next=1.0.0
  since=$(git rev-list --first-parent --count "$commit")
fi
printf '%s-dev.%s.g%s\n' "$next" "$since" "$(printf '%s' "$commit" | cut -c 1-8)"
