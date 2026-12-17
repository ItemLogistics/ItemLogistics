// Writes the unsigned manifest of the product package (docs/offline-updates.md, section 3.1), beside it:
//
//   node .forgejo/scripts/release-manifest.mjs <tarball> <version> <commit> <unpackedSize> <minFromVersion>
//     -> <tarball>.manifest.json
//
// package-linux.sh runs it with the pinned Node of the package. The size and sha256 are computed here from the file,
// the rest is checked before anything is written. CI's file is the template: the signing step (phase P2) builds the
// final text with the same function, adds the notes, and signs those bytes. No dependencies, so the updater (which runs as root) can share these rules later.
import { createHash } from 'node:crypto';
import { createReadStream, statSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';

export const PRODUCT = 'itemlogistics';
export const PLATFORM = 'linux-x64';
// YY.MMDD.HHMM-<suffix>, as .forgejo/scripts/release-version.sh prints it; month, day, hour and minute must be real.
export const VERSION_PATTERN = /^\d{2}\.(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\.([01]\d|2[0-3])[0-5]\d-plus$/;

export const isVersion = (value) => typeof value === 'string' && VERSION_PATTERN.test(value);

/** Release order: below 0 when a is older than b, 0 when equal. The digits have a fixed width, so text order works. */
export function compareVersions(a, b) {
    if (!isVersion(a) || !isVersion(b)) throw new Error(`not a version: ${isVersion(a) ? b : a}`);
    return a < b ? -1 : a > b ? 1 : 0;
}

export const assetName = (version) => `${PRODUCT}-${version}-${PLATFORM}.tar.gz`;

/**
 * The manifest as exact text: fixed key order, one line and no final newline. CI writes it with empty notes; the
 * signing step calls it again with the notes, and the signature covers the bytes of that call.
 */
export function manifestText({
    version, commit, minFromVersion, name, size, sha256, unpackedSize, notes = { en: '', de: '' },
}) {
    if (!isVersion(version)) throw new Error(`not a version: ${version}`);
    if (!isVersion(minFromVersion)) throw new Error(`minFromVersion is not a version: ${minFromVersion}`);
    if (compareVersions(minFromVersion, version) > 0) throw new Error(`minFromVersion ${minFromVersion} is newer than ${version}`);
    if (!/^[0-9a-f]{40}$/.test(commit ?? '')) throw new Error(`not a full commit hash: ${commit}`);
    if (name !== assetName(version)) throw new Error(`the package is named ${name}, expected ${assetName(version)}`);
    if (!/^[0-9a-f]{64}$/.test(sha256 ?? '')) throw new Error(`not a sha256: ${sha256}`);
    for (const [key, value] of Object.entries({ size, unpackedSize })) {
        if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${key} is not a positive whole number: ${value}`);
    }
    const manifest = {
        format: 1, product: PRODUCT, platform: PLATFORM, version, commit, minFromVersion,
        file: { name, size, sha256, unpackedSize },
        notes: { en: String(notes.en ?? ''), de: String(notes.de ?? '') },
    };
    return JSON.stringify(manifest);
}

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
