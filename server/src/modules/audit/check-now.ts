// "Check now" on the screen of the module (#236): the check of the chain (audit/check.ts) and the comparison with the note of the last
// entry beside the database (audit/head-note.ts), as `server.mjs audit check` does them, and what the screen says of the history.
//
// The result is the entry HistoryChecked. itself.ts has the words for its values, so that the screen and the report say the same. The
// chain alone does not show what the history tells of itself: that its end was missing once, or that a restore could not take it over or
// found a fault, after which the entries have new check values. So the entries that say this are counted (gaps).
//
// Somebody who has the file can write anything into it, also what is no time and no number the app would give. Nothing here may fail by
// that, as it is what the check has to show: such a time is a dash, and a history that cannot be read is a fault like the others.
import { checkHistory, plain, type HistoryCheck } from '../../audit/check.ts';
import { eventOrWarning, THE_SERVER, type AuditEvent } from '../../audit/events.ts';
import { isKnown, wasCut } from '../../audit/head-note.ts';
import { historyBytes } from '../../audit/size.ts';
import type { Who } from '../../audit/who.ts';
import { readNote, subjectOf, type HeadNote } from '../../db/audit-head-file.ts';
import { all, get, type Db, type Row } from '../../db/db.ts';
import { fileOf, placeText, type Place } from '../../db/place.ts';
import { isAway, PostgresError } from '../../db/postgres/errors.ts';
import { historySize } from '../../db/postgres/noted.ts';
import { apiDate } from '../../lib/answers.ts';
import { WRITE_DEADLINE_MS, type DbAccess } from '../../lib/db-access.ts';
import { zoneOfDb } from '../../lib/zone.ts';
import { setting } from '../../lib/settings.ts';
import { errorText } from '../../log.ts';
import type { PageTexts } from '../../pages/texts.ts';
import { isBusy, type Log } from '../../signin/store.ts';
import { timeText } from './describe.ts';
import { aboutItself, CHECKED, shortSum, UNREADABLE } from './itself.ts';

type Values = Readonly<Record<string, unknown>>;

/**
 * The note the end of this history is compared with, or why there is none to compare it with: none there, one that cannot be read, or one about
 * another file. One about a database elsewhere counts as none (audit/head-note.ts).
 */
function noteOf({ place, dataDir }: Pick<DbAccess, 'place' | 'dataDir'>): HeadNote | 'missing' | 'broken' | 'other' {
    try {
        const note = readNote(place, dataDir), about = note === null ? 'elsewhere' : subjectOf(place, note);
        return note === null || about === 'elsewhere' ? 'missing' : about === 'file' ? 'other' : note;
    } catch {
        return 'broken';
    }
}

/**
 * Whether the database could not read what it holds, which is not the same as one that is busy or away. PostgreSQL also ends a statement when
 * somebody stops it or there is no room for it (classes 57 and 53).
 */
const isUnreadable = (error: unknown): boolean => !isBusy(error) && (error instanceof PostgresError ? !isAway(error) && !/^5[37]/.test(error.code)
    : (error as { code?: unknown } | null)?.code === 'ERR_SQLITE_ERROR');
/** What work reads, or this instead when the file cannot be read; failed gets the reason. */
function readable<T>(work: () => T, instead: T, failed?: (error: unknown) => void): T {
    try {
        return work();
    } catch (error) {
        if (!isUnreadable(error)) throw error;
        failed?.(error);
        return instead;
    }
}
/** A stored time as the API writes it; null when it is none, or not one a page can show. */
function timeOf(value: unknown): string | null {
    try {
        const at = apiDate(value);
        return at !== null && /^\d{4}-/.test(at) && !Number.isNaN(Date.parse(at)) ? at : null;
    } catch {
        return null;
    }
}

/** The first or the last entry. As BigInt, as a changed number can be beyond 2^53, for which node:sqlite throws. */
function endOf(db: Db, order: 'ASC' | 'DESC'): Row | undefined {
    const find = db.prepare(`SELECT Id, At, Hash FROM AuditEntries ORDER BY Id ${order} LIMIT 1`);
    find.setReadBigInts(true);
    return find.get();
}

/** How many entries say that others are missing, or that a restore found a fault. */
const gapsIn = (db: Db): number => all(db, `SELECT e.Action AS "Action", v.Data AS "Data" FROM AuditEntries AS e LEFT JOIN AuditValues AS v ON v.EntryId = e.Id
    WHERE e.EntityType = ? AND e.EntityId IS NULL AND e.Action IN ('HistoryGap', 'BackupRestored') ORDER BY e.Id`, THE_SERVER.type)
    .filter((row) => row['Action'] === 'HistoryGap' || foundFault(row['Data'])).length;
/** Whether the values of the entry of a restore say that the history was lost or had a fault; not when they cannot be read. */
function foundFault(data: unknown): boolean {
    try {
        const values = (JSON.parse(String(data)) as { values?: Values } | null)?.values;
        return values?.['history'] === 'lost' || (values?.['fault'] ?? values?.['backupFault'] ?? null) !== null;
    } catch {
        return false;
    }
}

type EventValues = NonNullable<AuditEvent['values']>;
/** What the note says about the end: nothing when it fits, that there was none to compare with, or which entry was expected. */
type EndValues = { readonly note?: string } | { readonly expected: number; readonly expectedHash: string; readonly last: number };
function endValues(db: Db, note: ReturnType<typeof noteOf>, result: HistoryCheck): EndValues {
    if (typeof note === 'string') return { note };
    return isKnown(db, note) || wasCut(db, note, result) ? {} : { expected: note.id, expectedHash: note.hash, last: Number(endOf(db, 'DESC')?.['Id'] ?? 0) };
}

/** The values of the entry; what there is nothing to say about is left out. */
function valuesOf({ entries, fault, shortened, erased }: HistoryCheck, end: EndValues, gaps: number): EventValues {
    return {
        entries, ...(fault === null ? {} : { fault: fault.kind, faultAt: fault.id }), ...end,
        ...(shortened === null ? {} : { deleted: shortened.entries, deletedAt: shortened.at }), ...(erased === 0 ? {} : { erased }), ...(gaps === 0 ? {} : { gaps }),
    };
}

/** at: null when the entry holds no time. */
interface Checked { readonly at: string | null; readonly values: Values }
/**
 * The last check of a database, by its placeText, whose entry could not be added, until a later one is or the server restarts. Without it the screen
 * would go on showing the good result of the check before.
 */
const notAdded = new Map<string, Checked>();

/** Whether the check found the history as it was written, to its end. */
export const isSound = (values: Values): boolean => values['fault'] === undefined && values['expected'] === undefined;

/**
 * Checks the whole history and adds the entry HistoryChecked. When that entry cannot be added, which a damaged file can make impossible, the
 * log warns, and the result is given all the same. signal: ends the check when nobody waits for it any more.
 */
export async function checkNow(access: DbAccess, who: Who, log: Log, signal: AbortSignal | null = null): Promise<Values> {
    // Read first: the server may add entries meanwhile, and the file then has more than the note, never less
    const note = noteOf(access);
    let values: EventValues, error: string | null = null;
    try {
        values = await access.readPaged(async (db) => {
            const result = await checkHistory(db, signal);
            return valuesOf(result, endValues(db, note, result), gapsIn(db));
        });
    } catch (failed) {
        if (!isUnreadable(failed)) throw failed;
        [values, error] = [UNREADABLE, errorText(failed)];
    }
    if (!isSound(values)) log('warn', 'the check of the audit history found a fault', { event: 'audit-check', ...values, ...(error === null ? {} : { error }) });
    if (await eventOrWarning(access, who, { action: CHECKED, about: THE_SERVER, values }, log, WRITE_DEADLINE_MS)) notAdded.delete(placeText(access.place));
    else notAdded.set(placeText(access.place), { at: new Date().toISOString(), values });
    return values;
}

/** What the values of a check say, a line for each. */
export function checkLines(db: Db, texts: PageTexts, values: Values): string[] {
    const zone = zoneOfDb(db), say = { t: texts.t, sum: shortSum, time: (value: unknown) => timeText(texts, zone, setting(db, 'general.timezone') === zone ? null : zone, value) ?? String(value) };
    return Object.keys(values).map((name) => aboutItself(CHECKED, values, name, say)).filter((said) => said !== null && said !== undefined)
        .map((said) => ('sentence' in said ? said.sentence : `${said.field}: ${said.now}`));
}

const LAST_OF = `SELECT e.At, v.Data FROM AuditEntries AS e INNER JOIN AuditValues AS v ON v.EntryId = e.Id
    WHERE e.EntityType = ? AND e.EntityId IS NULL AND e.Action = ? AND e.TakenFrom IS NULL ORDER BY +e.Id DESC LIMIT 1`;

/** Whether other data was put in place of this after that time, as far as it can be read. */
function restoredSince(db: Db, at: string): boolean {
    const restored = timeOf(readable(() => get(db, LAST_OF, THE_SERVER.type, 'BackupRestored'), undefined)?.['At']);
    return restored !== null && Date.parse(restored) > Date.parse(at);
}

/** The last check of this history; one from other data says nothing about it. When it cannot be read, the log has the reason, as the screen says. */
export function lastCheck(db: Db, place: Place, log: Log): Checked | null {
    const later = notAdded.get(placeText(place));
    if (later !== undefined && !restoredSince(db, later.at!)) return later;
    const row = readable(() => get(db, LAST_OF, THE_SERVER.type, CHECKED), null,
        (error) => log('warn', 'the last check of the audit history could not be read', { event: 'audit-check', ...UNREADABLE, error: errorText(error) }));
    if (row === null) return { at: null, values: UNREADABLE };
    if (row === undefined) return null;
    try {
        const { values } = JSON.parse(String(row['Data'])) as { values?: Values };
        return { at: timeOf(row['At']), values: values ?? {} };
    } catch {
        return null;
    }
}

/** The history in numbers, for the screen. Times in UTC; a dash or null for what cannot be read. */
export interface Facts {
    readonly entries: string;
    readonly size: string;
    readonly first: string | null;
    readonly last: { readonly id: number | string; readonly at: string | null; readonly hash: string } | null;
}

export function factsOf(db: Db, place: Place, lang: string): Facts {
    const ends = readable(() => ({ start: endOf(db, 'ASC'), end: endOf(db, 'DESC') }), null), start = ends?.start, end = ends?.end, bytes = db.postgres === undefined ? historyBytes(fileOf(place)) : historySize(db.postgres);
    const number = (value: number, digits = 0): string => new Intl.NumberFormat(lang, { maximumFractionDigits: digits }).format(value);
    // No number is left out, unless somebody changed one
    const entries = ends === null ? NaN : end === undefined ? 0 : Number(end['Id']) - Number(start!['Id']) + 1;
    return {
        entries: Number.isSafeInteger(entries) ? number(entries) : '—',
        size: entries !== 0 && bytes === 0 ? '—' : bytes < 1024 * 1024 ? `${number(Math.ceil(bytes / 1024))} KB` : `${number(bytes / 1024 / 1024, 1)} MB`,
        first: timeOf(start?.['At']),
        last: end === undefined ? null : { id: plain(end['Id']) as number | string, at: timeOf(end['At']), hash: String(end['Hash']) },
    };
}
