// The sign-ins over a data rollback by the updater (#65 step 5b). `rollback` without --keep-data, and the put-back
// after a failed apply, rollback or resume, bring back the database of a backup set, and with it the Sessions rows of
// that moment: a sign-out since then, or a sign-in ended by a new stamp, would count again. So the sign-ins of the data
// being replaced are carried into the restored data (db/sessions-carry-file.ts has the file, and how the migrator puts
// it in at the next start of the app):
// 1. Before restoreData, the sign-ins of the newer data: a carry file still waiting in the data folder (from an earlier
//    restore the app has not started on; it is what that data's sign-ins are), else the database of the fresh set a
//    rollback has just taken, or for a put-back the live database files as they lie (the app is stopped). The database
//    is read from a scratch copy in the restored set's folder (root 0700), never the live file: as root the updater
//    never opens a database the service user writes (dbcheck.ts). Every row that is not ended and no longer counted in
//    that data (its user missing or inactive, another stamp, another account under the same id: isSameAccount of
//    signin/rules.ts) gets EndedAt = now; ended rows keep theirs. Of NodeState only the keys of NODE_STATE_RESTART go
//    along. They are kept in the state folder (Layout.carryFile) until the restore is done, so a restore that a power
//    cut ends, and resume finishes, carries the same sign-ins and not those of half-restored data.
// 2. restoreData, with its sha256 check.
// 3. If the restored database (a scratch copy of the set's own files) has a Sessions table, <data>/.sessions-carry.json
//    is written: 0600, owned by the owner of the data folder, under a temporary name renamed into place. A target from
//    before step 5a has no Sessions table: nothing is written. If the newer data could not be read, nothing is written
//    and the restored data keeps its own sign-ins; the log says so. An earlier carry file in the data folder goes
//    either way: it belongs to the data that was replaced. Every scratch copy is removed, also after an error.
import { mkdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
    CARRY_FILE, CARRY_MAX_BYTES, CARRY_TEMP, carryText, isCarryFact, isCarrySession, parseCarry, type Carry, type CarryFact,
    type CarrySession,
} from '../db/sessions-carry-file.ts';
import { NODE_STATE_RESTART } from '../db/signin-data.ts';
import { isSameAccount, type UserRow } from '../signin/rules.ts';
import { DB_FILES, restoreData, type BackupSet } from './backup.ts';
import { copyHashed, createNew, lstatOrNull, readSmall, syncDir, writeAtomic } from './files.ts';
import type { Log } from './log.ts';
import type { Layout } from './paths.ts';

/** Tests only: told the path of every database file this module opens. */
export const carryProbe: { opened?: (file: string) => void } = {};

/** The files a reading copy needs: -shm is rebuilt by SQLite, a -journal is rolled back (as in dbcheck.ts). */
const COPIED = ['inventory.db', 'inventory.db-wal', 'inventory.db-journal'];

/** Reads a scratch copy, made in `scratch` and removed again, of the database files `names` in the folder `from`. */
async function readCopy<T>(scratch: string, from: string, names: readonly string[], read: (db: DatabaseSync) => T): Promise<T> {
    await rm(scratch, { recursive: true, force: true });
    await mkdir(scratch, { mode: 0o700 });
    try {
        for (const name of COPIED.filter((n) => names.includes(n))) await copyHashed(join(from, name), join(scratch, name), 0o600);
        const file = join(scratch, 'inventory.db');
        carryProbe.opened?.(file);
        const db = new DatabaseSync(file, { defensive: true, allowExtension: false, enableForeignKeyConstraints: false });
        try {
            for (const pragma of ['trusted_schema = OFF', 'cell_size_check = ON']) db.prepare(`PRAGMA ${pragma}`).all();
            return read(db);
        } finally {
            db.close();
        }
    } finally {
        await rm(scratch, { recursive: true, force: true });
    }
}

const hasSessions = (db: DatabaseSync): boolean =>
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'Sessions'").get() !== undefined;

const textOrNull = (value: unknown): string | null => (value === null ? null : String(value));

interface Read {
    readonly carry: Carry;
    /** Rows ended now, and rows left out because a column had a value no row of this app has. */
    readonly ended: number;
    readonly dropped: number;
}

/** The sign-ins of a database, each live one that no longer counted there ended at now (all of them with endAll). */
function signIns(db: DatabaseSync, now: number, endAll: boolean): Read | null {
    if (!hasSessions(db)) return null;
    const users = new Map<number, UserRow>();
    for (const r of db.prepare('SELECT Id, Username, FirstName, LastName, Role, IsActive, CreatedAt, SecurityStamp FROM Users').all()) {
        users.set(Number(r.Id), {
            Id: Number(r.Id), Username: String(r.Username), FirstName: textOrNull(r.FirstName), LastName: textOrNull(r.LastName),
            Role: Number(r.Role), IsActive: Number(r.IsActive), CreatedAt: String(r.CreatedAt), SecurityStamp: textOrNull(r.SecurityStamp),
        });
    }
    const sessions: CarrySession[] = [];
    let ended = 0;
    let dropped = 0;
    // The columns by name: a newer release may have added one.
    const columns = 'Id, UserId, UserCreatedAt, Stamp, Persistent, CreatedAt, ExpiresAt, RenewedAt, EndedAt, Bridged';
    for (const row of db.prepare(`SELECT ${columns} FROM Sessions ORDER BY rowid`).all()) {
        if (!isCarrySession({ ...row })) {
            dropped++;
            continue;
        }
        const s = row as unknown as CarrySession;
        if (s.EndedAt === null && (endAll || !isSameAccount(s, users.get(s.UserId)))) {
            sessions.push({ ...s, EndedAt: now });
            ended++;
        } else {
            sessions.push(s);
        }
    }
    const keys = NODE_STATE_RESTART.map(() => '?').join(', ');
    const facts: CarryFact[] = [];
    for (const row of db.prepare(`SELECT Key, Value FROM NodeState WHERE Key IN (${keys}) ORDER BY Key`).all(...NODE_STATE_RESTART)) {
        const fact: unknown = { ...row };
        if (isCarryFact(fact)) facts.push(fact);
    }
    return { carry: { sessions, facts }, ended, dropped };
}

type Found = { readonly carry: Carry; readonly from: string; readonly staged: boolean } | { readonly none: string; readonly error: boolean };

/** The database files of the data folder that are there. */
async function present(data: string): Promise<string[]> {
    const names: string[] = [];
    for (const name of DB_FILES) if (await lstatOrNull(join(data, name))) names.push(name);
    return names;
}

/** The sign-ins of the data about to be replaced: newer is the fresh set of a rollback, or 'live' for a put-back. */
async function newerSignIns(l: Layout, newer: BackupSet | 'live', scratch: string, now: number): Promise<Found> {
    try {
        const staged = await readSmall(l.carryFile, CARRY_MAX_BYTES);
        if (staged !== null) return { carry: parseCarry(staged), from: 'kept by this run before a restore that was cut short', staged: true };
        const waiting = await readSmall(join(l.data, CARRY_FILE), CARRY_MAX_BYTES);
        let endAll = false;
        if (waiting !== null) {
            try {
                return { carry: parseCarry(waiting), from: `the carry file no start has used yet in ${l.data}`, staged: false };
            } catch {
                // The app would end every live sign-in for that file, so they are carried as ended.
                endAll = true;
            }
        }
        const [folder, names, what] = newer === 'live'
            ? [l.data, await present(l.data), `the database in ${l.data}`]
            : [newer.dir, newer.info.files.map((f) => f.name), `the backup set ${newer.name} of that data`];
        if (!names.includes('inventory.db')) return { none: `there is no inventory.db in ${folder}`, error: true };
        const read = await readCopy(scratch, folder, names, (db) => signIns(db, now, endAll));
        if (read === null) return { none: `${what} has no Sessions table`, error: false };
        const counts = `${read.carry.sessions.length} row(s), ${read.ended} of them ended now as they no longer counted there`
            + (endAll ? ' (all live ones: its waiting carry file was not valid)' : '')
            + (read.dropped ? `, ${read.dropped} with values no row of this app has left out` : '');
        return { carry: read.carry, from: `${what}: ${counts}`, staged: false };
    } catch (error) {
        return { none: `they could not be read: ${(error as Error).message}`, error: true };
    }
}

/** Writes <data>/.sessions-carry.json: 0600, the data folder's owner, via a temporary name renamed into place. */
async function writeDataCarry(l: Layout, carry: Carry): Promise<void> {
    const folder = await lstatOrNull(l.data);
    if (!folder?.isDirectory()) throw new Error(`${l.data} is not a folder`);
    const temp = join(l.data, CARRY_TEMP);
    await rm(temp, { force: true });
    try {
        const handle = await createNew(temp, 0o600);
        try {
            await handle.writeFile(carryText(carry));
            await handle.chmod(0o600);
            // The app reads it as the service user, which owns the data folder.
            if (process.getuid?.() === 0) await handle.chown(folder.uid, folder.gid);
            await handle.sync();
        } finally {
            await handle.close();
        }
        await rename(temp, join(l.data, CARRY_FILE));
    } catch (error) {
        await rm(temp, { force: true });
        throw error;
    }
    await syncDir(l.data);
}

/** After restoreData: the carry file for the restored data, or the reason there is none. */
async function finishCarry(l: Layout, set: BackupSet, scratch: string, found: Found, log: Log): Promise<void> {
    await rm(join(l.data, CARRY_TEMP), { force: true });
    await rm(join(l.data, CARRY_FILE), { force: true });
    const names = set.info.files.map((f) => f.name);
    const restored = names.includes('inventory.db') && await readCopy(scratch, set.dir, names, hasSessions);
    const unread = 'none' in found && found.error ? `; those of the replaced data could not be read either (${found.none})` : '';
    if (!restored) {
        log.info(`the restored data has no Sessions table (a release from before step 5a): no sign-ins carried${unread}`);
        return;
    }
    if ('none' in found) {
        const line = `the sign-ins of the replaced data were not carried (${found.none}); the restored data keeps its own `
            + `sign-ins, so a sign-in ended since ${set.info.created} may count again`;
        if (found.error) log.error(line);
        else log.info(line);
        return;
    }
    await writeDataCarry(l, found.carry);
    log.info(`carried the sign-ins of the replaced data into the restored data (${found.from}): ${join(l.data, CARRY_FILE)}; `
        + 'the app puts them in at its next start');
}

/**
 * restoreData of the set, carrying the sign-ins of the data it replaces: newer is the fresh backup set a rollback took
 * of that data, or 'live' for the put-back after a failure (the live database files, read from a copy). Throws only
 * what restoreData throws; a carry that fails is logged and leaves the restored data's own sign-ins.
 */
export async function restoreCarrying(l: Layout, set: BackupSet, newer: BackupSet | 'live', log: Log, now = Date.now()): Promise<void> {
    const scratch = join(set.dir, '.carry');
    const found = await newerSignIns(l, newer, scratch, now);
    if ('carry' in found && !found.staged) {
        try {
            await writeAtomic(l.carryFile, carryText(found.carry), 0o600);
        } catch (error) {
            log.error(`could not keep the sign-ins to carry in ${l.carryFile} (${(error as Error).message}); `
                + 'a restore cut short now would not carry them');
        }
    }
    await restoreData(l, set);
    try {
        await finishCarry(l, set, scratch, found, log);
        await rm(l.carryFile, { force: true });
    } catch (error) {
        log.error(`the sign-ins of the replaced data were not carried into the restored data (${(error as Error).message}); `
            + `it keeps its own sign-ins, so a sign-in ended since ${set.info.created} may count again`);
    } finally {
        await rm(scratch, { recursive: true, force: true }).catch(() => {});
    }
}
