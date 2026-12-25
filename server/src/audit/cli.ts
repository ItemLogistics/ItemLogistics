// `node server.mjs audit check --db <absolute database file> [--entry <number>]` (#236): checks the audit history of a database
// file (check.ts), also of a backup that was downloaded, on another computer. It changes nothing in the data and prints one
// JSON document: how many entries were checked, from when to when, the last one with its hash, how many older ones were deleted
// at the end of the keep time and when, how many no longer have their values, and the first fault. With --entry also the hash of
// the entry with that number, to compare it with one noted earlier, for what the check alone cannot see (check.ts). When the server
// has noted the last entry of this file beside it (db/audit-head-file.ts), note says whether the history still has that one. Like notify
// it runs as the user that owns the folder, never as root: also a reader makes -wal and -shm files, which the service then
// could not open.
// Exit codes: 0 no fault, 1 a fault, the noted entry is missing, or the file could not be checked (then only stderr says something), 2 wrong use.
import { existsSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute } from 'node:path';
import { int, openDb, run, scalar, type Db } from '../db/sqlite.ts';
import { errorText } from '../log.ts';
import type { Head } from './chain.ts';
import { checkHistory, type HistoryCheck } from './check.ts';
import { readNote, type HeadNote } from '../db/audit-head-file.ts';
import { isKnown, wasCut } from './head-note.ts';

const USAGE = 'usage: node server.mjs audit check --db <absolute database file> [--entry <number>]';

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

/** What the server noted beside this file; one about another file, such as the one a backup was made of, says nothing here. */
function noteBeside(file: string, io: CliIo): HeadNote | null {
    try {
        const note = readNote(file);
        return note?.file === basename(file) ? note : null;
    } catch (error) {
        io.err(`audit: the note of the last entry cannot be read: ${errorText(error)}\n`);
        return null;
    }
}

/** Runs `audit ...`; the exit code. */
export async function auditCommand(args: readonly string[], io: CliIo = processIo): Promise<number> {
    const file = args[2], noted = args.length === 5 && args[3] === '--entry' && /^[1-9]\d*$/.test(args[4]!) ? Number(args[4]) : null;
    if (args[0] !== 'check' || args[1] !== '--db' || file === undefined || !isAbsolute(file)
        || (args.length !== 3 && (noted === null || !Number.isSafeInteger(noted)))) {
        io.err(`${USAGE}\n`);
        return 2;
    }
    if (!existsSync(file) || !statSync(file).isFile()) {
        io.err(`audit: ${file} is not a database file\n`);
        return 1;
    }
    if (io.uid() === 0 && statSync(dirname(file)).uid !== 0) {
        io.err(`audit: runs as the user that owns ${dirname(file)} (runuser -u <service user> -- ...), never as root\n`);
        return 2;
    }
    let db: Db | undefined;
    try {
        // Read first: the server may add entries meanwhile, and the file then has more than the note, never less
        const beside = noteBeside(file, io);
        db = openDb(file, { readOnly: true, untrusted: true });
        // One transaction, so that all reads see one state of the file; the server goes on writing meanwhile
        run(db, 'BEGIN');
        if (scalar(db, "SELECT count(*) FROM sqlite_schema WHERE type = 'table' AND name IN ('AuditEntries', 'AuditValues', 'AuditCuts')") !== 3) {
            io.err('audit: the database has no audit history, it is from an older version\n');
            return 1;
        }
        const result = await checkHistory(db, null);
        const found = beside === null || isKnown(db, beside) || wasCut(db, beside, result);
        io.out(`${JSON.stringify({
            ...result, ...(noted === null ? {} : { entry: entryOf(db, result, noted) }),
            ...(beside === null ? {} : { note: { id: beside.id, hash: beside.hash, at: beside.at, found } }),
        }, null, 2)}\n`);
        return result.fault === null && found ? 0 : 1;
    } catch (error) {
        io.err(`audit: ${errorText(error)}\n`);
        return 1;
    } finally {
        db?.close();
    }
}
