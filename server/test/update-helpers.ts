// Throwaway keys and signed packages for the updater tests. Every key is made here, at test time, and never stored.
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { makeKeys, rawPublicKey, type Slot, type TrustedKey } from '../src/update/keys.ts';
import { Log } from '../src/update/log.ts';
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

export const INSTALLED = '1.9.0';
export const VERSION = '1.10.0';
export const MIN_FROM = '1.0.0';
export const COMMIT = 'c'.repeat(40);
/** For a test that does not look at what is logged. */
export const quiet = new Log({ out: () => {}, err: () => {} });

/** A folder for this test file, removed at the end. */
export function workFolder(): string {
    const dir = mkdtempSync(join(tmpdir(), 'il-update-test-'));
    after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

/** Runs body while every write through a file handle takes only its first byte, as the system may do. probe: a file it may make. */
export async function oneByteWrites(probe: string, body: () => Promise<void>): Promise<void> {
    const handle = await open(probe, 'w');
    const proto = Object.getPrototypeOf(handle) as FileHandle;
    await handle.close();
    const real = proto.write;
    let writes = 0;
    proto.write = function (this: FileHandle, buffer: Uint8Array, offset = 0, _length?: number, position?: number | null) {
        writes++;
        return (real as (b: Uint8Array, o: number, n: number, p?: number | null) => ReturnType<typeof real>).call(this, buffer, offset, 1, position);
    } as FileHandle['write'];
    try {
        await body();
    } finally {
        proto.write = real;
    }
    if (writes < 2) throw new Error('nothing was written through a file handle');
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
