// The wipe after a migration that removed data that must not stay on the disk (its `wipe`), such as a password or a key of an
// outside service, and what such a migration deletes with. PRAGMA secure_delete zeroes only what is
// freed while it is on; text freed before (rows a cascade deleted, a value overwritten in place) can sit in free pages
// and freeblocks. VACUUM writes every page anew, so no old cell survives in the file, and PRAGMA
// wal_checkpoint(TRUNCATE) then copies the -wal file back and empties it. Runs after COMMIT: the data is ready either
// way, so at a start any failure (too little room, another program reading, a full disk, an I/O error) is a warning
// "wipe-skipped" with its reason and the start goes on; a failed VACUUM leaves the file as it was.
// `server.mjs migrate --wipe` runs it again once there is room.
// Until a wipe is done, the file <database>.wipe-pending stays beside the database with the reason. It is written before
// the VACUUM, so a run stopped during it (the start stops migrate after 10 minutes) leaves it too. Every later start
// that does not wipe repeats the warning from it; it does not wipe again by itself, so a VACUUM too slow for the start
// cannot stop every start. A successful wipe removes the file. `migrate --for-restore` rebuilds every copy, whether a
// migration asked for it or not, and writes no reminder: the restore copies its pages, free ones too, into the data in
// use, so a copy that cannot be rebuilt is refused instead, and a run again rebuilds it (migrator.ts).
// Copies made before the update keep what they held: migrate's checked copies (backup.ts), the updater's backup sets,
// the nightly backup, <database>.bak of a restore in the app and any copy an admin made.
import { accessSync, constants, existsSync, readFileSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { databaseBytes, type SpaceProbe } from './backup.ts';
import type { RowChanges } from './migration.ts';
import { get, ident, run, scalar, type Db } from './sqlite.ts';

type Log = (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, string | number>) => void;

const MB = 1024 * 1024;
const NOTE = 'removed data may stay in free space of the file: free some room, then run server.mjs migrate --wipe --db <file>';
const STOPPED = 'the rebuild was stopped before it ended';

/** The first statement of such a migration; it counts for this connection. */
export const SECURE_DELETE = 'PRAGMA secure_delete = ON';

/** Deletes the settings of these keys; the number of rows deleted. */
export const deleteSettings = (db: Db, keys: readonly string[]): number =>
    run(db, `DELETE FROM "AppSettings" WHERE "Key" IN (${keys.map(() => '?').join(', ')})`, ...keys);

/** Drops the tables that exist; the rows that went with each, for the migrator's count. */
export function dropTables(db: Db, tables: readonly string[]): RowChanges {
    const changes: RowChanges = new Map();
    for (const table of tables) {
        if (scalar(db, "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = ?", table) !== 1) continue;
        changes.set(table, -Number(scalar(db, `SELECT count(*) FROM ${ident(table)}`)));
        run(db, `DROP TABLE ${ident(table)}`);
    }
    return changes;
}

/** The reminder file of a wipe still owed. */
export const pendingFile = (file: string): string => `${file}.wipe-pending`;

/**
 * Where SQLite writes the VACUUM's temporary copy: the first writable folder of SQLITE_TMPDIR, TMPDIR, /var/tmp,
 * /usr/tmp, /tmp and the working folder (unixTempFileDir in SQLite's os_unix.c).
 */
export function sqliteTempFolder(): string {
    for (const dir of [process.env.SQLITE_TMPDIR, process.env.TMPDIR, '/var/tmp', '/usr/tmp', '/tmp']) {
        if (!dir) continue;
        try {
            if (!statSync(dir).isDirectory()) continue;
            accessSync(dir, constants.W_OK | constants.X_OK);
            return dir;
        } catch {
            // not this one
        }
    }
    return process.cwd();
}

/** Why a wipe was skipped; for too little room also the folder and its MB free and needed. */
export interface Skipped {
    readonly reason: string;
    readonly room?: { readonly folder: string; readonly free: number; readonly need: number };
}

/**
 * Room for the rebuild: twice the database in its folder (the rebuilt pages in the -wal file, and the temporary copy
 * when SQLite's temporary folder is on the same disk), and once more in that temporary folder.
 */
function roomProblem(file: string, statfs: SpaceProbe): Skipped | null {
    const bytes = databaseBytes(file);
    for (const [folder, bytesNeeded, what] of [[dirname(file), 2 * bytes, ''], [sqliteTempFolder(), bytes, ' (SQLite\'s temporary folder)']] as const) {
        const s = statfs(folder);
        const bytesFree = Number(s.bavail) * Number(s.bsize);
        if (bytesFree >= bytesNeeded) continue;
        const room = { folder, free: Math.floor(bytesFree / MB), need: Math.ceil(bytesNeeded / MB) };
        return { reason: `${folder}${what} has ${room.free} MB free, the rebuild needs ${room.need} MB`, room };
    }
    return null;
}

/** Writes the reminder file; a failure only loses the reminder. */
function remember(file: string, reason: string): void {
    try {
        writeFileSync(pendingFile(file), `${reason}\n`, { mode: 0o600 });
    } catch {
        // The warning of this run still says it
    }
}

/**
 * Rebuilds the file and empties its -wal file; null when done, else why it was skipped. At a start that is a
 * "wipe-skipped" warning and the reminder file; for the copy of a restore (`copy`) neither: the caller refuses it.
 */
export function wipe(db: Db, file: string, log: Log, statfs: SpaceProbe = statfsSync, copy = false): Skipped | null {
    const skipped = (reason: string, room?: Skipped['room']): Skipped => {
        if (!copy) {
            remember(file, reason);
            log('warn', 'wipe-skipped', { reason, note: NOTE });
        }
        return room ? { reason, room } : { reason };
    };
    try {
        const problem = roomProblem(file, statfs);
        if (problem) return skipped(problem.reason, problem.room);
        if (!copy) remember(file, STOPPED);
        const before = databaseBytes(file);
        run(db, 'VACUUM');
        const wal = String(scalar(db, 'PRAGMA journal_mode')) === 'wal';
        if (wal) {
            const checkpoint = get(db, 'PRAGMA wal_checkpoint(TRUNCATE)');
            if (Number(checkpoint?.busy ?? 0) !== 0) return skipped('another program read the database, so the -wal file was not emptied');
        }
        rmSync(pendingFile(file), { force: true });
        log('info', 'wiped', { bytes: before, after: databaseBytes(file) });
        return null;
    } catch (error) {
        return skipped((error as Error).message);
    }
}

/** At a start that does not wipe: the warning again while a wipe is owed. */
export function owedWipe(file: string, log: Log): void {
    if (!existsSync(pendingFile(file))) return;
    let reason: string;
    try {
        reason = readFileSync(pendingFile(file), 'utf8').trim() || STOPPED;
    } catch (error) {
        reason = (error as Error).message;
    }
    log('warn', 'wipe-skipped', { reason: `an earlier rebuild did not end: ${reason}`, note: NOTE });
}
