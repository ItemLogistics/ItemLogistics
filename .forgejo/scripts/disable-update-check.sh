#!/bin/sh
# Turns off the GitHub update check in a published appsettings.json. It looks at the upstream project, whose next
# release would be offered as an update and replace this edition. An empty repository name switches the check off.
set -eu
file=${1:?usage: disable-update-check.sh <appsettings.json>}
sed -i 's#"Repository": *"[^"]*"#"Repository": ""#' "$file"
grep -q '"Repository": ""' "$file" || { echo "update check setting not found in $file" >&2; exit 1; }
