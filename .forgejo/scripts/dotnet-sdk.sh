#!/bin/sh
# Puts the pinned .NET SDK into a folder and on the PATH of the job's next steps.
#
#   sh .forgejo/scripts/dotnet-sdk.sh
#
# Folder: DOTNET_INSTALL_DIR, else ~/.dotnet. Downloads the one file of the SDK each time, nothing is kept between jobs,
# and checks its SHA512. actions/setup-dotnet also downloads the runtime of the LTS version, which nothing here needs, and that
# download hung now and then until the job's limit. Here a try that gets less than 1 MB/s for 15 seconds is given up and made
# again, up to 5 times. DOTNET_DIST replaces the address of the files (the hash stays the same). Needs curl, tar and sha512sum.
set -eu

# The SDK and its hash, from https://builds.dotnet.microsoft.com/dotnet/release-metadata/11.0/releases.json
SDK_VERSION=11.0.101
SHA512=295c0ef8402bc44557afca3ec502aae5cff0fd3b0311e3aa617b15b04d5346bec039012c109fc27f116ab4db2b96f3af0846d72b38dfc5fd7d1aa2c0fc2d6c06

dir=${DOTNET_INSTALL_DIR:-$HOME/.dotnet}
url=${DOTNET_DIST:-https://builds.dotnet.microsoft.com/dotnet/Sdk}/$SDK_VERSION/dotnet-sdk-$SDK_VERSION-linux-x64.tar.gz
file=$(mktemp)
trap 'rm -f "$file"' EXIT
try=1
until curl -fsSL --connect-timeout 10 --speed-limit 1000000 --speed-time 15 --max-time 240 -o "$file" "$url"; do
  [ "$try" -lt 5 ] || { echo "the .NET SDK could not be downloaded from $url" >&2; exit 1; }
  echo "try $try of the download was given up, once more" >&2
  try=$((try + 1)); sleep 2
done
if ! echo "$SHA512  $file" | sha512sum -c - >/dev/null 2>&1; then echo "SHA512 mismatch for $url" >&2; exit 1; fi
mkdir -p "$dir"
tar -xzf "$file" -C "$dir"
if [ -n "${GITHUB_PATH:-}" ]; then echo "$dir" >>"$GITHUB_PATH"; fi
if [ -n "${GITHUB_ENV:-}" ]; then echo "DOTNET_ROOT=$dir" >>"$GITHUB_ENV"; fi
echo ".NET SDK $("$dir/dotnet" --version) in $dir"
