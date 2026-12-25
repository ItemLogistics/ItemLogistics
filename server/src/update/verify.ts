// The checks of docs/offline-updates.md, section 3.2, steps 1 to 5, in that order. The same code serves the CLI now
// and the web handler and the root updater later. Every refusal is an UpdateRefused with the step and a plain message.
import { createHash, verify as verifySignature } from 'node:crypto';
import { constants } from 'node:fs';
import { open, type FileHandle } from 'node:fs/promises';
import type { TrustedKey } from './keys.ts';
import { assetName, compareVersions, isVersion, PLATFORM, PRODUCT, serializeManifest, type Manifest } from './rules.ts';
import type { Code } from './web-files.ts';

/** The .sig.json is small (section 3.1); a bigger file is refused before it is read. */
export const MAX_SIG_FILE = 4096;
export const MAX_PACKAGE = 2 * 1024 ** 3;
export const MAX_UNPACKED = 8 * 1024 ** 3;
const MAX_NOTE = 1500;

/** The name of a refusal, for whoever cannot use its sentence (the list with its meanings: web-files.ts). */
export type RefusalCode = Code;

export interface Refusal {
    readonly code?: RefusalCode;
    /** With the code space: what is needed and what is free, the numbers of the message. */
    readonly needMb?: number;
    readonly freeMb?: number;
}

const CODE_OF_STEP: readonly (RefusalCode | undefined)[] = [undefined, 'signature', 'signature', 'signature', 'older', 'package', 'package'];

/** A refusal: the check it failed (1 to 6, 0 for every other reason), a plain message, and its name when it has one. */
export class UpdateRefused extends Error implements Refusal {
    readonly step: number;
    readonly code?: RefusalCode;
    readonly needMb?: number;
    readonly freeMb?: number;
    constructor(step: number, message: string, refusal: Refusal = {}) {
        super(message);
        this.step = step;
        this.code = refusal.code ?? CODE_OF_STEP[step];
        this.needMb = refusal.needMb;
        this.freeMb = refusal.freeMb;
    }
}

/** The name and the numbers of a refusal, without its message. */
export const refusalOf = ({ code, needMb, freeMb }: UpdateRefused): Refusal => ({ code, needMb, freeMb });

const refuse = (step: number, message: string): never => {
    throw new UpdateRefused(step, message);
};

type Json = Record<string, unknown>;

function object(value: unknown, what: string, keys: readonly string[]): Json {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return refuse(1, `${what} is not a JSON object`);
    const have = Object.keys(value);
    const unknown = have.filter((k) => !keys.includes(k));
    if (unknown.length > 0) refuse(1, `${what} has unknown fields: ${unknown.join(', ')}`);
    const missing = keys.filter((k) => !have.includes(k));
    if (missing.length > 0) refuse(1, `${what} lacks the fields: ${missing.join(', ')}`);
    return value as Json;
}

function parse(text: string, what: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return refuse(1, `${what} is not JSON`);
    }
}

const text = (value: unknown, what: string, pattern?: RegExp): string =>
    typeof value === 'string' && (!pattern || pattern.test(value)) ? value : refuse(1, `${what} is not valid`);

const whole = (value: unknown, what: string, max: number): number =>
    Number.isSafeInteger(value) && (value as number) > 0 && (value as number) <= max
        ? value as number : refuse(1, `${what} is not a whole number from 1 to ${max}`);

export interface SignedFile {
    readonly manifest: string;
    readonly keyId: string;
    readonly sig: Buffer;
}

/** Step 1, the .sig.json: { "manifest": "<text>", "keyId": "...", "sig": "<base64 of 64 bytes>" } and nothing else. */
export function parseSignedFile(content: string): SignedFile {
    if (Buffer.byteLength(content) > MAX_SIG_FILE) refuse(1, `the .sig.json is bigger than ${MAX_SIG_FILE} bytes`);
    const o = object(parse(content, 'the .sig.json'), 'the .sig.json', ['manifest', 'keyId', 'sig']);
    const manifest = text(o.manifest, 'the manifest in the .sig.json');
    const keyId = text(o.keyId, 'the keyId', /^[a-z0-9-]{1,40}$/);
    const sigText = text(o.sig, 'the signature', /^[A-Za-z0-9+/]{86}==$/);
    const sig = Buffer.from(sigText, 'base64');
    if (sig.length !== 64 || sig.toString('base64') !== sigText) refuse(1, 'the signature is not 64 bytes of base64');
    return { manifest, keyId, sig };
}

/** Step 1, the manifest: the fields of section 3.1 with their types, and exactly the bytes they serialize to. */
export function parseManifest(content: string): Manifest {
    const o = object(parse(content, 'the manifest'), 'the manifest',
        ['format', 'product', 'platform', 'version', 'commit', 'minFromVersion', 'file', 'notes']);
    if (o.format !== 1) refuse(1, `the manifest has format ${JSON.stringify(o.format)}; this updater reads format 1`);
    const file = object(o.file, 'the manifest\'s file', ['name', 'size', 'sha256', 'unpackedSize']);
    const notes = object(o.notes, 'the manifest\'s notes', ['en', 'de']);
    const manifest: Manifest = {
        format: 1,
        product: text(o.product, 'the product'),
        platform: text(o.platform, 'the platform'),
        version: isVersion(o.version) ? o.version : refuse(1, `the version ${JSON.stringify(o.version)} is not a release version`),
        commit: text(o.commit, 'the commit', /^[0-9a-f]{40}$/),
        minFromVersion: isVersion(o.minFromVersion) ? o.minFromVersion : refuse(1, 'minFromVersion is not a release version'),
        file: {
            name: text(file.name, 'the file name', /^[A-Za-z0-9._-]{1,200}$/),
            size: whole(file.size, 'the file size', MAX_PACKAGE),
            sha256: text(file.sha256, 'the sha256', /^[0-9a-f]{64}$/),
            unpackedSize: whole(file.unpackedSize, 'the unpacked size', MAX_UNPACKED),
        },
        notes: { en: text(notes.en, 'the English notes'), de: text(notes.de, 'the German notes') },
    };
    if (manifest.notes.en.length > MAX_NOTE || manifest.notes.de.length > MAX_NOTE) refuse(1, 'the notes are too long');
    if (serializeManifest(manifest) !== content) refuse(1, 'the manifest is not in its exact form (spacing, order or repeated fields)');
    return manifest;
}

export interface Verified {
    readonly manifest: Manifest;
    readonly key: TrustedKey;
}

/** Steps 1 to 3: shape, the signature by a trusted key, product and platform. Nothing from the file chooses the key. */
export function checkSigned(sigFile: string, keys: readonly TrustedKey[]): Verified {
    const signed = parseSignedFile(sigFile);
    const manifest = parseManifest(signed.manifest);
    if (keys.length === 0) refuse(2, 'this updater trusts no signing key (a build without keys); it cannot verify updates');
    const key = keys.find((k) => k.keyId === signed.keyId)
        ?? refuse(2, `signed with the key ${signed.keyId}, which this updater does not trust `
            + `(it trusts ${keys.map((k) => k.keyId).join(', ')})`);
    if (!verifySignature(null, Buffer.from(signed.manifest, 'utf8'), key.key, signed.sig)) {
        refuse(2, `the signature does not match the manifest and the key ${key.keyId}: the file was changed or signed with another key`);
    }
    if (manifest.product !== PRODUCT) refuse(3, `the update is for the product "${manifest.product}", not ${PRODUCT}`);
    if (manifest.platform !== PLATFORM) refuse(3, `the update is for the platform "${manifest.platform}", not ${PLATFORM}`);
    if (manifest.file.name !== assetName(manifest.version)) {
        refuse(3, `the manifest names the file ${manifest.file.name}, expected ${assetName(manifest.version)}`);
    }
    return { manifest, key };
}

export interface VersionOptions {
    /** apply --reinstall (P3): the same version again. */
    readonly reinstall?: boolean;
    /** apply --allow-downgrade (P3, CLI only): an older version. */
    readonly allowDowngrade?: boolean;
}

/** Step 4: newer than the installed version only, and the installed version is at least minFromVersion. */
export function checkVersions(manifest: Manifest, installed: string, options: VersionOptions = {}): void {
    if (!isVersion(installed)) refuse(4, `the installed version "${installed}" is not a release version`);
    if (compareVersions(manifest.minFromVersion, manifest.version) > 0) {
        refuse(4, `minFromVersion ${manifest.minFromVersion} is newer than the update ${manifest.version}`);
    }
    const order = compareVersions(manifest.version, installed);
    if (order === 0 && !options.reinstall) refuse(4, `${manifest.version} is already installed`);
    if (order < 0 && !options.allowDowngrade) refuse(4, `${manifest.version} is older than the installed ${installed}`);
    if (compareVersions(installed, manifest.minFromVersion) < 0) {
        refuse(4, `${manifest.version} updates only from ${manifest.minFromVersion} or newer; this server runs ${installed}. `
            + `Install ${manifest.minFromVersion} or a later release first.`);
    }
}

export interface OpenFile {
    readonly handle: FileHandle;
    readonly size: number;
}

/** For a file from the inbox: the user it must belong to and the names it may have. */
export interface FileRule {
    readonly owner: number;
    readonly links: 1;
}

/**
 * Opens a file the way root must (section 4.2): no symbolic link followed, no waiting on a FIFO, a regular file only,
 * at most max bytes. With a rule also only a file of that owner with this one name; every refusal then has the code
 * request. The caller closes the handle.
 */
export async function openRegular(path: string, max: number, step: number, rule?: FileRule): Promise<OpenFile> {
    const refuse = (why: string): never => {
        throw new UpdateRefused(step, `${path} ${why}`, rule ? { code: 'request' } : {});
    };
    let handle: FileHandle;
    try {
        handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        const why = code === 'ELOOP' ? 'is a symbolic link' : code === 'ENOENT' ? 'does not exist' : `cannot be opened (${code})`;
        return refuse(why);
    }
    const stat = await handle.stat();
    const why = !stat.isFile() ? 'is not a regular file'
        : rule && stat.uid !== rule.owner ? `belongs to the user ${stat.uid}, not to ${rule.owner}`
        : rule && stat.nlink !== rule.links ? `has ${stat.nlink} names, not one`
        : stat.size > max ? `is bigger than ${max} bytes` : null;
    if (why !== null) {
        await handle.close();
        return refuse(why);
    }
    return { handle, size: stat.size };
}

/** Reads a .sig.json through openRegular. */
export async function readSignedFile(path: string, rule?: FileRule): Promise<string> {
    const { handle, size } = await openRegular(path, MAX_SIG_FILE, 1, rule);
    try {
        const buffer = Buffer.alloc(size);
        const { bytesRead } = await handle.read(buffer, 0, size, 0);
        const content = buffer.subarray(0, bytesRead);
        return new TextDecoder('utf-8', { fatal: true }).decode(content);
    } catch (error) {
        return refuse(1, error instanceof TypeError ? 'the .sig.json is not UTF-8' : String(error));
    } finally {
        await handle.close();
    }
}

/** Step 5: the size, then the sha256 of the bytes as read now. */
export async function checkPackage(path: string, manifest: Manifest): Promise<void> {
    const { handle, size } = await openRegular(path, MAX_PACKAGE, 5);
    try {
        if (size !== manifest.file.size) refuse(5, `${path} has ${size} bytes, the manifest says ${manifest.file.size}`);
        const hash = createHash('sha256');
        const buffer = Buffer.alloc(1024 * 1024);
        let total = 0;
        for (;;) {
            const { bytesRead } = await handle.read(buffer, 0, buffer.length, total);
            if (bytesRead === 0) break;
            total += bytesRead;
            if (total > manifest.file.size) break;
            hash.update(buffer.subarray(0, bytesRead));
        }
        if (total !== manifest.file.size) refuse(5, `${path} changed its size while it was read`);
        if (hash.digest('hex') !== manifest.file.sha256) {
            refuse(5, `the sha256 of ${path} is not the one the manifest names: the package was changed`);
        }
    } finally {
        await handle.close();
    }
}
