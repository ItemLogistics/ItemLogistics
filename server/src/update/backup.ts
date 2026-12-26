// The backup set of a run (docs/offline-updates.md, section 4.4, step 4) and putting it back (step 8). While the app
// is stopped, backups/<from>-to-<to>-<UTC time>/ (root 0700) gets: the SQLite files of the data folder (inventory.db
// and its -wal, -shm and -journal, as they lie: copied together after the stop they are consistent), checked on a
// scratch copy with PRAGMA integrity_check (dbcheck.ts); the rest of the data folder in data/
// (https.pfx, local-api.key, ...; not backups/, logs/, .sessions-carry.json* or audit-head.json) and the CA folder in
// ca/ (tree.ts); the units and the air-gap drop-in in units/; backup.json naming each file's size, sha256,
// mode and owner and what was skipped (a symbolic link is never followed), synced, then the marker `complete`. A
// restore checks every sha256 first, then puts the files back under temporary names renamed into place (owner and mode
// as they were) and checks the database bytes again: every file of the set then has the bytes it had at the backup,
// and a database file that was not there is removed; other files the newer version added stay. A database file that is
// a link refuses the run before anything stops. The sign-ins of the data a restore replaces are carried into it by
// sessions-carry.ts around restoreData. With PostgreSQL (database.ts) a set has no database: backup.json says so, and an
// inventory.db that still lies in the folder is neither copied nor touched by a restore.
import { mkdir, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { HEAD_NOTE, HEAD_NOTE_TEMP } from '../db/audit-head-file.ts';
import { CARRY_APPLYING, CARRY_FILE, CARRY_TEMP } from '../db/sessions-carry-file.ts';
import type { Kind } from './database.ts';
import { checkDatabaseCopy } from './dbcheck.ts';
import { copyHashed, hashFile, lstatOrNull, readSmall, stamp, syncDir, writeAtomic } from './files.ts';
import { RENEW_TIMER, RENEW_UNIT, RESUME_UNIT, type Layout } from './paths.ts';
import { isVersion } from './rules.ts';
import { copyTree, isTreeEntry, restoreTree, treeBytes, type TreeEntry } from './tree.ts';
import { UpdateRefused } from './verify.ts';

export const DB_FILES = ['inventory.db', 'inventory.db-wal', 'inventory.db-shm', 'inventory.db-journal'] as const;
export const UNIT_FILES = ['itemlogistics.service', RESUME_UNIT, 'airgap.conf', RENEW_UNIT, RENEW_TIMER] as const;
/**
 * Not in a backup set: the database files (saved on their own), the app's own backups, its logs, the sign-ins
 * carried into restored data (sessions-carry.ts), which belong to that one restore only, and the note of the last entry
 * of the audit history, which must not go back with the data (audit-note.ts).
 */
const NOT_DATA = new Set<string>([...DB_FILES, 'backups', 'logs', CARRY_FILE, CARRY_TEMP, CARRY_APPLYING, HEAD_NOTE, HEAD_NOTE_TEMP]);
export const notData = (path: string): boolean => NOT_DATA.has(path) || /^\..+\.restore$/.test(path.split('/').at(-1)!);
/** The two versions and the time in the name of a set; what is a version, rules.ts says. */
const SET_NAME = /^([a-z\d.-]+?)-to-([a-z\d.-]+)-(\d{8}T\d{6}Z)$/;

export interface SavedFile {
    readonly name: string;
    readonly size: number;
    readonly sha256: string;
    readonly mode: number;
    readonly uid: number;
    readonly gid: number;
}

export interface BackupInfo {
    readonly format: 2;
    readonly from: string;
    readonly to: string;
    readonly created: string;
    /**
     * One more than the highest of the sets on disk: the order of the sets. The wall clock is not, on a server
     * without a time source it may step back, and an older set must never count as the newest.
     */
    readonly sequence: number;
    /** Where the data was. postgres: files is empty, as the data is in no backup set. */
    readonly database: Kind;
    /** The database files of the data folder; one that was not there is not listed (and is removed on restore). */
    readonly files: readonly SavedFile[];
    /** The unit and the air-gap drop-in as they were (in units/); one that was not there is not listed. */
    readonly units: readonly SavedFile[];
    /** The rest of the data folder (in data/) and the CA folder (in ca/), folders before their files. */
    readonly data: readonly TreeEntry[];
    readonly ca: readonly TreeEntry[];
    /** What was not copied and why (a symbolic link, a special file). */
    readonly skipped: readonly string[];
}

export interface BackupSet {
    readonly name: string;
    readonly dir: string;
    readonly info: BackupInfo;
    /** Set by takeBackup only: null when the copy of the database passed PRAGMA integrity_check, else what failed. */
    readonly integrity?: string | null;
}

const unitPath = (l: Layout, name: string): string =>
    ({ 'airgap.conf': l.airgapDropIn, [RESUME_UNIT]: l.resumeUnitFile, [RENEW_UNIT]: l.renewUnitFile, [RENEW_TIMER]: l.renewTimerFile }[name]
        ?? l.unitFile);

/** The data folder must be a folder, not a link; each database file a regular file or absent. Returns their bytes; with PostgreSQL 0. */
export async function databaseSize(l: Layout, database: Kind = 'sqlite'): Promise<number> {
    const data = await lstatOrNull(l.data);
    if (!data?.isDirectory()) throw new UpdateRefused(0, `${l.data} is not a folder (or is a link): the data folder is missing`);
    let total = 0;
    for (const name of database === 'sqlite' ? DB_FILES : []) {
        const s = await lstatOrNull(join(l.data, name));
        if (s === null) continue;
        if (!s.isFile()) {
            throw new UpdateRefused(0, `${join(l.data, name)} is ${s.isSymbolicLink() ? 'a symbolic link' : 'not a regular file'}; `
                + 'the updater does not follow it. Find out who put it there before updating.');
        }
        total += s.size;
    }
    return total;
}

/** What a backup set needs on its file system: the database twice (the set and the checked copy), the rest, ca/. */
export async function backupBytes(l: Layout, database: Kind = 'sqlite'): Promise<number> {
    return 2 * await databaseSize(l, database) + await treeBytes(l.data, notData) + await treeBytes(l.ca);
}

/** Copies the files of names in folder `from` (those that exist) into `to`, root 0600, with what was copied. */
async function saveFiles(names: readonly string[], pathOf: (name: string) => string, to: string): Promise<SavedFile[]> {
    const saved: SavedFile[] = [];
    for (const name of names) {
        const path = pathOf(name);
        const s = await lstatOrNull(path);
        if (s === null) continue;
        if (!s.isFile()) throw new Error(`${path} is not a regular file; it was not copied`);
        const { size, sha256 } = await copyHashed(path, join(to, name), 0o600);
        saved.push({ name, size, sha256, mode: s.mode & 0o777, uid: s.uid, gid: s.gid });
    }
    return saved;
}

/** Step 4: the backup set of this run, complete and synced. The app must be stopped. */
export async function takeBackup(l: Layout, from: string, to: string, now = new Date(), database: Kind = 'sqlite'): Promise<BackupSet> {
    await databaseSize(l, database);
    const sequence = 1 + Math.max(0, ...(await listBackups(l)).map(({ set }) => set?.info.sequence ?? 0));
    // A set of the same two versions from the same second (a run again right after a resume) gets the next free
    // second in its name: the name is a label, sets are ordered by their sequence.
    let name = '';
    for (let tries = 0; !name; tries++) {
        const candidate = `${from}-to-${to}-${stamp(new Date(now.getTime() + tries * 1000))}`;
        try {
            await mkdir(join(l.backups, candidate), { mode: 0o700 });
            name = candidate;
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'EEXIST' || tries >= 59) throw error;
        }
    }
    const dir = join(l.backups, name);
    await mkdir(join(dir, 'units'), { mode: 0o700 });
    const files = await saveFiles(database === 'sqlite' ? DB_FILES : [], (n) => join(l.data, n), dir);
    const units = await saveFiles(UNIT_FILES, (n) => unitPath(l, n), join(dir, 'units'));
    const data = await copyTree(l.data, join(dir, 'data'), notData);
    const ca = await copyTree(l.ca, join(dir, 'ca'));
    const skipped = [...data.skipped.map((s) => `data/${s}`), ...ca.skipped.map((s) => `ca/${s}`)];
    const info: BackupInfo = {
        format: 2, from, to, created: now.toISOString(), sequence, database, files, units, data: data.entries, ca: ca.entries, skipped,
    };
    await syncDir(join(dir, 'units'));
    await syncDir(dir);
    const integrity = database === 'sqlite' ? await checkDatabaseCopy(dir, files.map((f) => f.name)) : null;
    await writeAtomic(join(dir, 'backup.json'), `${JSON.stringify(info, null, 2)}\n`, 0o600);
    await writeAtomic(join(dir, 'complete'), '', 0o600);
    await syncDir(l.backups);
    return { name, dir, info, integrity };
}

const isSaved = (value: unknown, names: readonly string[]): value is SavedFile => {
    const f = value as SavedFile;
    return typeof f === 'object' && f !== null && names.includes(f.name) && /^[0-9a-f]{64}$/.test(f.sha256)
        && [f.size, f.mode, f.uid, f.gid].every((n) => Number.isSafeInteger(n) && n >= 0) && f.mode <= 0o777;
};

/** A backup set by its folder name, if it is complete and its backup.json fits its name; else null. */
export async function readBackup(l: Layout, name: string): Promise<BackupSet | null> {
    const m = name.match(SET_NAME);
    if (!m) return null;
    const dir = join(l.backups, name);
    if ((await lstatOrNull(join(dir, 'complete')))?.isFile() !== true) return null;
    let info: BackupInfo;
    try {
        info = JSON.parse((await readSmall(join(dir, 'backup.json'), 8 * 1024 * 1024)) ?? 'null') as BackupInfo;
    } catch {
        return null;
    }
    if (info?.format !== 2 || info.from !== m[1] || info.to !== m[2] || !isVersion(info.from) || !isVersion(info.to)) return null;
    if (typeof info.created !== 'string' || Number.isNaN(Date.parse(info.created))) return null;
    if (!Number.isSafeInteger(info.sequence) || info.sequence < 1) return null;
    if (info.database !== 'sqlite' && info.database !== 'postgres') return null;
    if (!Array.isArray(info.files) || info.database === 'postgres' && info.files.length > 0 || !info.files.every((f) => isSaved(f, DB_FILES))) return null;
    if (!Array.isArray(info.units) || !info.units.every((f) => isSaved(f, UNIT_FILES))) return null;
    if (![info.data, info.ca].every((t) => Array.isArray(t) && t.every(isTreeEntry))) return null;
    if (!Array.isArray(info.skipped) || !info.skipped.every((s) => typeof s === 'string')) return null;
    return { name, dir, info };
}

/** Every folder in backups/, newest (highest sequence) first, with its set when it is complete and valid. */
export async function listBackups(l: Layout): Promise<{ name: string; set: BackupSet | null }[]> {
    let names: string[];
    try {
        names = await readdir(l.backups);
    } catch {
        return [];
    }
    const all = await Promise.all(names.filter((n) => !n.startsWith('.')).map(async (name) => ({ name, set: await readBackup(l, name) })));
    const order = (entry: { set: BackupSet | null }) => entry.set?.info.sequence ?? 0;
    return all.sort((a, b) => order(b) - order(a) || b.name.localeCompare(a.name));
}

/** Refuses unless every file of the set still has the bytes backup.json names. */
export async function checkBackup(set: BackupSet): Promise<void> {
    const tree = (sub: string, entries: readonly TreeEntry[]) =>
        entries.filter((e) => e.type === 'file').map((e) => ({ path: join(set.dir, sub, e.path), name: `${sub}/${e.path}`, size: e.size, sha256: e.sha256 }));
    const all = [
        ...set.info.files.map((f) => ({ ...f, path: join(set.dir, f.name) })),
        ...set.info.units.map((f) => ({ ...f, path: join(set.dir, 'units', f.name) })),
        ...tree('data', set.info.data), ...tree('ca', set.info.ca),
    ];
    for (const f of all) {
        const { size, sha256 } = await hashFile(f.path).catch(() => ({ size: -1, sha256: '' }));
        if (size !== f.size || sha256 !== f.sha256) {
            throw new UpdateRefused(0, `the backup set ${set.name} is damaged: ${f.name} does not have the bytes it had`);
        }
    }
}

const asRoot = (): boolean => process.getuid?.() === 0;

/** Puts files back: removes what is at each name (a link only as a link), copies the saved ones in via a temporary name. */
async function putBack(folder: string, saved: readonly SavedFile[], names: readonly string[], pathOf: (n: string) => string): Promise<void> {
    for (const name of names) await rm(pathOf(name), { force: true });
    for (const f of saved) {
        const target = pathOf(f.name);
        const temp = join(target, '..', `.${f.name}.restore`);
        await rm(temp, { force: true });
        await copyHashed(join(folder, f.name), temp, f.mode, asRoot() ? { owner: { uid: f.uid, gid: f.gid } } : {});
        await rename(temp, target);
    }
}

/**
 * Step 8: the database files (with SQLite), the rest of the data folder and ca/ of the set back, byte for byte. The app must be
 * stopped. Idempotent: after a power cut in the middle it runs again and ends the same.
 */
export async function restoreData(l: Layout, set: BackupSet): Promise<void> {
    await checkBackup(set);
    const data = await lstatOrNull(l.data);
    if (!data?.isDirectory()) throw new Error(`${l.data} is not a folder (or is a link); nothing was restored`);
    await restoreTree(join(set.dir, 'data'), l.data, set.info.data);
    await restoreTree(join(set.dir, 'ca'), l.ca, set.info.ca);
    if (set.info.database === 'sqlite') await putBack(set.dir, set.info.files, DB_FILES, (n) => join(l.data, n));
    await syncDir(l.data);
    for (const f of set.info.files) {
        const now = await hashFile(join(l.data, f.name));
        if (now.sha256 !== f.sha256) throw new Error(`${f.name} in ${l.data} does not have the bytes of the backup after the restore`);
    }
}

/** The unit and the air-gap drop-in of the set back (a missing one removed); true when something changed. */
export async function restoreUnits(l: Layout, set: BackupSet): Promise<boolean> {
    let changed = false;
    for (const name of UNIT_FILES) {
        const saved = set.info.units.find((f) => f.name === name);
        const now = await hashFile(unitPath(l, name)).catch(() => null);
        if (saved?.sha256 === now?.sha256) continue;
        changed = true;
        if (!saved) await rm(unitPath(l, name), { force: true });
        else await putBack(join(set.dir, 'units'), [saved], [name], (n) => unitPath(l, n));
    }
    if (changed) await syncDir(l.units);
    return changed;
}
