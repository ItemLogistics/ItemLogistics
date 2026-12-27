// What shows that the end of the audit history (#236) is missing: the check of the chain (check.ts) cannot, as nothing in the file
// says how far it once went. So the server notes the last entry beside the database (db/audit-head-file.ts): at its start, once a minute when
// there is a new one, after a restore and when it stops.
//
// The note is only replaced once the history was compared with it: the noted entry is there, or a restore has taken it over
// (carry.ts), or it went at the end of the keep time, as the chain itself confirms. Otherwise the end was cut off, an older
// database was put back, or the history was written anew: the entry HistoryGap says which entry was expected and which was the
// last one, the log warns, and only then the note goes on from there. While the module is off nothing is recorded or logged, so such a
// note, and one that cannot be read, stays until it is on again.
//
// There is one note in a folder. When it is about another database file that is there too, such as the one this is a copy of, it stays as
// it is, and the end of this file is not watched. With PostgreSQL (#50) the note names the database by its address. One about another
// address, or about a file when the data is in PostgreSQL now or the other way round, counts as none: the log says so once, and a new one takes
// its place. Else a new database would get the entry HistoryGap for a history it never had.
//
// Whoever can write to the folder can also change the note, and everybody who controls the server can. For that the log has
// the last entry too, at the start and once a day (audit-head): the journal can be sent to another computer.
import { get, int, readTogether, run, scalar, type Db } from '../db/db.ts';
import { readRepaired, REPAIRED_KEY } from '../db/audit-guard.ts';
import type { DbAccess } from '../lib/db-access.ts';
import { errorText } from '../log.ts';
import type { Log } from '../signin/store.ts';
import { append, headOf, type Head } from './chain.ts';
import { checkHistory, type HistoryCheck } from './check.ts';
import { additionOf, switchedOn, THE_SERVER, type AuditEvent } from './events.ts';
import { isAbout, readNote, saveNote, subjectOf, type HeadNote } from '../db/audit-head-file.ts';
import { historyStart } from './updated.ts';
import { SERVER } from './who.ts';

const N = (text: string): string => text;
/** The entry HistoryGap in words, with its values expected and last; the pages translate it (modules/texts/stored.ts). */
export const GAP = N('Entries up to {0} were expected, the last one here is {1}.');

/** The hash of the first entry the history ever had; null when that entry is gone and no cut names it. */
const startOf = (db: Db): string | null => (scalar(db, `SELECT coalesce(
    (SELECT StartHash FROM AuditCuts ORDER BY LastId DESC, Id DESC LIMIT 1), (SELECT Hash FROM AuditEntries WHERE Id = 1))`) ?? null) as string | null;

/** Whether the noted entry is in the history, also as one that a restore took over: TakenFrom has the numbers and hashes it had before. */
const hasNoted = (db: Db, { id, hash }: Head): boolean =>
    scalar(db, 'SELECT EXISTS (SELECT 1 FROM AuditEntries WHERE Id = ? AND Hash = ?)', int(id), hash) === 1
    || scalar(db, "SELECT EXISTS (SELECT 1 FROM AuditEntries WHERE TakenFrom IS NOT NULL AND instr(' ' || TakenFrom || ' ', ?) > 0)", ` ${id}:${hash} `) === 1;

/** Whether the noted entry went at the end of the keep time. checked: of the same state of the file; only what it confirms counts. */
export function wasCut(db: Db, { id, hash, startHash }: HeadNote, checked: HistoryCheck): boolean {
    if (checked.shortened === null || startHash === null) return false;
    const cut = get(db, 'SELECT StartHash, LastId, LastHash FROM AuditCuts ORDER BY LastId DESC, Id DESC LIMIT 1');
    const last = Number(cut?.['LastId']);
    return cut?.['StartHash'] === startHash && (last > id || (last === id && cut['LastHash'] === hash));
}

/**
 * Whether an entry already says that this one is missing: the note after it was not written, or another server was first. Also one that a
 * restore took over since, as the number and the hash together name the missing entry wherever it was.
 */
const isTold = (db: Db, { id, hash }: Head): boolean => scalar(db, `SELECT EXISTS (SELECT 1 FROM AuditEntries AS e INNER JOIN AuditValues AS v ON v.EntryId = e.Id
    WHERE e.EntityType = ? AND e.EntityId IS NULL AND e.Action = 'HistoryGap' AND instr(v.Data, ?) > 0)`,
THE_SERVER.type, `"expected":${id},"expectedHash":"${hash}"`) === 1;
/** Whether the history has the noted entry, or already says that it is missing. */
export const isKnown = (db: Db, note: Head): boolean => hasNoted(db, note) || isTold(db, note);

const repairedOf = (db: Db): unknown => scalar(db, 'SELECT Value FROM NodeState WHERE Key = ?', REPAIRED_KEY);

const MINUTE_MS = 60_000, DAY_MS = 24 * 3_600_000;

/** What lies beside the database. note: null for none that says anything about it; leave: it must stay as it is. */
interface Beside {
    readonly note: HeadNote | null;
    readonly state: 'fits' | 'missing' | 'broken' | 'other' | 'elsewhere';
    readonly leave: boolean;
}

export class HeadKeeper {
    private readonly access: DbAccess;
    private readonly version: string | null;
    private readonly log: Log;
    /** What was already said in the log since the last note that was in order, so that a full disk is one line and not one a minute */
    private readonly said = new Set<string>();
    /** Whether the module was on when that was last seen: without it nothing is logged */
    private on = false;
    private working: Promise<void> | null = null;

    constructor(access: DbAccess, version: string | null, log: Log) {
        this.access = access;
        this.version = version;
        this.log = log;
    }

    /** Compares the history with the note, before the server adds anything to it; what is missing is recorded. Never rejects. */
    async atStart(): Promise<void> {
        await this.guarded(async () => {
            const { note, state } = this.beside();
            if (state === 'missing' && this.on && this.access.read(headOf) !== null)
                this.log('warn', 'there is no note of the last entry of the audit history, so whether its end is missing cannot be seen', { event: 'audit-note', note: 'missing' });
            await this.compare(note);
        });
    }

    /** The same, then notes the last entry. Never rejects; a call while another one works waits for that one. */
    keep(): Promise<void> {
        return this.working ??= this.guarded(async () => {
            const { note, leave } = this.beside();
            if (await this.compare(note) && !leave) this.save(note);
        }).finally(() => { this.working = null; });
    }

    /** At once, for the end of the server; a note that the history does not know stays for the next start. */
    keepNow(): void {
        try {
            const { note, leave } = this.beside();
            if (!leave && (note === null || this.access.read((db) => isKnown(db, note)))) this.save(note);
        } catch (error) {
            this.failed(error);
        }
    }

    /** The last entry in the log, while the module is on. */
    logHead(): void {
        try {
            const head = this.access.read((db) => (switchedOn(db) ? headOf(db) : null));
            if (head !== null) this.log('info', 'the last entry of the audit history', { event: 'audit-head', id: head.id, hash: head.hash });
        } catch (error) {
            this.failed(error);
        }
    }

    /** Every minute, and the line in the log once a day; returns what ends it. */
    schedule({ everyMs = MINUTE_MS, dayMs = DAY_MS } = {}): () => void {
        const timers = [setInterval(() => void this.keep(), everyMs), setInterval(() => this.logHead(), dayMs)];
        for (const timer of timers) timer.unref();
        return () => timers.forEach(clearInterval);
    }

    private async guarded(work: () => Promise<void>): Promise<void> {
        try {
            await work();
        } catch (error) {
            this.failed(error);
        }
    }

    private failed(error: unknown): void {
        this.warnOnce('the last entry of the audit history is not noted', { error: errorText(error) });
    }

    private warnOnce(text: string, fields: Record<string, string>): void {
        const key = JSON.stringify(fields);
        if (!this.on || this.said.has(key)) return;
        this.said.add(key);
        this.log('warn', text, { event: 'audit-note', ...fields });
    }

    private read(): HeadNote | null {
        const { place } = this.access;
        // Only PostgreSQL needs the folder
        return place.kind === 'sqlite' ? readNote(place) : readNote(place, this.access.dataDir);
    }

    /** One that is broken says nothing, and a new one takes its place once the log could say so. */
    private beside(): Beside {
        this.on = this.access.read(switchedOn);
        let note: HeadNote | null;
        try {
            note = this.read();
        } catch (error) {
            this.failed(error);
            return { note: null, state: 'broken', leave: !this.on };
        }
        const about = note === null ? null : subjectOf(this.access.place, note);
        if (note === null || about === 'this') return { note, state: note === null ? 'missing' : 'fits', leave: false };
        if (about === 'elsewhere') {
            this.warnOnce('the note of the last entry of the audit history is about another database than the one that is used now, so it counts as none and is replaced',
                { note: 'elsewhere', about: note.place ?? note.file });
            return { note: null, state: 'elsewhere', leave: !this.on };
        }
        this.warnOnce('the note of the last entry of the audit history is about another database file in this folder, so the end of this one is not watched',
            { note: 'other-file', file: note.file });
        return { note: null, state: 'other', leave: true };
    }

    /** Whether the note can be replaced: there is nothing in it that the history does not know, or that is recorded now. */
    private async compare(note: HeadNote | null): Promise<boolean> {
        const { on, known, repaired } = this.access.read((db) => ({ on: switchedOn(db), known: note === null || isKnown(db, note), repaired: repairedOf(db) !== undefined }));
        if (!on) return known;
        // The gap first, so that it says what the last entry was before the server added any
        const goOn = known || await this.explain(note!);
        if (repaired) await this.access.write(SERVER, (db) => this.recordRepair(db));
        return goOn;
    }

    /** For a noted entry that is not there. The long check is rare: only when the server stood still until the end of the keep time. */
    private async explain(note: HeadNote): Promise<boolean> {
        if (await this.access.readPaged(async (db) => wasCut(db, note, await checkHistory(db, null)))) return true;
        const last = await this.access.write(SERVER, (db) => this.recordGap(db, note));
        if (last !== null) this.log('warn', 'the audit history does not go as far as it did', {
            event: 'audit-gap', expected: note.id, expectedHash: note.hash, last: last.id, lastHash: last.hash, backupSet: note.backupSet ?? null,
        });
        return this.access.read((db) => isKnown(db, note));
    }

    /** The end of the history before the entry; null when there was no need for one any more. */
    private recordGap(db: Db, note: HeadNote): Head | null {
        if (!switchedOn(db) || isKnown(db, note)) return null;
        const last = headOf(db) ?? { id: 0, hash: '' };
        this.add(db, { action: 'HistoryGap', about: THE_SERVER, values: {
            expected: note.id, expectedHash: note.hash, expectedAt: note.at, last: last.id, lastHash: last.hash,
            ...(note.backupSet === undefined ? {} : { backupSet: note.backupSet }),
        } });
        return last;
    }

    private recordRepair(db: Db): void {
        const fact = repairedOf(db);
        if (fact === undefined || !switchedOn(db)) return;
        const { at, triggers } = readRepaired(fact);
        this.add(db, { action: 'HistoryUnprotected', about: THE_SERVER, values: { repaired: at, triggers } });
        run(db, 'DELETE FROM NodeState WHERE Key = ?', REPAIRED_KEY);
    }

    /** A history that is gone altogether begins anew. */
    private add(db: Db, event: AuditEvent): void {
        append(db, SERVER, new Date(), [...historyStart(db, this.version), additionOf(event)]);
    }

    /** there: the note that this one replaces */
    private save(there: HeadNote | null): void {
        const now = this.access.read((db) => {
            readTogether(db);
            const row = get(db, 'SELECT Id, Hash, At FROM AuditEntries ORDER BY Id DESC LIMIT 1');
            return row === undefined ? null : { startHash: startOf(db), id: Number(row['Id']), hash: String(row['Hash']), at: String(row['At']) };
        });
        // An empty history leaves the note: it is the only trace of the one that was there
        if (now === null) return;
        const { place } = this.access;
        if (there === null || !isAbout(place, there) || there.id !== now.id || there.hash !== now.hash || there.backupSet !== undefined)
            saveNote(place, now, place.kind === 'sqlite' ? undefined : this.access.dataDir);
        this.said.clear();
    }
}
