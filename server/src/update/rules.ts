// The release rules shared by the build, the signing tool and the updater (docs/offline-updates.md, sections 3.1 and
// 3.3): the product and platform names, the version shape and order, the package name and the exact manifest text.
// This is the one copy: .forgejo/scripts/release-manifest.mjs (package-linux.sh, release.yml) and
// tools/sign-update.mjs import this file, Node strips the types. No imports at all, so the root updater can bundle it.

export const PRODUCT = 'itemlogistics';
export const PLATFORM = 'linux-x64';
// YY.MMDD.HHMM-<suffix>, as .forgejo/scripts/release-version.sh prints it; month, day, hour and minute must be real.
// The suffix is SUFFIX in that script (decision D8); tests/scripts/release-version.test.mjs keeps them in step.
export const VERSION_PATTERN = /^\d{2}\.(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\.([01]\d|2[0-3])[0-5]\d-il$/;

export const isVersion = (value: unknown): value is string => typeof value === 'string' && VERSION_PATTERN.test(value);
/** The shape with another suffix (`-plus`, before D8): not ours to judge; the updater skips such sets and entries. */
export const isOtherVersion = (value: unknown): boolean =>
    typeof value === 'string' && /^\d{2}\.\d{4}\.\d{4}-[a-z]+$/.test(value) && !isVersion(value);

/** Release order: below 0 when a is older than b, 0 when equal. The digits have a fixed width, so text order works. */
export function compareVersions(a: string, b: string): number {
    if (!isVersion(a) || !isVersion(b)) throw new Error(`not a version: ${isVersion(a) ? b : a}`);
    return a < b ? -1 : a > b ? 1 : 0;
}

export const assetName = (version: string): string => `${PRODUCT}-${version}-${PLATFORM}.tar.gz`;

export interface Notes {
    en: string;
    de: string;
}

export interface Manifest {
    format: number;
    product: string;
    platform: string;
    version: string;
    commit: string;
    minFromVersion: string;
    file: { name: string; size: number; sha256: string; unpackedSize: number };
    notes: Notes;
}

/**
 * The manifest's bytes: fixed key order, one line, no final newline, nothing checked. The updater compares the signed
 * text with this text of what it parsed, so a manifest with other spacing, key order or duplicate keys is refused.
 */
export function serializeManifest(m: Manifest): string {
    return JSON.stringify({
        format: m.format, product: m.product, platform: m.platform, version: m.version, commit: m.commit,
        minFromVersion: m.minFromVersion,
        file: { name: m.file.name, size: m.file.size, sha256: m.file.sha256, unpackedSize: m.file.unpackedSize },
        notes: { en: m.notes.en, de: m.notes.de },
    });
}

export interface ManifestFields {
    version: string;
    commit: string;
    minFromVersion: string;
    name: string;
    size: number;
    sha256: string;
    unpackedSize: number;
    notes?: Partial<Notes>;
}

/**
 * The manifest as exact text, after checking every value. CI writes it with empty notes; the signing step calls it
 * again with the notes, and the signature covers the bytes of that call.
 */
export function manifestText(fields: ManifestFields): string {
    const { version, commit, minFromVersion, name, size, sha256, unpackedSize, notes = { en: '', de: '' } } = fields;
    if (!isVersion(version)) throw new Error(`not a version: ${version}`);
    if (!isVersion(minFromVersion)) throw new Error(`minFromVersion is not a version: ${minFromVersion}`);
    if (compareVersions(minFromVersion, version) > 0) throw new Error(`minFromVersion ${minFromVersion} is newer than ${version}`);
    if (!/^[0-9a-f]{40}$/.test(commit ?? '')) throw new Error(`not a full commit hash: ${commit}`);
    if (name !== assetName(version)) throw new Error(`the package is named ${name}, expected ${assetName(version)}`);
    if (!/^[0-9a-f]{64}$/.test(sha256 ?? '')) throw new Error(`not a sha256: ${sha256}`);
    for (const [key, value] of Object.entries({ size, unpackedSize })) {
        if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`${key} is not a positive whole number: ${value}`);
    }
    return serializeManifest({
        format: 1, product: PRODUCT, platform: PLATFORM, version, commit, minFromVersion,
        file: { name, size, sha256, unpackedSize },
        notes: { en: String(notes.en ?? ''), de: String(notes.de ?? '') },
    });
}
