// A restore as the server runs it (#65 step 11): one child process prepares the uploaded file (`migrate --for-restore`), then,
// while the writes of the app wait (lib/db-access.ts holdWrites), a second one copies it into the data in use
// (command.ts). Both have a time limit. Whatever ends the second one, the data in use is the old or the new one, and this
// finds out which (settle.ts); a restore whose end is not known is never called done, nor called undone.
import { existsSync } from 'node:fs';
import { dirname, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { historyBytes } from '../audit/size.ts';
import { databaseBytes, isFull, type SpaceProbe } from '../db/backup.ts';
import { openDb } from '../db/sqlite.ts';
import { holdWrites, releaseWrites } from '../lib/db-access.ts';
import { errorText } from '../log.ts';
import { runner, type Line, type Ran, type Run } from './children.ts';
import { COPY_LIMIT_MS } from './command.ts';
import { emptyWal, newPreviousFile, type Log } from './copy.ts';
import { readStamps, sameData, settleSafetyCopy } from './settle.ts';
import { roomIn, roomNow, type Room } from './transfer.ts';

export interface Limits {
    /** For preparing the file: checked, rebuilt and written several times over, while the app goes on. Enough for 4096 MB on a slow disk */
    readonly prepareMs: number;
    readonly copyMs: number;
    /** How long to look at data in use that cannot be read just now */
    readonly lookMs: number;
}
export const LIMITS: Limits = { prepareMs: 40 * 60_000, copyMs: COPY_LIMIT_MS, lookMs: 10_000 };

export interface RestoreParts {
    readonly log: Log;
    /** The tests give some of these */
    readonly run?: Run;
    readonly limits?: Partial<Limits>;
    readonly statfs?: SpaceProbe;
}

/** Why nothing was restored; after every one but open the data in use is as it was. */
export type Problem =
    | { readonly code: 'not-intact' | 'timeout' | 'wipe-failed' | 'failed' | 'open' }
    | { readonly code: 'refused'; readonly reason: string }
    | { readonly code: 'room' | 'wipe-room'; readonly room: Room };
/** null: restored */
export type Outcome = Problem | null;

/** The folder of the upload is named as the data folder it lies in: it is gone by the time the message is read. */
function roomOf({ folder, free, need }: Line, data: string): Room {
    const where = String(folder ?? data), temporary = where !== data && !where.startsWith(data + sep);
    return { folder: temporary ? where : data, free: Number(free ?? 0), need: Number(need ?? 0), temporary };
}

/**
 * What the preparing says about a file it does not take (db/migrator.ts); a reason without a code is in the log only.
 * full: the room, when the disk got full on the way.
 */
function refusal({ timedOut, lines }: Ran, data: string, full: () => Room): Problem {
    if (timedOut) return { code: 'timeout' };
    const line = lines.findLast((l) => l.event === 'refused');
    switch (line?.code) {
        case 'restore-not-intact': return { code: 'not-intact' };
        case 'restore-room': return { code: 'room', room: roomOf(line, data) };
        case 'restore-wipe-room': return { code: 'wipe-room', room: roomOf(line, data) };
        case 'restore-full': return { code: 'room', room: full() };
        case 'restore-wipe-failed': return { code: 'wipe-failed' };
        case 'restore-refused': return { code: 'refused', reason: String(line.reason) };
        default: return { code: 'failed' };
    }
}

/**
 * Whether the data in use is that of the prepared file, by the stamps of the accounts. Data that cannot be read to its end
 * is the old, damaged one, as a copy always leaves a readable file. undefined: not known, also after another look.
 */
async function wasCopied(live: string, prepared: ReadonlyMap<number, string | null>, lookMs: number, log: Log): Promise<boolean | undefined> {
    for (const until = performance.now() + lookMs; ; await sleep(100)) {
        const now = readStamps(live);
        if (now === 'damaged') return false;
        if (!(now instanceof Error)) return sameData(now, prepared);
        if (performance.now() < until) continue;
        log('error', 'whether the backup was restored could not be found out', { event: 'restore-open', error: now.message });
        return undefined;
    }
}

/** After a copy that did not end by itself. */
function tidyWal(live: string, copied: boolean, log: Log): void {
    try {
        const db = openDb(live, { timeoutMs: 1_000 });
        try {
            emptyWal(db, live, copied, log);
        } finally {
            db.close();
        }
    } catch (error) {
        log('warn', 'the -wal file was not emptied after a restore', { event: 'restore-wal', error: errorText(error) });
    }
}

/**
 * Replaces the data in use with the uploaded file, which lies in a folder of its own and is changed on the way. It does not
 * look at the request any more: once the file is here, a visitor who leaves changes nothing.
 */
export async function restoreInto(live: string, upload: string, parts: RestoreParts): Promise<Outcome> {
    const { log, statfs } = parts;
    const run = parts.run ?? runner(log);
    const limits = { ...LIMITS, ...parts.limits };
    const work = dirname(upload), data = dirname(live);
    // What the preparing needs beside the file, as its own check counts it (db/backup.ts checkSpace)
    const toPrepare = 3 * databaseBytes(upload), full = (): Room => roomNow(data, toPrepare, statfs);

    const prepared = await run(['migrate', '--db', upload, '--for-restore'], work, limits.prepareMs);
    if (prepared.code !== 0 || !prepared.lines.some((l) => l.event === 'restore-ready')) return refusal(prepared, data, full);
    // Read here only now: it was checked and rebuilt, and holds no view and no triggers but our own
    const stamps = readStamps(upload, { untrusted: true });
    if (stamps === 'damaged' || stamps instanceof Error) {
        log('error', 'the prepared backup cannot be read', { event: 'restore-failed', error: stamps === 'damaged' ? stamps : stamps.message });
        if (isFull(stamps)) return { code: 'room', room: full() };
        return { code: 'failed' };
    }

    // The safety copy, then the -wal file and the growth of the data in use. The audit history of the data in use goes into the
    // prepared file (audit/carry.ts), for a moment also into its -wal file, then into that of the data in use. A disk that gets full there takes the app's last room
    const bytes = databaseBytes(live) + 2 * databaseBytes(upload) + 3 * historyBytes(live);
    const { enough, ...room } = roomIn(data, bytes, statfs);
    if (!enough) return { code: 'room', room };

    // One left over from before; when it must stay, there is no place for a new one
    settleSafetyCopy(live, log);
    if (existsSync(newPreviousFile(live))) return { code: 'failed' };

    // Until the end of this function, which comes in any case: the child and the look at the data each have a time limit
    holdWrites();
    try {
        const copy = await run(['restore', '--live', live, '--copy', upload], work, limits.copyMs);
        const said = copy.lines.some((l) => l.event === 'restored');
        const copied = said || await wasCopied(live, stamps, limits.lookMs, log);
        settleSafetyCopy(live, log, copied);
        if (!said && copied !== undefined) tidyWal(live, copied, log);
        if (copied === true) return null;
        if (copied === undefined) return { code: 'open' };
        if (copy.timedOut) return { code: 'timeout' };
        if (copy.lines.some((l) => l.code === 'restore-full')) return { code: 'room', room: roomNow(data, bytes, statfs) };
        return { code: 'failed' };
    } finally {
        releaseWrites();
    }
}
