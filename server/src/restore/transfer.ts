// The files of a restore and a backup on their way (#65 step 11): in a folder of their own, <data>/backups/transfer/<random>/
// (0700, the files 0600), which is deleted on every way out and at every start of the server. Not in the temporary folder: it
// may lie in memory, which a large backup and its rebuild would fill. The nightly archive, the updater's sets and migrate's
// tidying leave backups/ out.
import { createWriteStream, mkdirSync, rmSync, statfsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { isFull, type SpaceProbe } from '../db/backup.ts';
import { errorText } from '../log.ts';
import type { Log } from './copy.ts';

const MB = 1024 * 1024;
/** Beside what is counted: journals, the log, the app itself */
export const SPARE_BYTES = 16 * MB;

const base = (live: string): string => join(dirname(live), 'backups', 'transfer');

/** A new folder for one upload or download. */
export function transferFolder(live: string): string {
    const folder = join(base(live), randomUUID());
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    return folder;
}

/** It never throws: a file that stays must not turn a restore that is done into an error. */
export function removeFolder(folder: string, log: Log): void {
    try {
        rmSync(folder, { recursive: true, force: true });
    } catch (error) {
        log('warn', 'the files of an upload or a download could not be deleted', { event: 'transfer-left', folder, error: errorText(error) });
    }
}

/** At the start of the server: whatever is there belongs to a server that is gone. A backup it had begun may still
    be written to its end (command.ts); its deleted file takes the room until then. */
export const clearTransfers = (live: string, log: Log): void => removeFolder(base(live), log);

/** A folder with its MB free and needed. need no more than free: what was missing is not known. */
export interface Room {
    readonly folder: string;
    readonly free: number;
    readonly need: number;
    /** The folder for temporary files; else it is the data folder or in it */
    readonly temporary?: boolean;
}

export function roomIn(folder: string, bytes: number, statfs: SpaceProbe = statfsSync): Room & { readonly enough: boolean } {
    const s = statfs(folder);
    const free = Number(s.bavail) * Number(s.bsize), need = bytes + SPARE_BYTES;
    return { folder, free: Math.floor(free / MB), need: Math.ceil(need / MB), enough: free >= need };
}

/** For a step that failed for lack of room: what is free now, and what it needed (null: not known). It never throws. */
export function roomNow(folder: string, bytes: number | null, statfs?: SpaceProbe): Room {
    try {
        const { free, need } = roomIn(folder, bytes ?? 0, statfs);
        return { folder, free, need: bytes === null ? 0 : need };
    } catch {
        return { folder, free: 0, need: 0 };
    }
}

/** received: a whole body; empty; cut: the sender went away or said nothing more; large: more than the limit; full: no room on the disk */
export type Received = 'received' | 'empty' | 'cut' | 'large' | 'full';

class TooLarge extends Error {}
/** An error of the file, not of the sender */
const ofTheFile = (error: unknown): boolean => ['open', 'write', 'fsync', 'close'].includes(String((error as NodeJS.ErrnoException).syscall));

export interface ReceiveOptions {
    /** Sees every piece that is written, in order, as for a hash */
    readonly onPiece?: (piece: Uint8Array) => void;
    /** Whether the file is on the disk before it counts as received */
    readonly sync?: boolean;
    /** The tests give less than SILENT_MS */
    readonly silentMs?: number;
}

/** So long may a sender be silent: one whose connection broke without a word would otherwise hold up every other restore and update for hours. */
export const SILENT_MS = 3 * 60_000;

/** Writes the body of a request to a new file as it comes; length: what the request said, null when it said nothing. */
export async function receive(body: ReadableStream<Uint8Array> | null, file: string, limit: number, length: number | null,
    { onPiece, sync = false, silentMs = SILENT_MS }: ReceiveOptions = {}): Promise<Received> {
    if (body === null) return 'empty';
    let bytes = 0;
    const silent = new AbortController(), timer = setTimeout(() => silent.abort(), silentMs);
    const count = new Transform({
        transform(chunk: Uint8Array, _encoding, next) {
            timer.refresh();
            bytes += chunk.byteLength;
            if (bytes > limit) return next(new TooLarge());
            onPiece?.(chunk);
            next(null, chunk);
        },
    });
    try {
        await pipeline(Readable.fromWeb(body), count, createWriteStream(file, { flags: 'wx', mode: 0o600, flush: sync }), { signal: silent.signal });
    } catch (error) {
        if (error instanceof TooLarge) return 'large';
        if (isFull(error)) return 'full';
        if (ofTheFile(error)) throw error;
        return 'cut';
    } finally {
        clearTimeout(timer);
    }
    if (length !== null && bytes !== length) return 'cut';
    return bytes === 0 ? 'empty' : 'received';
}
