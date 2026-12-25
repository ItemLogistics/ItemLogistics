// The download of a backup (#65 step 11): the command `backup` (command.ts) writes a complete copy into a folder of its own
// (transfer.ts), which is opened and deleted at once; the open file is what the visitor gets, so nothing is left behind,
// whatever happens on the way. One after the other, as each needs the room of the whole database for a moment.
import { createReadStream, fstatSync, openSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { databaseBytes, type SpaceProbe } from '../db/backup.ts';
import { errorText } from '../log.ts';
import { runner, type Run } from './children.ts';
import type { Log } from './copy.ts';
import { removeFolder, roomIn, transferFolder, type Room } from './transfer.ts';

/** Long enough for a database of 4096 MB on a slow disk. */
export const BACKUP_LIMIT_MS = 20 * 60_000;

export interface BackupParts {
    readonly log: Log;
    /** The tests give some of these */
    readonly run?: Run;
    readonly statfs?: SpaceProbe;
    readonly limitMs?: number;
}

/** fd: the open file, to be closed by the caller or given to contentOf; left: the visitor went away before it was made; the reason of failed is in the log */
export type Backup = { readonly fd: number; readonly bytes: number } | { readonly room: Room } | 'left' | 'failed';

let last: Promise<unknown> = Promise.resolve();

async function make(live: string, { log, run = runner(log), statfs, limitMs = BACKUP_LIMIT_MS }: BackupParts): Promise<Backup> {
    let folder: string | null = null;
    try {
        const { enough, ...room } = roomIn(dirname(live), databaseBytes(live), statfs);
        if (!enough) return { room };
        folder = transferFolder(live);
        const to = join(folder, 'backup.db');
        const { code, lines } = await run(['backup', '--live', live, '--to', to], folder, limitMs);
        if (code !== 0) return lines.some((l) => l.code === 'restore-full') ? { room: { ...room, free: roomIn(dirname(live), 0, statfs).free } } : 'failed';
        const fd = openSync(to, 'r');
        return { fd, bytes: fstatSync(fd).size };
    } catch (error) {
        log('error', 'the backup could not be made', { event: 'backup-failed', error: errorText(error) });
        return 'failed';
    } finally {
        if (folder !== null) removeFolder(folder, log);
    }
}

/** The file as a body, closed at its end or when the visitor leaves. By number: a FileHandle of a body nobody ever read would be
    an uncaught error once it is collected, which ends the server. */
export const contentOf = (fd: number): ReadableStream<Uint8Array> => Readable.toWeb(createReadStream('', { fd })) as ReadableStream<Uint8Array>;

export function makeBackup(live: string, signal: AbortSignal, parts: BackupParts): Promise<Backup> {
    const mine = last.then(() => (signal.aborted ? 'left' as const : make(live, parts)));
    last = mine.catch(() => {});
    return mine;
}
