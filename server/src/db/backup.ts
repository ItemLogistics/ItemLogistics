// The copy migrate makes before it changes a database: <data>/backups/<UTC time>-migrate-to-<head>.db, made with
// VACUUM INTO (a consistent snapshot that includes what is still in the -wal file, with no journal beside it), mode
// 0600 (the folder is made 0700 when migrate creates it), and checked with PRAGMA integrity_check before anything is
// changed. It is written under a .tmp name and renamed once checked, so a copy that a kill or a full disk stops half
// way never looks like a backup; a later backup removes such leftovers once they are an hour old. The newest three
// are kept.
// The copy of a PostgreSQL database (postgres/copy.ts) lies in the same folder under the same names, but is a SQLite file made row by row.
// Not part of the updater's backup sets nor of the nightly backup (both leave backups/ out).
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync, statfsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { integrityProblem } from './schema.ts';
import { openDb, run, type Db } from './sqlite.ts';

export interface SpaceProbe {
    (path: string): { bavail: number | bigint; bsize: number | bigint };
}

/** Too little room; `room` has the folder and its MB free and needed. */
export class SpaceError extends Error {
    readonly room: { readonly folder: string; readonly free: number; readonly need: number };
    constructor(message: string, room: SpaceError['room']) {
        super(message);
        this.room = room;
    }
}

const SQLITE_FULL = 13, SQLITE_IOERR_SHMSIZE = 4874;

/** Whether an error, or what somebody made of its text, says that the disk is full. The second code: no room for the -shm file. */
export function isFull(error: unknown): boolean {
    if (typeof error === 'string') return /disk is full|ENOSPC|EDQUOT/i.test(error);
    const { errcode, code, message } = (error ?? {}) as { errcode?: number; code?: unknown; message?: unknown };
    return errcode === SQLITE_FULL || errcode === SQLITE_IOERR_SHMSIZE || isFull(`${String(code)} ${String(message)}`);
}

const MB = 1024 * 1024;

/** The bytes of the database with its -wal file; 0 when the file is missing. */
export function databaseBytes(file: string): number {
    let bytes = 0;
    for (const name of [file, `${file}-wal`]) {
        try {
            bytes += statSync(name).size;
        } catch {
            // missing
        }
    }
    return bytes;
}

/** Refuses with a SpaceError unless the folder has this many bytes free; say: the text from what it has, such as "/data has 5 MB free", and the MB it needs. */
export function needRoom(folder: string, need: number, statfs: SpaceProbe = statfsSync, say: (has: string, needMb: number) => string): void {
    const s = statfs(folder), free = Number(s.bavail) * Number(s.bsize);
    if (free >= need) return;
    const room = { folder, free: Math.floor(free / MB), need: Math.ceil(need / MB) };
    throw new SpaceError(say(`${folder} has ${room.free} MB free`, room.need), room);
}

/**
 * Refuses unless the folder has room for the backup copy (the database's size), the rebuilt tables (the file grows by up
 * to their size, as the old pages become free pages) and the journal or -wal of the transaction (as much again): three
 * times its size and 16 MB. The copy of a restore (`forRestore`) is checked the same way; its refusal says so.
 */
export const checkSpace = (folder: string, bytes: number, statfs?: SpaceProbe, forRestore = false): void =>
    needRoom(folder, 3 * bytes + 16 * MB, statfs, (has, need) => (forRestore
        ? `${has}, bringing the copy to restore up to date needs ${need} MB: free some space and restore it again`
        : `${has}, the database needs ${need} MB for its backup and the rebuild: free some space and start again`));

/** 20261218T093000123Z: UTC with milliseconds, so the names sort by time. */
const stamp = (d: Date): string => d.toISOString().replace(/[-:.]/g, '');

/** Makes and checks the backup; returns its path. */
export const backupBeforeMigrate = (db: Db, file: string, head: string, now: Date, keep = 3): string =>
    newBackup(dirname(file), head, now, keep, (copy) => run(db, 'VACUUM INTO ?', copy));

/** Makes a file in the folder backups of the data folder: write fills an empty one, which is checked and only then gets its name; returns its path. */
export function newBackup(dataDir: string, head: string, now: Date, keep: number, write: (copy: string) => void): string {
    const folder = join(dataDir, 'backups');
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    let target = join(folder, `${stamp(now)}-migrate-to-${head}.db`);
    for (let n = 2; ; n++) {
        try {
            // Made empty first, so the copy has mode 0600 from the start; VACUUM INTO accepts an empty file.
            if (!existsSync(target)) {
                closeSync(openSync(`${target}.tmp`, 'wx', 0o600));
                break;
            }
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        }
        if (n > 99) throw new Error(`no free name for the backup in ${folder}`);
        target = join(folder, `${stamp(now)}-migrate-to-${head}-${n}.db`);
    }
    const temporary = `${target}.tmp`;
    try {
        write(temporary);
        const copy = openDb(temporary);    // to be written to: integrityProblem changes and takes back a damaged index
        try {
            const problem = integrityProblem(copy);
            if (problem) throw new Error(`the backup ${target} is not intact: ${problem}`);
        } finally {
            copy.close();
        }
        renameSync(temporary, target);
    } catch (error) {
        for (const name of [temporary, `${temporary}-journal`]) rmSync(name, { force: true });
        throw error;
    }
    prune(folder, keep, target);
    return target;
}

const OWN = /^(\d{8}T\d{9}Z)-migrate-to-[a-z0-9_]+(?:-(\d+))?\.db$/;
/** What a backup stopped half way (a kill, a full disk) leaves behind. */
const LEFTOVER = /^\d{8}T\d{9}Z-migrate-to-[a-z0-9_]+(?:-\d+)?\.db(?:\.tmp(?:-journal)?|-journal)$/;

const HOUR = 3_600_000;
const mtime = (path: string): number | undefined => {
    try {
        return statSync(path).mtimeMs;
    } catch {
        return undefined;
    }
};

/** Keeps the newest `keep` migrate backups (at least the one just made), by the time and number in their names. */
function prune(folder: string, keep: number, made: string): void {
    const order = (name: string): string => {
        const [, time, n] = OWN.exec(name)!;
        return `${time}-${(n ?? '1').padStart(3, '0')}`;
    };
    const names = readdirSync(folder);
    const own = names.filter((n) => OWN.test(n)).sort((a, b) => (order(a) < order(b) ? 1 : -1));
    const old = own.filter((n) => join(folder, n) !== made).slice(Math.max(1, keep) - 1);
    // A leftover is removed once it is an hour old: a younger one may be the copy another migrate is still writing
    const stale = names.filter((n) => LEFTOVER.test(n) && Date.now() - (mtime(join(folder, n)) ?? Date.now()) > HOUR);
    for (const name of [...old, ...stale]) rmSync(join(folder, name), { force: true });
}
