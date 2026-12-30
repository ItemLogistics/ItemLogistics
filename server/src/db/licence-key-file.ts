// The file with the key that encrypts the licence keys (#459, stock/licence-key.ts): licence.key in the data folder. Who has only the database, or a copy
// of it, cannot read a licence key. Without the file nobody can, so the app never replaces or removes one, and neither does the updater
// (update/backup.ts): an admin may add to it, and what stands in it stays.
//
// A line for each key: its id, the first 8 hexadecimal digits of the SHA-256 of its bytes, and its 32 bytes in 64 digits. Empty lines and those that
// begin with # say nothing. The first key encrypts, each of them decrypts, so the line of an older file can be added below. A line that is
// neither makes the whole file one that cannot be read: nothing new is encrypted then, and it is left as it is.
//
// It is made when the first licence key is stored, whole or not at all, and never in the place of anything that has its name, also a link that leads nowhere.
// It is read each time it is needed, so a file that is put back needs no restart. Imports only node: modules, as the updater uses its name.
import { createHash, randomBytes } from 'node:crypto';
import { closeSync, constants, fstatSync, fsyncSync, linkSync, openSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const LICENCE_KEY_FILE = 'licence.key';
/** Its name until it is written to its end. Every writer has one of its own, so none is in the way of another. */
const draftName = (): string => `.${LICENCE_KEY_FILE}.${randomBytes(8).toString('hex')}.new`;
export const isKeyFileDraft = (name: string): boolean => /^\.licence\.key\.[0-9a-f]{16}\.new$/.test(name);
export const KEY_FILE_MAX_BYTES = 64 * 1024;

export interface FileKey {
    /** What the licence keys encrypted with it name it by */
    readonly id: string;
    readonly bytes: Buffer;
}
export interface KeyFile {
    /** At least one; the first encrypts */
    readonly keys: readonly FileKey[];
    /** Others than its owner may read or change it */
    readonly isOpen: boolean;
}
/** The file cannot be read or made. The message says why and never has anything of its content. */
export class KeyFileError extends Error {}

const codeOf = (error: unknown): string => String((error as NodeJS.ErrnoException).code ?? 'an unknown error');
const idOf = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex').slice(0, 8);
const LINE = /^([0-9a-f]{8})[ \t]+([0-9a-f]{64})$/i;

function keysIn(text: string): FileKey[] {
    const keys: FileKey[] = [];
    for (const [i, line] of text.split('\n').entries()) {
        const said = line.trim();
        if (said === '' || said.startsWith('#')) continue;
        const [, id, hex] = LINE.exec(said) ?? [], bytes = Buffer.from(hex ?? '', 'hex');
        if (id === undefined || idOf(bytes) !== id.toLowerCase()) throw new KeyFileError(`line ${i + 1} of ${LICENCE_KEY_FILE} is no key`);
        keys.push({ id: id.toLowerCase(), bytes });
    }
    if (keys.length === 0) throw new KeyFileError(`${LICENCE_KEY_FILE} has no key`);
    return keys;
}

/** null: there is none. Everything else at its name that is no file with keys is a KeyFileError. */
export function readKeyFile(dataDir: string): KeyFile | null {
    let fd: number;
    try {
        // A link is not followed, and a pipe in its place does not hold up the server
        fd = openSync(join(dataDir, LICENCE_KEY_FILE), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    } catch (error) {
        if (codeOf(error) === 'ENOENT') return null;
        throw new KeyFileError(codeOf(error) === 'ELOOP' ? `${LICENCE_KEY_FILE} is a link` : `${LICENCE_KEY_FILE} cannot be opened (${codeOf(error)})`);
    }
    try {
        const stat = fstatSync(fd);
        if (!stat.isFile()) throw new KeyFileError(`${LICENCE_KEY_FILE} is no file`);
        const bytes = Buffer.alloc(KEY_FILE_MAX_BYTES + 1);
        let length = 0;
        for (let read = -1; read !== 0 && length < bytes.length; length += read) read = readSync(fd, bytes, length, bytes.length - length, null);
        if (length > KEY_FILE_MAX_BYTES) throw new KeyFileError(`${LICENCE_KEY_FILE} is larger than ${KEY_FILE_MAX_BYTES} bytes`);
        return { keys: keysIn(bytes.toString('utf8', 0, length)), isOpen: (stat.mode & 0o077) !== 0 };
    } catch (error) {
        throw error instanceof KeyFileError ? error : new KeyFileError(`${LICENCE_KEY_FILE} cannot be read (${codeOf(error)})`);
    } finally {
        closeSync(fd);
    }
}

function sync(path: string, flags: number): void {
    const fd = openSync(path, constants.O_RDONLY | flags);
    try {
        fsyncSync(fd);
    } catch (error) {
        // Nothing waits to be written where nothing can be
        if (!['EROFS', 'EINVAL'].includes(codeOf(error))) throw error;
    } finally {
        closeSync(fd);
    }
}

/** Another writer can be faster, also in another process: then its file is the one, and this one is gone. */
function makeKeyFile(dataDir: string): void {
    const draft = join(dataDir, draftName()), bytes = randomBytes(32);
    try {
        const fd = openSync(draft, 'wx', 0o600);
        try {
            writeFileSync(fd, `# The key of the licence keys in the database. Without this file they cannot be read: keep a copy, and never remove a line.\n${idOf(bytes)} ${bytes.toString('hex')}\n`);
            fsyncSync(fd);
        } finally {
            closeSync(fd);
        }
        // Not a rename, which would replace what is there
        linkSync(draft, join(dataDir, LICENCE_KEY_FILE));
    } catch (error) {
        if (codeOf(error) !== 'EEXIST') throw new KeyFileError(`${LICENCE_KEY_FILE} cannot be made (${codeOf(error)})`);
    } finally {
        try {
            rmSync(draft, { force: true });
        } catch {
            // Nothing reads it, and only the owner could
        }
    }
}

/** The file to encrypt with, made when there is none. It is on the disk when this returns, so what is encrypted with it can be saved. */
export function keyFileToEncrypt(dataDir: string): KeyFile {
    let file = readKeyFile(dataDir);
    if (file === null) {
        makeKeyFile(dataDir);
        file = readKeyFile(dataDir);
    }
    if (file === null) throw new KeyFileError(`${LICENCE_KEY_FILE} is gone again`);
    try {
        // Also one that somebody has just put back
        sync(join(dataDir, LICENCE_KEY_FILE), constants.O_NOFOLLOW | constants.O_NONBLOCK);
        sync(dataDir, constants.O_DIRECTORY);
    } catch (error) {
        throw new KeyFileError(`${LICENCE_KEY_FILE} cannot be written to the disk (${codeOf(error)})`);
    }
    return file;
}
