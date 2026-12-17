#!/bin/sh
# Puts one file of the pinned Node release into a cache folder, checks its SHA256 and prints its path (#65 step 3).
#
#   sh .forgejo/scripts/fetch-node.sh linux-x64.tar.gz|linux-x64.tar.xz|win-x64.zip|win-x64/node.exe
#
# Cache folder: NODE_CACHE_DIR, else $RUNNER_TOOL_CACHE/node-dist on a CI runner, else ~/.cache/node-dist. A cached
# file is checked on every use; one with a wrong hash is deleted and downloaded again. A download with a wrong hash is
# deleted and the script fails. NODE_DIST_MIRROR replaces https://nodejs.org/dist (the hashes stay the same).
# package-linux.sh takes linux-x64.tar.gz from it. Needs curl and sha256sum.
set -eu

# The release and its hashes, from https://nodejs.org/dist/v26.15.0/SHASUMS256.txt
NODE_VERSION=26.15.0
SHA256_LINUX_X64_TAR_GZ=a531f5c08156828506cb0db029ef0ed4c4411482a2961763bcb1408ff2dbc0c0
SHA256_LINUX_X64_TAR_XZ=8cca2e7a67e8e7d21ba7929638b18c5ad1c77a3229c1105b687dd1522b7c3fc6
SHA256_WIN_X64_ZIP=879421a4c4fc4c77a55c8e12ac1e1dadb3c4d4a52292d89d86a853468ba97f53
SHA256_WIN_X64_NODE_EXE=833569f1bb586ea2e7547383f02b5f1fc3fb70fd9204399c40625603c3794588

case "${1:-}" in
  linux-x64.tar.gz) remote=node-v$NODE_VERSION-linux-x64.tar.gz sha=$SHA256_LINUX_X64_TAR_GZ ;;
  linux-x64.tar.xz) remote=node-v$NODE_VERSION-linux-x64.tar.xz sha=$SHA256_LINUX_X64_TAR_XZ ;;
  win-x64.zip) remote=node-v$NODE_VERSION-win-x64.zip sha=$SHA256_WIN_X64_ZIP ;;
  win-x64/node.exe) remote=win-x64/node.exe sha=$SHA256_WIN_X64_NODE_EXE ;;
  *) echo "usage: fetch-node.sh linux-x64.tar.gz|linux-x64.tar.xz|win-x64.zip|win-x64/node.exe" >&2; exit 2 ;;
esac

if [ -n "${NODE_CACHE_DIR:-}" ]; then cache=$NODE_CACHE_DIR
elif [ -n "${RUNNER_TOOL_CACHE:-}" ]; then cache=$RUNNER_TOOL_CACHE/node-dist
else cache=${XDG_CACHE_HOME:-$HOME/.cache}/node-dist
fi
dir=$cache/v$NODE_VERSION
file=$dir/$(echo "$remote" | tr / -)
url=${NODE_DIST_MIRROR:-https://nodejs.org/dist}/v$NODE_VERSION/$remote

hash_ok() { [ "$(sha256sum "$1" | cut -d ' ' -f 1)" = "$sha" ]; }

if [ -f "$file" ]; then
  if hash_ok "$file"; then echo "$file"; exit 0; fi
  echo "cached $file has a wrong SHA256, downloading it again" >&2
  rm -f "$file"
fi

mkdir -p "$dir"
part=$file.part.$$
trap 'rm -f "$part"' EXIT
echo "downloading $url" >&2
curl -fsSL --retry 3 -o "$part" "$url"
if ! hash_ok "$part"; then
  echo "SHA256 mismatch for $url: expected $sha, got $(sha256sum "$part" | cut -d ' ' -f 1)" >&2
  exit 1
fi
mv "$part" "$file"
echo "$file"
