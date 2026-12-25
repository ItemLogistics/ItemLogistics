// What becomes of the audit history (#236) when a backup is restored (restore/command.ts), in the prepared backup, just before it
// takes the place of the data in use: what happened after the backup stays in the history.
//
// - current: the data in use has all the history of the backup and more, the usual case, or the backup has none and is of the same
//   data. The history of the data in use replaces that of the backup, line for line.
// - joined: the backup is of another server, or both went on since it was made. The history of the backup stays, or a new one
//   begins, and every entry that only the data in use has comes behind it as one taken over.
// - backup: the data in use has no entry that the backup lacks.
// - lost: the history of the data in use cannot be read. That of the backup stays, and the entry of the restore says so.
//
// Anybody can write a backup, so nothing in it takes an entry out of the history of the data in use: an entry counts as in the backup
// only when it says the same there, not by its number and hash alone, and an error that comes from the backup stops the restore.
//
// Then one entry BackupRestored says who, which of these, how many entries came from the data in use, and the first fault of each
// history before they were joined.
//
// An entry that was taken over keeps its time, user, action, thing and values, and gets a new number and hash; TakenFrom says which
// it had. Its Ids are those of other data, so whatever finds entries by an Id asks for TakenFrom NULL. What it is about a person or a
// client's machine is left out: they are not in the restored data, so nobody could delete them and their values with them later.
import { createHash } from 'node:crypto';
import type { SQLInputValue } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { all, get, ident, int, keepStatements, openDb, run, scalar, withImmediate, type Db } from '../db/sqlite.ts';
import { errorText } from '../log.ts';
import { isFull, type Log } from '../restore/copy.ts';
import type { RestoredBy } from '../restore/who-file.ts';
import { append, HASHED, headOf, link, salted } from './chain.ts';
import { checkHistory, PEOPLE, plain, type HistoryCheck } from './check.ts';
import { additionOf, switchedOn, THE_SERVER } from './events.ts';
import { historyStart } from './updated.ts';
import type { Who } from './who.ts';

const N = (text: string): string => text;

/** In an entry BackupRestored; the pages translate it (modules/texts/stored.ts). */
export const TAKEN_OVER = N('Taken over from the data before the restore'), LOST = N('The history since the backup could not be taken over.');

type Way = 'current' | 'joined' | 'backup' | 'lost';
type Side = 'main' | 'live';

const NAMES = "'AuditEntries', 'AuditValues', 'AuditCuts'";

interface Last {
    readonly id: SQLInputValue;
    readonly hash: SQLInputValue;
    readonly at: string;
}

/** The last entry of one side; null for an empty history. Its number as SQLite has it, as an uploaded file can hold any. */
function lastOf(db: Db, side: Side): Last | null {
    const row = get(db, `SELECT CAST(Id AS TEXT) AS Id, Hash, At FROM ${side}.AuditEntries ORDER BY ${side}.AuditEntries.Id DESC LIMIT 1`);
    return row === undefined ? null : { id: BigInt(String(row['Id'])), hash: row['Hash'] as SQLInputValue, at: String(row['At']) };
}

/** The hash of the first entry the history ever had, which names it. */
const startOf = (db: Db, side: Side): SQLInputValue => (scalar(db, `SELECT coalesce(
    (SELECT StartHash FROM ${side}.AuditCuts ORDER BY LastId DESC LIMIT 1), (SELECT Hash FROM ${side}.AuditEntries WHERE Id = 1))`) ?? null) as SQLInputValue;

/** Whether the data in use has this last entry of the backup, or had it before its oldest entries were deleted. */
const liveHas = (db: Db, { id, hash }: Last): boolean =>
    scalar(db, 'SELECT EXISTS (SELECT 1 FROM live.AuditEntries WHERE Id = ? AND Hash = ?)', id, hash) === 1
    || scalar(db, 'SELECT EXISTS (SELECT 1 FROM (SELECT * FROM live.AuditCuts ORDER BY LastId DESC LIMIT 1) WHERE StartHash = ? AND (LastId > ? OR (LastId = ? AND LastHash = ?)))',
        startOf(db, 'main'), id, id, hash) === 1;

/** Whether an account, or this one, is the same in both: then the backup is of this data. */
function sameAccount(db: Db, id: number | null = null): boolean {
    try {
        return scalar(db, `SELECT EXISTS (SELECT 1 FROM main.Users AS m INNER JOIN live.Users AS l ON l.Id = m.Id AND l.CreatedAt = m.CreatedAt
            ${id === null ? '' : 'WHERE m.Id = ?'})`, ...(id === null ? [] : [int(id)])) === 1;
    } catch {
        return false;    // the accounts of damaged data
    }
}

const PERSON = PEOPLE.map((type) => `'${String(type)}'`).join(', ');
/**
 * The entries of the data in use that the backup does not have under the same number with the same content. The values of a person may
 * be gone on one side, erased since.
 */
const ONLY_LIVE = `live.AuditEntries AS e LEFT JOIN live.AuditValues AS v ON v.EntryId = e.Id WHERE NOT EXISTS (
    SELECT 1 FROM main.AuditEntries AS m LEFT JOIN main.AuditValues AS w ON w.EntryId = m.Id
    WHERE ${[...HASHED, 'Hash'].map((name) => `m.${name} IS e.${name}`).join(' AND ')}
        AND (w.Data IS v.Data OR v.Data IS NULL OR (w.Data IS NULL AND e.EntityType IN (${PERSON}))))`;
const LINE = `${HASHED.map((name) => `e.${name}`).join(', ')}, e.Hash, v.Data`;

/** Values behind the last entry of the backup. They would keep out the entry that gets their number, and with it every change. */
const STRAY = 'EntryId > (SELECT coalesce(max(Id), 0) FROM main.AuditEntries)';
const exists = (db: Db, rows: string): boolean => scalar(db, `SELECT EXISTS (SELECT 1 FROM ${rows})`) === 1;

type Line = Readonly<Record<string, unknown>>;
function* linesOf(db: Db, rows: string, ...params: SQLInputValue[]): Generator<Line> {
    const statement = db.prepare(`SELECT ${LINE} FROM ${rows}`);
    statement.setReadBigInts(true);
    for (const row of statement.iterate(...params)) yield Object.fromEntries(Object.entries(row).map(([name, value]) => [name, plain(value)]));
}

/** What an entry keeps when it is taken over. */
const KEPT = HASHED.slice(1, HASHED.indexOf('ValuesHash')).filter((name) => name !== 'Batch');
/** Its number and hash where it was written: the last ones of TakenFrom, as each restore that takes it over puts its own before them. */
const origin = (line: Line): string => (line['TakenFrom'] === null ? `${String(line['Id'])}:${String(line['Hash'])}` : String(line['TakenFrom']).split(' ').at(-1)!);
/** The same for an entry and one taken over from it, wherever they are. The values of a person are only in the first. */
const markOf = (line: Line): string => createHash('sha256')
    .update(JSON.stringify([origin(line), KEPT.map((name) => line[name]), PEOPLE.includes(line['EntityType']) ? null : line['Data']])).digest('base64');

/**
 * Runs work without the triggers and the indexes of the history, which the migrator has just compared with those of this release, and
 * makes the same again.
 */
function unguarded<T>(db: Db, work: () => T): T {
    const guards = all(db, `SELECT type, name, sql FROM main.sqlite_schema WHERE tbl_name IN (${NAMES}) AND type IN ('index', 'trigger') AND sql IS NOT NULL ORDER BY type, name`);
    for (const { type, name } of guards) run(db, `DROP ${String(type)} main.${ident(String(name))}`);
    const result = work();
    for (const { sql } of guards) run(db, String(sql));
    return result;
}

/** The history of the data in use, line for line; how many of its entries the backup did not have. */
function replaceHistory(db: Db, last: Last | null): number {
    const entries = [...HASHED, 'Hash'].join(', '), cuts = 'Id, EntryId, StartHash, LastId, LastHash, Entries, At';
    run(db, 'DELETE FROM main.AuditCuts');
    run(db, 'DELETE FROM main.AuditValues');
    run(db, 'DELETE FROM main.AuditEntries');
    run(db, `DELETE FROM main.sqlite_sequence WHERE name IN (${NAMES})`);
    run(db, `INSERT INTO main.AuditEntries (${entries}) SELECT ${entries} FROM live.AuditEntries`);
    run(db, 'INSERT INTO main.AuditValues (EntryId, Data) SELECT EntryId, Data FROM live.AuditValues');
    run(db, `INSERT INTO main.AuditCuts (${cuts}) SELECT ${cuts} FROM live.AuditCuts`);
    return Number(scalar(db, 'SELECT count(*) FROM main.AuditEntries WHERE Id > ?', last?.id ?? 0n));
}

/** Adds the entries that only the data in use has behind those of the backup; how many. */
function joinHistory(db: Db): number {
    let head = headOf(db), taken = 0, batch: unknown, first = 0;
    // Restores of other data may have brought an entry here before, or taken it from here and bring it home now
    const cameBefore = new Set<string>();
    for (const line of linesOf(db, 'main.AuditEntries AS e LEFT JOIN main.AuditValues AS v ON v.EntryId = e.Id WHERE e.TakenFrom IS NOT NULL')) cameBefore.add(markOf(line));
    const isHome = (line: Line, mark: string): boolean => {
        const id = /^\d{1,15}(?=:)/.exec(line['TakenFrom'] === null ? '' : origin(line))?.[0];
        return id !== undefined && linesOf(db, 'main.AuditEntries AS e LEFT JOIN main.AuditValues AS v ON v.EntryId = e.Id WHERE e.Id = ? AND e.TakenFrom IS NULL', BigInt(id))
            .some((one) => markOf(one) === mark);
    };
    for (const entry of linesOf(db, `${ONLY_LIVE} ORDER BY e.Id`)) {
        const mark = markOf(entry);
        if (cameBefore.has(mark) || isHome(entry, mark)) continue;
        const id = (head?.id ?? 0) + 1;
        // Those of one transaction stay together
        if (taken === 0 || entry['Batch'] !== batch) [batch, first] = [entry['Batch'], id];
        const known = typeof entry['Data'] === 'string' && !PEOPLE.includes(entry['EntityType']);
        head = link(db, head, HASHED.slice(1, HASHED.indexOf('ValuesHash')).map((name) => (name === 'Batch' ? first : entry[name])),
            known ? entry['Data'] as string : salted({ name: null, leftOut: true, rows: [] }),
            [`${String(entry['Id'])}:${String(entry['Hash'])}`, ...(entry['TakenFrom'] === null ? [] : [String(entry['TakenFrom'])])].join(' '));
        taken++;
    }
    return taken;
}

type Fault = HistoryCheck['fault'];
/** The first fault of the history of the data in use, before its entries get new hashes, which would hide it. Throws when it cannot be read. */
async function faultOf(live: string): Promise<Fault> {
    const db = openDb(live, { readOnly: true, untrusted: true });
    try {
        run(db, 'BEGIN');
        return (await checkHistory(db, null)).fault;
    } finally {
        db.close();
    }
}
const canBeRead = (live: string): Promise<boolean> => faultOf(live).then(() => true, () => false);

/**
 * All of it, on the prepared backup, whose settings are those it will have; whole or not at all. middle: only the tests give it, for a
 * stop in the middle. When the history of the data in use cannot be read, only what happened since the backup is lost, with a warning
 * and an entry that says so. Any other error throws, so that the restore stops with the data in use as it was: a full disk, or a
 * history of the backup that nothing can be added to, as no change could be saved in such data.
 */
export async function carryHistory(copy: Db, live: string, { who, version }: RestoredBy, log: Log, middle: () => void = () => {}): Promise<void> {
    // The number of the account means nobody, or somebody else, in other data. The name stays
    let by: Who = { ...who, id: null };
    const at = new Date();
    /** fault: of the history of the data in use; there: of that of the backup. */
    const write = (planned: Way, last: Last | null, fault: Fault, there: Fault): void => {
        let way = planned, taken = 0;
        const start = (): void => void append(copy, by, at, historyStart(copy, version));
        const written = withImmediate(copy, () => keepStatements(copy, () => {
            if (way === 'current') taken = unguarded(copy, () => {
                const newer = replaceHistory(copy, last);
                middle();
                return newer;
            });
            else {
                const join = way === 'joined' && exists(copy, ONLY_LIVE);
                if (join || exists(copy, `main.AuditValues WHERE ${STRAY}`)) unguarded(copy, () => {
                    run(copy, `DELETE FROM main.AuditValues WHERE ${STRAY}`);
                    if (!join) return;
                    start();
                    taken = joinHistory(copy);
                    middle();
                });
                if (way === 'joined' && taken === 0) way = 'backup';
            }
            // Off and without an entry: there is no history. One that is there says what happened to it, also while it is off
            if (!switchedOn(copy) && headOf(copy) === null) return false;
            start();
            const note = way === 'lost' ? LOST : way === 'joined' ? TAKEN_OVER : null;
            append(copy, by, at, [additionOf({ action: 'BackupRestored', about: THE_SERVER, values: {
                backupUntil: last?.at ?? null, history: way, takenOver: taken, ...(note === null ? {} : { note }),
                ...(fault === null ? {} : { fault: fault.kind, faultAt: fault.id }),
                ...(there === null ? {} : { backupFault: there.kind, backupFaultAt: there.id }),
            } })]);
            return true;
        }));
        if (!written) return;
        const wrong = [...(fault === null ? [] : ['the data before the restore']), ...(there === null ? [] : ['the backup'])];
        log(wrong.length === 0 ? 'info' : 'warn', wrong.length === 0 ? 'the audit history of the restored data is ready' : `the audit history of ${wrong.join(' and that of ')} has a fault`, {
            event: 'restore-history', history: way, takenOver: taken, ...(fault === null ? {} : { fault: fault.kind, faultAt: fault.id }),
            ...(there === null ? {} : { backupFault: there.kind, backupFaultAt: there.id }),
        });
    };
    const faultThere = async (): Promise<Fault> => (await checkHistory(copy, null)).fault;
    try {
        run(copy, 'ATTACH DATABASE ? AS live', `${pathToFileURL(live).href}?mode=ro`);
        try {
            if (who.id === null || sameAccount(copy, who.id)) by = who;
            const last = lastOf(copy, 'main');
            if (lastOf(copy, 'live') === null) return write('backup', last, null, await faultThere());
            if (last === null ? sameAccount(copy) : liveHas(copy, last)) {
                // An account made after the backup is gone, but the history has it, and its number is not given again (restore/keep.ts)
                by = who;
                return write('current', last, null, null);
            }
            return write('joined', last, await faultOf(live), await faultThere());
        } finally {
            try {
                run(copy, 'DETACH DATABASE live');
            } catch {
                // The error before it counts
            }
        }
    } catch (error) {
        if (isFull(error) || await canBeRead(live)) throw error;
        log('warn', 'the restore could not take over the audit history from the data in use', { event: 'restore-keep', error: errorText(error) });
    }
    write('lost', lastOf(copy, 'main'), null, await faultThere());
}
