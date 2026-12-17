#!/bin/sh
# Prints the version of a commit: the UTC time its committer made it, as YY.MMDD.HHMM, and the fork suffix.
#
#   sh .forgejo/scripts/release-version.sh [<commit>]      (default HEAD) -> e.g. 26.1218.0930-plus
#
# The one version rule (docs/offline-updates.md, section 3.3). package-linux.sh stamps it into the app (App Info shows
# it), writes it to app/VERSION and names the package after it; tools/tag-release.sh tags v<version>; release.yml
# refuses a tag that differs from it. The digits have a fixed width, so plain string order is release order until
# 2099. Two commits in the same minute share a version; tag-release.sh refuses the second.
set -eu

# Changing the suffix (decision D8) also changes the tag pattern in .forgejo/workflows/release.yml.
SUFFIX=plus

commit=${1:-HEAD}
stamp=$(TZ=UTC git show -s --format=%cd --date=format-local:%y.%m%d.%H%M "$commit^{commit}") || {
  echo "release-version: not a commit: $commit" >&2
  exit 1
}
printf '%s-%s\n' "$stamp" "$SUFFIX"
