#!/bin/sh
# csharp-lines.sh [--update]: lines of the tracked *.cs and *.cshtml files in src/ and in tests/, against the limits in
# .forgejo/csharp-limit. Fails when an area is above its limit (#65: new server features are written in TypeScript, C#
# only gets fixes). --update writes today's counts, to lower a limit after C# was removed. A fix that has to add lines
# raises the number in .forgejo/csharp-limit by hand in the same pull request, with the reason in the commit message.
set -eu
cd "$(git rev-parse --show-toplevel)"
limits=.forgejo/csharp-limit; fail=0; counts=
# Every physical line, also a last one without a line break; untracked files and bin/obj are not counted
count() { git ls-files -z -- "$1/*.cs" "$1/*.cshtml" | xargs -0 -r awk 'END { print NR }' | awk '{ s += $1 } END { print s + 0 }'; }
for area in src tests; do
  n=$(count "$area")
  max=$(awk -v a="$area" '$1 == a { print $2 }' "$limits")
  [ -n "$max" ] || { echo "::error::$limits has no limit for $area"; exit 1; }
  counts="$counts$area $n
"
  if [ "$n" -gt "$max" ]; then
    echo "::error::$area: $n lines of C#, limit $max (+$((n - max))). New server features go to TypeScript, C# only gets fixes (#65). A fix that needs more lines raises the limit in $limits, with the reason."
    fail=1
  elif [ "$n" -lt "$max" ]; then
    echo "::notice::$area: $n lines of C#, limit $max. Lower the limit: sh .forgejo/scripts/csharp-lines.sh --update"
  else
    echo "$area: $n lines of C# (limit $max)"
  fi
done
if [ "${1:-}" = --update ]; then
  [ "$fail" = 0 ] || { echo "Not lowered: an area is above its limit."; exit 1; }
  printf %s "$counts" > "$limits"
  echo "Limits set to today's counts."
fi
exit $fail
