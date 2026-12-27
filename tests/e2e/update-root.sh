#!/bin/bash
# update-root.sh <folder>: a server that takes requests from the browser (#103), for t-update.sh and t-cert-names.sh. It takes them
# only when it lies in a release of its own below /opt/itemlogistics, so this makes such a folder, <folder>/root, with two releases,
# the link of the updater, its units and its inbox, and builds the server with a throwaway key that is made here (<folder>/key.pem):
# only such a build looks below another folder (IL_ROOT) and trusts the packages a test signs. The client of PostgreSQL is the one of npm run build. The part of root is played by the
# test: nothing is installed.
set -u
H=$(cd "$(dirname "$0")" && pwd) S=$H/../../server; mkdir -p "$1"; at=$(cd "$1" && pwd)
key=$(node -e 'const { privateKey, publicKey } = require("node:crypto").generateKeyPairSync("ed25519");
  require("node:fs").writeFileSync(process.argv[1], privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  console.log(Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url").toString("base64"))' "$at/key.pem") || exit 1
(cd "$S" && npx esbuild src/main.ts --bundle --platform=node --format=esm --target=node26 "--define:__TEST_UPDATE_KEYS__=\"test-e2e:$key\"" --log-level=error --outfile="$at/server.mjs") || exit 1
opt=$at/root/opt/itemlogistics
for version in 1.9.0 1.10.0; do
  rel=$opt/releases/$version; mkdir -p "$rel/node/texts" "$rel/system" "$rel/wwwroot"
  cp "$at/server.mjs" "$S/dist/postgres.mjs" "$S/data/zones.json" "$rel/node/"; cp "$S"/texts/*.json "$rel/node/texts/"; cp -R "$S/api-docs" "$rel/node/"
  cp -R "$S/wwwroot/." "$rel/wwwroot/"; (cd "$H/../.." && node .forgejo/scripts/browser-scripts.ts "$rel/wwwroot") || exit 1
  cp "$H/../../linux/system/web-requests" "$rel/system/"; echo "$version" >"$rel/VERSION"
done
ln -s releases/1.9.0 "$opt/updater"
mkdir -p "$at/root/etc/systemd/system" "$at/root/var/lib/itemlogistics-update/inbox"
cp "$H"/../../linux/system/itemlogistics-update.{path,service} "$at/root/etc/systemd/system/"
