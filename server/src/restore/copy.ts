// The copying of a restore (#65 step 11), in the child process (command.ts): the data in use into the safety copy, then the
// prepared backup into the data in use. Both go in one step of SQLite's backup: with more steps, every write of another
// program would start the copy again from the beginning, on a busy site without an end.
//
// The file of the data in use is never replaced: connections that are still open would write their old pages into the new one.
// backup() copies the content in one transaction. Readers see the old data to the end, writers wait, and a process that is
// killed half way leaves the old data. While another program holds the write lock it waits without an end, so the parent
// (run.ts) gives it a time limit.
//
// Files beside the data in use: <db>.bak, the data as it was before the last restore; <db>.bak.new, the copy of a restore that
// is under way, always complete, which becomes .bak only once the new data is in (settle.ts); <db>.bak.tmp, one being written.
import { backup, type BackupProgressInfo } from 'node:sqlite';
import { closeSync, existsSync, fsyncSync, openSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { get, run, scalar, type Db } from '../db/sqlite.ts';
import { pendingFile } from '../db/wipe.ts';
import { errorText, type Fields, type Level } from '../log.ts';

export type Log = (level: Level, msg: string, fields?: Fields) => void;

/** Whether an error says that the disk is full. */
export const isFull = (error: unknown): boolean =>
    ((error as { errcode?: number }).errcode ?? 0) === 13 || /ENOSPC|EDQUOT/.test((error as NodeJS.ErrnoException).code ?? '');

/** Everything in one step; -1, which says the same in SQLite, is refused by node:sqlite. */
const ALL_PAGES = 2_147_483_647;
/** How often the safety copy is made when other programs write meanwhile. */
const TRIES = 3;

export const previousFile = (live: string): string => `${live}.bak`;
export const newPreviousFile = (live: string): string => `${live}.bak.new`;
export const unfinishedFile = (live: string): string => `${live}.bak.tmp`;

/** A journal that stays beside a file would be played into the next file of that name. */
export function deleteJournals(file: string): void {
    for (const end of ['-journal', '-wal', '-shm']) rmSync(`${file}${end}`, { force: true });
}
export function deleteDatabase(file: string): void {
    deleteJournals(file);
    rmSync(file, { force: true });
}

/** Puts what was written to a file, or the names in a folder, on the disk. */
export function flush(path: string): void {
    const fd = openSync(path, 'r');
    try {
        fsyncSync(fd);
    } finally {
        closeSync(fd);
    }
}

/** SQLite cannot change the page size of the data in use, so the prepared backup takes the one of the data in use. */
export function matchPageSize(copy: Db, live: Db): void {
    const size = Number(scalar(live, 'PRAGMA page_size'));
    if (Number(scalar(copy, 'PRAGMA page_size')) === size) return;
    for (const statement of ['PRAGMA journal_mode = DELETE', `PRAGMA page_size = ${size}`, 'VACUUM']) run(copy, statement);
}

/**
 * Copies the data in use to <db>.bak.new; <db>.bak is not touched. Copies the pages without reading what is in them, as the
 * data in use may be the damaged one. When another program wrote meanwhile it is made again, three times at most: a busy
 * site must not keep a restore from happening, and only the safety copy would lack those rows.
 */
export async function keepPrevious(db: Db, live: string, log: Log): Promise<void> {
    const temporary = unfinishedFile(live);
    try {
        for (let n = 1; ; n++) {
            deleteDatabase(temporary);
            // Made empty first, so that nobody can read it who cannot read the data in use
            closeSync(openSync(temporary, 'wx', statSync(live).mode & 0o777));
            const version = scalar(db, 'PRAGMA data_version');
            await backup(db, temporary, { rate: ALL_PAGES });
            if (scalar(db, 'PRAGMA data_version') === version) break;
            if (n === TRIES) {
                log('warn', 'another program wrote while the safety copy was made: its last rows may be missing there', { event: 'restore-copy-late' });
                break;
            }
        }
        flush(temporary);
        renameSync(temporary, newPreviousFile(live));
        flush(dirname(live));
    } catch (error) {
        // On a full disk, half a copy would leave no room for the app
        deleteDatabase(temporary);
        throw error;
    }
}

/** Puts the prepared backup into the data in use. rate and progress are for the tests: pages per step, and a call after each. */
export async function replaceData(copy: Db, live: string, rate = ALL_PAGES, progress?: (info: BackupProgressInfo) => void): Promise<void> {
    await backup(copy, live, { rate, ...(progress === undefined ? {} : { progress }) });
}

/**
 * Empties the -wal file, which has grown by the size of the copy, also when the copying failed. After a restore (`restored`)
 * the reminder of a wipe still owed (db/wipe.ts) goes too, once every page is in the file: the old pages are then only in
 * the .bak. While another connection reads the -wal file, or on an error, both stay as they are.
 */
export function emptyWal(db: Db, live: string, restored: boolean, log: Log): void {
    try {
        if (Number(get(db, 'PRAGMA wal_checkpoint(TRUNCATE)')?.['busy'] ?? 0) !== 0) return;
        const reminder = pendingFile(live);
        if (!restored || !existsSync(reminder)) return;
        rmSync(reminder);
        log('info', 'the restore replaced every page, so no wipe is owed any more', { event: 'wipe-settled', previous: previousFile(live) });
    } catch (error) {
        log('warn', 'the -wal file was not emptied after a restore', { event: 'restore-wal', error: errorText(error) });
    }
}
