// A small file that others write and a request asks for (#103): looked at each time, read again only when it is another file or was
// changed. A link is not followed, and what is no regular file, or too large, counts as none.
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';

export interface Look<T> {
    /** Which file it was, and its state */
    readonly stamp: string;
    /** What parse made of it; null: nothing that can be used */
    readonly value: T | null;
}

/** The file as it is now; before: how it was at the last look, which comes back while nothing changed. null: there is none. */
export function look<T>(path: string, maxBytes: number, parse: (bytes: Buffer) => T | null, before: Look<T> | null): Look<T> | null {
    let fd: number;
    try {
        // A pipe in its place does not hold up the server
        fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    } catch {
        return null;
    }
    try {
        const stat = fstatSync(fd, { bigint: true });
        if (!stat.isFile() || stat.size > maxBytes) return null;
        const stamp = [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(' ');
        if (stamp === before?.stamp) return before;
        const bytes = Buffer.alloc(Number(stat.size));
        let length = 0;
        for (let read = -1; read !== 0 && length < bytes.length; length += read) read = readSync(fd, bytes, length, bytes.length - length, null);
        return { stamp, value: parse(bytes.subarray(0, length)) };
    } catch {
        return null;
    } finally {
        closeSync(fd);
    }
}
