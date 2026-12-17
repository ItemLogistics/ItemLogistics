#!/bin/sh
# Builds the Windows installer on Linux: cross-publishes the app and the tray companion, then runs Inno Setup under
# Wine. The same steps as build-local-installer.ps1, which needs Windows.
#
#   sh .forgejo/scripts/build-installer.sh <version>      e.g. 26.1214.1500-plus
#
# Leaves installer/Output/InventoryStore-Setup-<version>.exe and .sha256. Needs dotnet, curl, tar, gzip, sha256sum,
# wine with 32-bit support, xvfb-run and the npm registry for the server's packages.
#
# The Node server goes into publish/node (#65 step 3, see node-folder.sh): the pinned win-x64 node.exe renamed to
# ItemLogistics.Node.exe, its LICENSE, server.mjs and texts/*.json. setup.iss installs it to {app}\node, and the
# published appsettings.json points ITEMLOGISTICS_NODE_EXE and ITEMLOGISTICS_NODE_SERVER there. The Node mode is on
# by default (#65 step 3f); ITEMLOGISTICS_NODE_MODE=off turns it off.
set -eu

version=${1:?usage: build-installer.sh <version>}
echo "$version" | grep -Eq '^[0-9]{2}\.[0-9]{4}\.[0-9]{4}(-rc)?-plus$' \
  || { echo "version must look like 26.1214.1500-plus, not '$version'" >&2; exit 1; }

INNO_URL=https://github.com/jrsoftware/issrc/releases/download/is-6_7_4/innosetup-6.7.4.exe
INNO_SHA256=a549929319f9120716677c685535ca4671e4b937b5fdc87e2585f32d8eb30e8c

rm -rf publish installer/Output
# The node/ folder first: a failing npm build stops the script before the longer publish.
sh .forgejo/scripts/node-folder.sh publish/node win-x64
for project in App:app Tray:tray; do
  name=${project%%:*}
  dotnet publish "src/InventoryStore.$name/InventoryStore.$name.csproj" \
    --configuration Release --runtime win-x64 --self-contained true \
    -p:EnableWindowsTargeting=true -p:PublishSingleFile=true -p:IncludeNativeLibrariesForSelfExtract=true \
    -p:InformationalVersion="$version" -o "publish/${project##*:}"
done
sh .forgejo/scripts/disable-update-check.sh publish/app/appsettings.json
sh .forgejo/scripts/set-node-paths.sh publish/app/appsettings.json node/ItemLogistics.Node.exe node/server.mjs

work=$(mktemp -d)
script=installer/setup.linux.iss
trap 'rm -rf "$work" "$script"' EXIT
export WINEPREFIX="$work/wine" WINEDEBUG=-all

curl -fsSL -o "$work/inno.exe" "$INNO_URL"
echo "$INNO_SHA256  $work/inno.exe" | sha256sum -c --quiet
xvfb-run -a wine "$work/inno.exe" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /CURRENTUSER '/DIR=C:\inno'
wineserver -w || true

# The 32-bit compiler runs out of memory at this compression level under Wine; the 64-bit helper process does not.
sed 's/^SolidCompression=yes/&\nLZMAUseSeparateProcess=yes/' installer/setup.iss >"$script"
grep -q '^LZMAUseSeparateProcess=yes' "$script" || { echo "setup.iss changed, SolidCompression line not found" >&2; exit 1; }
wine 'C:\inno\ISCC.exe' /Q "/DAppVersion=$version" 'installer\setup.linux.iss'

setup="InventoryStore-Setup-$version.exe"
[ -s "installer/Output/$setup" ] || { echo "no installer was written" >&2; exit 1; }
(cd installer/Output && sha256sum "$setup" >"$setup.sha256" && ls -l)
