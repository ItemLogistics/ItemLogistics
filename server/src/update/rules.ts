// The release rules shared by the build, the signing tool and the updater (docs/offline-updates.md, sections 3.1 and
// 3.3): the product and platform names, the version shape and order, the package name and the exact manifest text.
// This is the one copy: .forgejo/scripts/release-manifest.mjs (package-linux.sh, release.yml) and
// tools/sign-update.mjs import this file, Node strips the types. No imports at all, so the root updater can bundle it.

export const PRODUCT = 'itemlogistics';
export const PLATFORM = 'linux-x64';
// Three numbers of at most three digits, such as 1.0.0: the version of a release, and its tag is v<version>. What
// .forgejo/scripts/release-version.sh names a build between two releases (1.0.1-dev.12.g0be5171e) is no version here, so such
// a build is never signed and never installed as an update.
export const VERSION_PATTERN = /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/;

export const isVersion = (value: unknown): value is string => typeof value === 'string' && VERSION_PATTERN.test(value);
/** The version of a release from before 1.0, a date such as `26.1223.2006-il`: the updater skips such sets and entries. */
export const isOtherVersion = (value: unknown): boolean =>
    typeof value === 'string' && /^\d{2}\.\d{4}\.\d{4}-[a-z]+$/.test(value);

/** Release order by the three numbers, never as text (1.9.0 is before 1.10.0): below 0 when a is older than b, 0 when equal. */
export function compareVersions(a: string, b: string): number {
    if (!isVersion(a) || !isVersion(b)) throw new Error(`not a version: ${isVersion(a) ? b : a}`);
    const [x, y] = [a.split('.').map(Number), b.split('.').map(Number)];
    return x[0]! - y[0]! || x[1]! - y[1]! || x[2]! - y[2]!;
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
