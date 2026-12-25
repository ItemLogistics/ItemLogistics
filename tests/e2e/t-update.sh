#!/bin/bash
# t-update.sh <port>: an update from files in Settings > App Info (t-update.mjs, #103). A server takes one only when it lies in a
# release of its own below /opt/itemlogistics, so this makes such a folder, .data/update-<port>/root, with the releases, the link of
# the updater, its units and its inbox, and builds the server with a throwaway key that is made here: only such a build looks below
# another folder (IL_ROOT) and trusts the packages the test signs. suite.sh has started the app, so it is stopped and started again
# from there on the same data. The part of root is played by the test: nothing is installed.
H=$(cd "$(dirname "$0")" && pwd) port=$1 S=$H/../../server; at=$H/.data/update-$port
"$H/app.sh" stop "$port"; rm -rf "$at"; mkdir -p "$at"
key=$(node -e 'const { privateKey, publicKey } = require("node:crypto").generateKeyPairSync("ed25519");
  require("node:fs").writeFileSync(process.argv[1], privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  console.log(Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url").toString("base64"))' "$at/key.pem") || exit 1
(cd "$S" && npx esbuild src/main.ts --bundle --platform=node --format=esm --target=node26 "--define:__TEST_UPDATE_KEYS__=\"test-e2e:$key\"" --log-level=error --outfile="$at/server.mjs") || exit 1
opt=$at/root/opt/itemlogistics
for version in 27.0101.1200-il 27.0115.0930-il; do
  rel=$opt/releases/$version; mkdir -p "$rel/node/texts" "$rel/system" "$rel/wwwroot"
  cp "$at/server.mjs" "$S/data/zones.json" "$rel/node/"; cp "$S"/texts/*.json "$rel/node/texts/"; cp -R "$S/api-docs" "$rel/node/"
  cp -R "$S/wwwroot/." "$rel/wwwroot/"; cp "$S"/src/modules/*/js/*.js "$rel/wwwroot/js/"
  cp "$H/../../linux/system/web-requests" "$rel/system/"; echo "$version" >"$rel/VERSION"
done
ln -s releases/27.0101.1200-il "$opt/updater"
mkdir -p "$at/root/etc/systemd/system" "$at/root/var/lib/itemlogistics-update/inbox"
cp "$H"/../../linux/system/itemlogistics-update.{path,service} "$at/root/etc/systemd/system/"
export IL_ROOT=$at/root; ITEMLOGISTICS_NODE_SERVER=$opt/releases/27.0101.1200-il/node/server.mjs "$H/app.sh" start "$H/../.." "$port" || exit 1
node "$H/t-update.mjs" "$port" "$at"; rc=$?
"$H/app.sh" stop "$port"; exit $rc
