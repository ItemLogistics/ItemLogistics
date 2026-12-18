// Throwaway keys and signed packages for the updater tests. Every key is made here, at test time, and never stored.
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { makeKeys, rawPublicKey, type Slot, type TrustedKey } from '../src/update/keys.ts';
import { assetName, manifestText, serializeManifest, type Manifest } from '../src/update/rules.ts';

export interface TestKey {
    readonly keyId: string;
    readonly privateKey: KeyObject;
    readonly publicKey: string;
}

export function newKey(keyId: string): TestKey {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519');
    return { keyId, privateKey, publicKey: rawPublicKey(publicKey) };
}

export const trust = (...entries: [TestKey, Slot][]): TrustedKey[] =>
    makeKeys(entries.map(([k, slot]) => ({ keyId: k.keyId, slot, publicKey: k.publicKey })));

export const INSTALLED = '27.0101.1200-plus';
export const VERSION = '27.0115.0930-plus';
export const MIN_FROM = '26.1218.0014-plus';
export const COMMIT = 'c'.repeat(40);

/** A folder for this test file, removed at the end. */
export function workFolder(): string {
    const dir = mkdtempSync(join(tmpdir(), 'il-update-test-'));
    after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

/** Some bytes standing in for a package, written as <dir>/<asset name>, and the manifest of exactly them. */
export function writePackage(dir: string, version = VERSION, content = `package ${version}`): { path: string; manifest: string } {
    const path = join(dir, assetName(version));
    writeFileSync(path, content);
    const manifest = manifestText({
        version, commit: COMMIT, minFromVersion: MIN_FROM, name: assetName(version), size: Buffer.byteLength(content),
        sha256: createHash('sha256').update(content).digest('hex'), unpackedSize: 1000,
        notes: { en: 'Fixes the scanner.', de: 'Behebt den Scanner.' },
    });
    return { path, manifest };
}

/** The .sig.json text: the manifest signed by key, under keyId (by default the key's own id). */
export function signed(manifest: string, key: TestKey, keyId = key.keyId): string {
    const sig = sign(null, Buffer.from(manifest, 'utf8'), key.privateKey).toString('base64');
    return JSON.stringify({ manifest, keyId, sig });
}

/** A manifest with some fields changed, in exact form (so only the change itself can be refused). */
export function changed(manifest: string, change: (m: Manifest) => void): string {
    const m = JSON.parse(manifest) as Manifest;
    change(m);
    return serializeManifest(m);
}
