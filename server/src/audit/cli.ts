// `node server.mjs audit check --db <absolute database file> [--entry <number>]` (#236): checks the audit history of a database
// file (check.ts), also of a backup that was downloaded, on another computer. It changes nothing in the data and prints one
// JSON document: how many entries were checked, from when to when, the last one with its hash, how many older ones were deleted
// at the end of the keep time and when, how many no longer have their values, and the first fault. With --entry also the hash of
// the entry with that number, to compare it with one noted earlier, for what the check alone cannot see (check.ts). When the server
// has noted the last entry of this file beside it (db/audit-head-file.ts), note says whether the history still has that one. Like notify
// it runs as the user that owns the folder, never as root: also a reader makes -wal and -shm files, which the service then
// could not open.
// Without --db it is the history in the PostgreSQL database that ITEMLOGISTICS_DATABASE names (#50), and the note is in the folder that
// ITEMLOGISTICS_DATA names: `sudo itemlogistics-server audit check` gives it both.
// Exit codes: 0 no fault, 1 a fault, the noted entry is missing, or the file could not be checked (then only stderr says something), 2 wrong use.
import { existsSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { hasTable, int, readTogether, scalar, type Db } from '../db/db.ts';
import { commandPlace, notOfTheApp, rootRefused } from '../db/command-rules.ts';
import { openDb } from '../db/open.ts';
import { DATABASE, PlaceError, takePassword, type Place } from '../db/place.ts';
import { Postgres } from '../db/postgres/client.ts';
import { errorText } from '../log.ts';
import type { Head } from './chain.ts';
import { checkHistory, type HistoryCheck } from './check.ts';
import { isAbout, readNote, type HeadNote } from '../db/audit-head-file.ts';
import { isKnown, wasCut } from './head-note.ts';

const USAGE = 'usage: node server.mjs audit check --db <absolute database file> [--entry <number>]\n'
    + `       node server.mjs audit check [--entry <number>]   (the PostgreSQL database that ${DATABASE} names)`;

export interface CliIo {
    out(text: string): void;
    err(text: string): void;
    uid(): number;
}

const processIo: CliIo = {
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
    uid: () => process.getuid?.() ?? -1,
};

/** The entry with this number; null when it is not among those read without a fault, as its hash then proves nothing. */
function entryOf(db: Db, { entries, last }: HistoryCheck, id: number): Head | null {
    if (last === null || id > last.id || id <= last.id - entries) return null;
    return { id, hash: String(scalar(db, 'SELECT Hash FROM AuditEntries WHERE Id = ?', int(id))) };
}

/** What the server noted of this database; a note about another one, such as the file a backup was made of, says nothing here. */
function noteBeside(place: Place, dataDir: string | undefined, io: CliIo): HeadNote | null {
    if (place.kind === 'postgres' && dataDir === undefined) {
        io.err('audit: ITEMLOGISTICS_DATA does not name the data folder, so the end of the history is not compared with the note there\n');
        return null;
    }
    try {
        const note = readNote(place, dataDir);
        return note !== null && isAbout(place, note) ? note : null;
    } catch (error) {
        io.err(`audit: the note of the last entry cannot be read: ${errorText(error)}\n`);
        return null;
    }
}

/** The place to check and the entry that is asked for; null for wrong use. */
function read(args: readonly string[], env: Env): { readonly place: Place; readonly entry: number | null } | null {
    const [command, ...rest] = args, given = new Map<string, string>();
    for (let i = 0; i < rest.length; i += 2) {
        const name = rest[i]!, value = rest[i + 1];
        if (!['--db', '--entry'].includes(name) || given.has(name) || value === undefined) return null;
        given.set(name, value);
    }
    const file = given.get('--db'), noted = given.get('--entry'), entry = noted === undefined ? null : /^[1-9]\d*$/.test(noted) ? Number(noted) : NaN;
    if (command !== 'check' || (entry !== null && !Number.isSafeInteger(entry)) || (file !== undefined && !isAbsolute(file))) return null;
    const place = commandPlace(file, env);
    return place === null ? null : { place, entry };
}

/** Why a database is not opened, with the exit code; null when it is. */
function refused(place: Place, io: CliIo, env: Env): number | null {
    if (place.kind === 'sqlite') {
        const other = notOfTheApp(place.file, env);
        if (other !== null) io.err(`audit: ${other}\n`);
        if (!existsSync(place.file) || !statSync(place.file).isFile()) {
            io.err(`audit: ${place.file} is not a database file\n`);
            return 1;
        }
    }
    const root = rootRefused(io.uid(), place, env);
    if (root === null) return null;
    io.err(`audit: ${root}\n`);
    return 2;
}

type Env = Record<string, string | undefined>;

/** Runs `audit ...`; the exit code. */
export async function auditCommand(args: readonly string[], io: CliIo = processIo, env: Env = process.env): Promise<number> {
    let asked: ReturnType<typeof read>;
    try {
        asked = read(args, env);
    } catch (error) {
        if (!(error instanceof PlaceError)) throw error;
        io.err(`audit: ${error.message}\n`);
        return 2;
    }
    if (asked === null) {
        io.err(`${USAGE}\n`);
        return 2;
    }
    const { place, entry } = asked, no = refused(place, io, env);
    if (no !== null) return no;
    const server = place.kind === 'postgres' ? new Postgres(place, takePassword(env)) : null;
    let db: Db | undefined;
    try {
        // Read first: the server may add entries meanwhile, and the database then has more than the note, never less
        const beside = noteBeside(place, env['ITEMLOGISTICS_DATA'] || undefined, io);
        db = server === null ? openDb(place, { readOnly: true, untrusted: true }) : server.open({ readOnly: true, limits: 'command' });
        // One transaction, so that all reads see one state of the database; the server goes on writing meanwhile
        readTogether(db);
        if (!['AuditEntries', 'AuditValues', 'AuditCuts'].every((table) => hasTable(db!, table))) {
            io.err('audit: the database has no audit history, it is from an older version\n');
            return 1;
        }
        const result = await checkHistory(db, null);
        const found = beside === null || isKnown(db, beside) || wasCut(db, beside, result);
        io.out(`${JSON.stringify({
            ...result, ...(entry === null ? {} : { entry: entryOf(db, result, entry) }),
            ...(beside === null ? {} : { note: { id: beside.id, hash: beside.hash, at: beside.at, found } }),
        }, null, 2)}\n`);
        return result.fault === null && found ? 0 : 1;
    } catch (error) {
        io.err(`audit: ${errorText(error)}\n`);
        return 1;
    } finally {
        try { db?.close(); } finally { server?.close(); }
    }
}
