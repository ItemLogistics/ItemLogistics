// Whether a restore has copied the backup into the data in use, and what becomes of its safety copy (#65 step 11).
//
// The preparing of a backup gives every account a new stamp (db/signin-data.ts). So the accounts of two files tell whether
// their data is the same: after a copy no account has the stamp it had before.
//
// <db>.bak.new becomes <db>.bak only when the new data is in; else it goes and the old .bak stays as it is, byte for byte:
// somebody who has restored a wrong backup and whose next try fails must not lose the good data in there. Without the
// parent's knowledge (a power cut, a server that was killed) the two files say what happened:
//
//   data in use   .bak.new                     what happened            done
//   readable      the same stamps              nothing was copied       .bak.new goes
//   readable      other stamps, or damaged     copied                   .bak.new becomes .bak
//   damaged       damaged too                  nothing was copied       .bak.new goes
//   damaged       readable                     damaged later            .bak.new becomes .bak.kept, an error names both
//   any other error, or being written          open                     nothing, a warning; the next start looks again
//
// Being written: the copying child of a server that was killed may need a moment to end, so nobody may write while this looks.
import { existsSync, renameSync } from 'node:fs';
import { dirname } from 'node:path';
import { all, openDb, run, type Db } from '../db/sqlite.ts';
import { errorText } from '../log.ts';
import { deleteDatabase, deleteJournals, flush, newPreviousFile, previousFile, unfinishedFile, type Log } from './copy.ts';

const SQLITE_BUSY = 5, SQLITE_CORRUPT = 11, SQLITE_NOTADB = 26;

const codeOf = (error: unknown): number => ((error as { errcode?: number }).errcode ?? 0) & 0xff;

/** The stamp of every account by its id; 'damaged': the file cannot be read to the end; an Error: not known now. */
export type Stamps = ReadonlyMap<number, string | null> | 'damaged' | Error;

export function readStamps(file: string, { untrusted = false } = {}): Stamps {
    try {
        const db = openDb(file, { readOnly: true, timeoutMs: 1_000, untrusted });
        try {
            return new Map(all(db, 'SELECT Id, SecurityStamp FROM Users').map((r) => [Number(r['Id']), r['SecurityStamp'] as string | null]));
        } finally {
            db.close();
        }
    } catch (error) {
        const code = codeOf(error);
        return code === SQLITE_CORRUPT || code === SQLITE_NOTADB ? 'damaged' : error instanceof Error ? error : new Error(String(error));
    }
}

/** Whether two files hold the same data: one account with the same stamp is enough, as others may have changed theirs since. */
export const sameData = (a: ReadonlyMap<number, string | null>, b: ReadonlyMap<number, string | null>): boolean =>
    (a.size === 0 && b.size === 0) || [...a].some(([id, stamp]) => b.has(id) && b.get(id) === stamp);

/** The name for a copy that is worth more than the one it would replace: .bak.kept, with a number when that is taken. */
function freeName(live: string): string {
    const name = `${live}.bak.kept`;
    for (let n = 1; ; n++) {
        const free = n === 1 ? name : `${name}-${n}`;
        if (!existsSync(free)) return free;
    }
}

function moveTo(from: string, to: string): void {
    // A journal left beside the file from before would be played into the new one, as if it belonged to it
    deleteJournals(to);
    renameSync(from, to);
    flush(dirname(to));
}

/** The rows of the table above; null: open. */
function whatHappened(live: string, kept: string): 'copied' | 'not copied' | 'damaged later' | Error {
    const [now, before] = [readStamps(live), readStamps(kept)];
    // Reading leaves the files of the -wal mode beside it
    deleteJournals(kept);
    if (now instanceof Error) return now;
    if (before instanceof Error) return before;
    if (now === 'damaged') return before === 'damaged' ? 'not copied' : 'damaged later';
    return before !== 'damaged' && sameData(now, before) ? 'not copied' : 'copied';
}

/** Looks while this holds the write lock of the data in use; an Error when somebody else keeps it. */
function whileNobodyWrites<T>(live: string, look: () => T): T | Error {
    let db: Db | null = null;
    try {
        try {
            // Opening a file that is not there would make an empty one
            if (existsSync(live)) run(db = openDb(live, { timeoutMs: 1_000 }), 'BEGIN IMMEDIATE');
        } catch (error) {
            if (codeOf(error) === SQLITE_BUSY) return error as Error;
            // Damaged or not to be opened: the look says which
        }
        return look();
    } finally {
        db?.close();
    }
}

/**
 * What becomes of <db>.bak.new. copied: whether the data in use was replaced, as the restore found out; without it (at every
 * start of the server, before it listens, and before a restore copies) the function finds out itself. It never throws.
 */
export function settleSafetyCopy(live: string, log: Log, copied?: boolean): void {
    const kept = newPreviousFile(live);
    try {
        deleteDatabase(unfinishedFile(live));
        if (!existsSync(kept)) return;
        const found = copied === undefined ? whileNobodyWrites(live, () => whatHappened(live, kept)) : copied ? 'copied' : 'not copied';
        if (found instanceof Error) {
            log('warn', 'whether a restore was finished is not known yet: its safety copy stays', { event: 'restore-open', file: kept, error: found.message });
        } else if (found === 'copied') {
            deleteJournals(kept);
            moveTo(kept, previousFile(live));
            log('info', 'the data from before the restore is kept', { event: 'restore-settled', copied: true, file: previousFile(live) });
        } else if (found === 'not copied') {
            deleteDatabase(kept);
            log('info', 'the safety copy of a restore that did not happen is deleted', { event: 'restore-settled', copied: false });
        } else {
            const free = freeName(live);
            moveTo(kept, free);
            log('error', 'the data in use is damaged; a readable copy of it was kept', { event: 'restore-damaged-later', file: live, copy: free });
        }
    } catch (error) {
        log('error', 'the safety copy of a restore could not be put in its place', { event: 'restore-open', file: kept, error: errorText(error) });
    }
}
