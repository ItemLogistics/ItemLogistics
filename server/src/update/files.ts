// File helpers for code that runs as root: no symbolic link is ever followed (O_NOFOLLOW, lstat), new files are created
// with O_EXCL, and what must survive a power cut is synced, file and folder (docs/offline-updates.md, section 4.4).
import { createHash } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import { lstat, open, rename, rm, type FileHandle } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

const { O_RDONLY, O_WRONLY, O_CREAT, O_EXCL, O_NOFOLLOW, O_NONBLOCK, O_DIRECTORY } = constants;
const CHUNK = 1024 * 1024;

export const errno = (error: unknown): string | undefined => (error as NodeJS.ErrnoException)?.code;

/** lstat, or null when nothing is there. */
export async function lstatOrNull(path: string): Promise<Stats | null> {
    try {
        return await lstat(path);
    } catch (error) {
        if (errno(error) === 'ENOENT') return null;
        throw error;
    }
}

/** Syncs a folder, so that names created, renamed or removed in it survive a power cut. */
export async function syncDir(path: string): Promise<void> {
    const handle = await open(path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW);
    try {
        await handle.sync();
    } finally {
        await handle.close();
    }
}

/** Opens a regular file for reading without following a link or waiting on a FIFO; refuses anything else. */
export async function openForReading(path: string): Promise<{ handle: FileHandle; stat: Stats }> {
    const handle = await open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    const stat = await handle.stat();
    if (!stat.isFile()) {
        await handle.close();
        throw new Error(`${path} is not a regular file`);
    }
    return { handle, stat };
}

/** Creates a new file (never one that exists, never through a link) with the mode given. */
export const createNew = (path: string, mode: number): Promise<FileHandle> =>
    open(path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, mode);

/** Writes all of bytes at the position of file: one write may take less than it was given. */
export async function writeAll(file: Pick<FileHandle, 'write'>, bytes: Uint8Array): Promise<void> {
    for (let done = 0; done < bytes.length;) {
        const { bytesWritten } = await file.write(bytes, done, bytes.length - done, null);
        if (bytesWritten === 0) throw new Error(`nothing more could be written after ${done} of ${bytes.length} bytes`);
        done += bytesWritten;
    }
}

export interface Owner {
    readonly uid: number;
    readonly gid: number;
}

export interface Copied {
    readonly size: number;
    readonly sha256: string;
}

/**
 * Copies the regular file from to the new file to, hashing the bytes as they pass, and syncs it. max stops a file that
 * grows beyond what the caller allows; owner hands the copy to that user and group (root only). A file that is in the
 * way at `to` is an error, not overwritten.
 */
export async function copyHashed(
    from: string, to: string, mode: number, { max = Number.MAX_SAFE_INTEGER, owner }: { max?: number; owner?: Owner } = {},
): Promise<Copied> {
    const { handle: input, stat } = await openForReading(from);
    try {
        if (stat.size > max) throw new Error(`${from} is bigger than ${max} bytes`);
        const output = await createNew(to, mode);
        try {
            const hash = createHash('sha256');
            const buffer = Buffer.alloc(CHUNK);
            let size = 0;
            for (;;) {
                const { bytesRead } = await input.read(buffer, 0, buffer.length, size);
                if (bytesRead === 0) break;
                size += bytesRead;
                if (size > max) throw new Error(`${from} grew beyond ${max} bytes while it was copied`);
                const chunk = buffer.subarray(0, bytesRead);
                hash.update(chunk);
                await writeAll(output, chunk);
            }
            await output.chmod(mode);
            if (owner) await output.chown(owner.uid, owner.gid);
            await output.sync();
            return { size, sha256: hash.digest('hex') };
        } finally {
            await output.close();
        }
    } finally {
        await input.close();
    }
}

/** The sha256 and size of a regular file, read without following a link. */
export async function hashFile(path: string): Promise<Copied> {
    const { handle } = await openForReading(path);
    try {
        const hash = createHash('sha256');
        const buffer = Buffer.alloc(CHUNK);
        let size = 0;
        for (;;) {
            const { bytesRead } = await handle.read(buffer, 0, buffer.length, size);
            if (bytesRead === 0) break;
            size += bytesRead;
            hash.update(buffer.subarray(0, bytesRead));
        }
        return { size, sha256: hash.digest('hex') };
    } finally {
        await handle.close();
    }
}

/** Reads a small regular file as text, without following a link; null when it is not there. */
export async function readSmall(path: string, max = 64 * 1024): Promise<string | null> {
    let opened: { handle: FileHandle; stat: Stats };
    try {
        opened = await openForReading(path);
    } catch (error) {
        if (errno(error) === 'ENOENT') return null;
        throw error;
    }
    const { handle, stat } = opened;
    try {
        if (stat.size > max) throw new Error(`${path} is bigger than ${max} bytes`);
        const buffer = Buffer.alloc(stat.size);
        const { bytesRead } = await handle.read(buffer, 0, stat.size, 0);
        return buffer.subarray(0, bytesRead).toString('utf8');
    } finally {
        await handle.close();
    }
}

/** Writes a file whole or not at all: a new temporary file, synced, renamed over the old one, the folder synced. */
export async function writeAtomic(path: string, content: string | Buffer, mode: number): Promise<void> {
    const temp = join(dirname(path), `.${basename(path)}.new-${process.pid}`);
    await rm(temp, { force: true });
    const handle = await createNew(temp, mode);
    try {
        await handle.writeFile(content);
        await handle.chmod(mode);
        await handle.sync();
    } finally {
        await handle.close();
    }
    await rename(temp, path);
    await syncDir(dirname(path));
}

/** A time as 20261218T101500Z (UTC, fixed width, so names sort by time). */
export const stamp = (date = new Date()): string => date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
