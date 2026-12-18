// Writes the unsigned manifest of the product package (docs/offline-updates.md, section 3.1), beside it:
//
//   node .forgejo/scripts/release-manifest.mjs <tarball> <version> <commit> <unpackedSize> <minFromVersion>
//     -> <tarball>.manifest.json
//
// package-linux.sh runs it with the pinned Node of the package. The size and sha256 are computed here from the file,
// the rest is checked before anything is written. CI's file is the template: the signing step (tools/sign-update.mjs)
// builds the final text with the same function, adds the notes, and signs those bytes. The rules themselves live in
// server/src/update/rules.ts, the one copy the root updater bundles too; Node strips its types.
import { createHash } from 'node:crypto';
import { createReadStream, statSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { manifestText } from '../../server/src/update/rules.ts';

export {
    assetName, compareVersions, isVersion, manifestText, PLATFORM, PRODUCT, VERSION_PATTERN,
} from '../../server/src/update/rules.ts';

async function sha256Of(path) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    return hash.digest('hex');
}

/** Reads the tarball, writes <tarball>.manifest.json and returns its path. */
export async function writeManifest(tarball, version, commit, unpackedSize, minFromVersion) {
    const text = manifestText({
        version, commit, minFromVersion, name: basename(tarball), size: statSync(tarball).size,
        sha256: await sha256Of(tarball), unpackedSize: /^\d+$/.test(unpackedSize) ? Number(unpackedSize) : NaN,
    });
    const out = `${tarball}.manifest.json`;
    writeFileSync(out, text, { flag: 'wx' });
    return out;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const args = process.argv.slice(2);
    if (args.length !== 5) {
        console.error('usage: release-manifest.mjs <tarball> <version> <commit> <unpackedSize> <minFromVersion>');
        process.exit(2);
    }
    try {
        console.log(await writeManifest(...args));
    } catch (error) {
        console.error(`release-manifest: ${error.message}`);
        process.exit(1);
    }
}
