// The keys the updater and the server trust: the two slots of trusted-keys.ts, plus test keys that only a test build carries
// (docs/update-signing.md). Every build replaces __TEST_UPDATE_KEYS__ with a constant: `npm run build` with
// undefined, so a normal bundle has no such name left to look up and a global of that name set before it runs
// changes nothing; a test build (TEST_UPDATE_KEYS for package-linux.sh) defines it again with its keys, and esbuild
// takes the last definition. Only the tests, which run these sources unbundled, see a global. Test key ids start
// with "test-", so the release check (.forgejo/scripts/check-trusted-keys.mjs) and `keys` of update.mjs and server.mjs show such a
// build at once.
import { createHash, createPublicKey, type KeyObject } from 'node:crypto';
import { TRUSTED_KEYS } from './trusted-keys.ts';

// esbuild's --define: undefined in a normal build, "<keyId>:<base64> <keyId>:<base64>" in a test build.
declare const __TEST_UPDATE_KEYS__: string | undefined;

export type Slot = 'current' | 'next' | 'test';

export interface TrustedKey {
    readonly keyId: string;
    readonly slot: Slot;
    readonly key: KeyObject;
    /** The first 16 bytes of the SHA-256 of the raw public key, in hex: to compare on another channel. */
    readonly fingerprint: string;
}

export const REAL_KEY_ID = /^il-\d{4}-[1-9]\d{0,2}$/;
export const TEST_KEY_ID = /^test-[a-z0-9-]{1,24}$/;
const BASE64_KEY = /^[A-Za-z0-9+/]{43}=$/;

/** The public key from the base64 of its 32 raw bytes; refuses anything else. */
export function publicKeyFrom(base64: string): KeyObject {
    if (!BASE64_KEY.test(base64)) throw new Error('a public key is the base64 of 32 bytes');
    const raw = Buffer.from(base64, 'base64');
    if (raw.length !== 32 || raw.toString('base64') !== base64) throw new Error('a public key is the base64 of 32 bytes');
    return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: raw.toString('base64url') }, format: 'jwk' });
}

/** The base64 of the 32 raw bytes of an Ed25519 public key (the form trusted-keys.ts holds). */
export function rawPublicKey(key: KeyObject): string {
    const jwk = key.export({ format: 'jwk' });
    if (jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519' || typeof jwk.x !== 'string') throw new Error('not an Ed25519 key');
    return Buffer.from(jwk.x, 'base64url').toString('base64');
}

export const fingerprintOf = (base64: string): string =>
    createHash('sha256').update(Buffer.from(base64, 'base64')).digest('hex').slice(0, 32);

export interface KeyEntry {
    readonly keyId: string;
    readonly slot: Slot;
    readonly publicKey: string;
}

/** Turns slot entries into keys; refuses bad ids, bad keys and a key id or public key used twice. */
export function makeKeys(entries: readonly KeyEntry[]): TrustedKey[] {
    const keys: TrustedKey[] = [];
    for (const { keyId, slot, publicKey } of entries) {
        const pattern = slot === 'test' ? TEST_KEY_ID : REAL_KEY_ID;
        if (!pattern.test(keyId)) throw new Error(`the ${slot} key id "${keyId}" does not match ${pattern.source}`);
        const fingerprint = fingerprintOf(publicKey);
        if (keys.some((k) => k.keyId === keyId || k.fingerprint === fingerprint)) {
            throw new Error(`the key ${keyId} is in the trusted keys twice`);
        }
        keys.push({ keyId, slot, key: publicKeyFrom(publicKey), fingerprint });
    }
    return keys;
}

/** "<keyId>:<base64> ..." as TEST_UPDATE_KEYS gives it; every id must be a test key id. */
export function parseTestKeys(text: string): KeyEntry[] {
    return text.split(/\s+/).filter(Boolean).map((item) => {
        const [keyId = '', publicKey = '', ...rest] = item.split(':');
        if (rest.length > 0 || !TEST_KEY_ID.test(keyId)) throw new Error(`not a test key "<test-...>:<base64>": ${item}`);
        return { keyId, slot: 'test' as const, publicKey };
    });
}

/** The committed slots, as entries. */
export function slotEntries(slots: typeof TRUSTED_KEYS): KeyEntry[] {
    const entries: KeyEntry[] = [];
    if (slots.current) entries.push({ ...slots.current, slot: 'current' });
    if (slots.next) entries.push({ ...slots.next, slot: 'next' });
    return entries;
}

/**
 * The slots of a trusted-keys.ts as text (tools/sign-update.mjs reads the file of a tagged commit with git show). Each
 * slot is one line, `current: null,` or `current: { keyId: '...', publicKey: '...' },`.
 */
export function parseTrustedKeysSource(text: string): typeof TRUSTED_KEYS {
    const slot = (name: string) => {
        const lines = text.split('\n').filter((line) => new RegExp(`^\\s*${name}:`).test(line));
        if (lines.length !== 1) throw new Error(`trusted-keys.ts has ${lines.length} lines for the slot ${name}`);
        const line = lines[0]!.trim();
        if (line === `${name}: null,`) return null;
        const m = line.match(new RegExp(`^${name}: \\{ keyId: '([^']*)', publicKey: '([^']*)' \\},$`));
        if (!m) throw new Error(`trusted-keys.ts: the slot ${name} is not on one line as documented: ${line}`);
        return { keyId: m[1]!, publicKey: m[2]! };
    };
    return { current: slot('current'), next: slot('next') };
}

let builtIn: TrustedKey[] | undefined;

/** The keys compiled into this program: the slots, then the test keys of a test build. */
export function builtInKeys(): TrustedKey[] {
    builtIn ??= makeKeys([
        ...slotEntries(TRUSTED_KEYS),
        ...parseTestKeys(typeof __TEST_UPDATE_KEYS__ === 'string' ? __TEST_UPDATE_KEYS__ : ''),
    ]);
    return builtIn;
}

/** `keys` of the updater and of the server: one JSON line for each key, which the release check reads. */
export const keyLines = (keys: readonly TrustedKey[]): string[] =>
    keys.map(({ keyId, slot, fingerprint }) => JSON.stringify({ keyId, slot, fingerprint }));

export const isTestBuild = (keys: readonly TrustedKey[] = builtInKeys()): boolean => keys.some((k) => k.slot === 'test');
