// Signs a product package with a throwaway test key for the container tests (docs/linux-tests.md); never for a
// release, which tools/sign-update.mjs signs (docs/update-signing.md).
//
//   node tests/linux-update/sign.mjs keygen <dir>            writes <dir>/test-key.pem and prints test-ctest:<base64>
//   node tests/linux-update/sign.mjs sign <dir> <tar.gz>     <tar.gz>.manifest.json -> <tar.gz>.sig.json
//
// sign reads the unsigned manifest package-linux.sh (or release-manifest.mjs) wrote, builds the final text with the
// same manifestText as the release tools, with notes filled in, and signs those bytes with the key id test-ctest.
// Needs Node 24 or newer (it imports the updater's TypeScript rules).
import { createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { manifestText } from '../../server/src/update/rules.ts';

const KEY_ID = 'test-ctest';
const [command, dir, tarball] = process.argv.slice(2);

if (command === 'keygen' && dir) {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    writeFileSync(join(dir, 'test-key.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
    const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url').toString('base64');
    console.log(`${KEY_ID}:${raw}`);
} else if (command === 'sign' && dir && tarball) {
    const m = JSON.parse(readFileSync(`${tarball}.manifest.json`, 'utf8'));
    const manifest = manifestText({
        version: m.version, commit: m.commit, minFromVersion: m.minFromVersion, name: m.file.name, size: m.file.size,
        sha256: m.file.sha256, unpackedSize: m.file.unpackedSize,
        notes: { en: `Container test build ${m.version}.`, de: `Testpaket ${m.version} <b>escaped</b>.` },
    });
    const key = createPrivateKey(readFileSync(join(dir, 'test-key.pem')));
    const sig = sign(null, Buffer.from(manifest), key).toString('base64');
    writeFileSync(`${tarball}.sig.json`, JSON.stringify({ manifest, keyId: KEY_ID, sig }));
    console.log(`${tarball}.sig.json`);
} else {
    console.error('usage: sign.mjs keygen <dir> | sign <dir> <tar.gz>');
    process.exit(2);
}
