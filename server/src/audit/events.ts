// Events of the audit history (#236): what changes no recorded row but belongs to the proof, such as a sign-in, a file with data that
// left the app or a restart. An entry like every other one, with values of its own instead of changed rows.
//
// recordEvent adds one inside a write (lib/db-access.ts): its entry comes behind those of the changed rows, in the same
// transaction and by the same user. event makes a write of its own for one, and none at all while the module is off. No network
// address, no password and no text somebody searched for is ever in an event.
import type { Context } from 'hono';
import { scalar, type Db } from '../db/sqlite.ts';
import { empty } from '../lib/answers.ts';
import type { DbAccess, WriteOptions } from '../lib/db-access.ts';
import { errorText } from '../log.ts';
import { isOn } from '../modules/registry.ts';
import { isBusy, type Log } from '../signin/store.ts';
import type { Addition } from './chain.ts';
import { stored, type Hidden } from './entries.ts';
import { SERVER, whoOf, type Who } from './who.ts';

/** What an event is about. id: null for the server itself, and for an account that does not exist. */
export interface About {
    readonly type: string;
    readonly id: number | null;
    /** What it was called, as in every other entry; a client by its number. */
    readonly name?: string | null;
}

export interface AuditEvent {
    /** Its English name, one of modules/texts/stored.ts */
    readonly action: string;
    readonly about?: About;
    readonly values?: Readonly<Record<string, string | number | null | readonly string[]>>;
    /** The values that were given but are not told: only that there was one. */
    readonly hidden?: Readonly<Record<string, Hidden>>;
}

/** The server itself, as a thing of the history. */
export const THE_SERVER: About = { type: 'Server', id: null };

/** Whether the module is on, and never in a file that is no database of the app. */
export const switchedOn = (db: Db): boolean =>
    scalar(db, "SELECT count(*) FROM sqlite_schema WHERE type = 'table' AND name = 'AppSettings'") === 1 && isOn(db, 'audit');

const pending = new WeakMap<Db, Addition[]>();

/** Runs work, which may record events on this connection (record.ts); what it returns, and its events in order. */
export function withEvents<T>(db: Db, work: () => T): { readonly result: T; readonly events: readonly Addition[] } {
    const events: Addition[] = [];
    pending.set(db, events);
    try {
        return { result: work(), events };
    } finally {
        pending.delete(db);
    }
}

/** The entry of an event, for what puts it in a place of its own (updated.ts); all others go through recordEvent. */
export function additionOf({ action, about, values = {}, hidden = {} }: AuditEvent): Addition {
    const kept = Object.entries(values).map(([name, value]) => [name, typeof value === 'object' && value !== null ? value.map(stored) : stored(value)]);
    return {
        action, entityType: about?.type ?? null, entityId: about?.id ?? null,
        data: { name: stored(about?.name), values: Object.fromEntries(kept) as object, ...(Object.keys(hidden).length > 0 ? { hidden } : {}), rows: [] },
    };
}

/** Adds an event to the entries of the write that runs on this connection; while the module is off it is dropped. */
export function recordEvent(db: Db, what: AuditEvent): void {
    const events = pending.get(db);
    if (events === undefined) throw new Error('An event is only recorded inside a write of the recorder');
    events.push(additionOf(what));
}

/** Records an event that comes with no change; false, and nothing written, while the module is off. A busy database throws (isBusy). */
export async function event(access: DbAccess, who: Who, what: AuditEvent, options: WriteOptions = {}): Promise<boolean> {
    if (!access.read(switchedOn)) return false;
    await access.write(who, (db) => recordEvent(db, what), options);
    return true;
}

/** event for what must go on whatever happens: an entry that cannot be written in time is a warning in the log, and the answer is false. */
export async function eventOrWarning(access: DbAccess, who: Who, what: AuditEvent, log: Log, deadlineMs: number): Promise<boolean> {
    try {
        await event(access, who, what, { deadlineMs });
        return true;
    } catch (error) {
        log('warn', 'an event is not in the audit history', { event: 'audit-event', action: what.action, error: errorText(error) });
        return false;
    }
}

/**
 * The entry of a file with data that is about to be sent, before its first byte: null to go on, else the answer 503, as nothing
 * leaves without its entry. A HEAD sends no file and has none.
 */
export async function exported(c: Context, access: DbAccess, what: Omit<AuditEvent, 'action'>): Promise<Response | null> {
    if (c.req.method === 'HEAD') return null;
    try {
        await event(access, whoOf(c), { ...what, action: 'Exported' }, { signal: c.req.raw.signal });
        return null;
    } catch (error) {
        if (!isBusy(error)) throw error;
        return empty(c, 503);
    }
}

/** The certificate of the server was put in place or removed: its names and its last day, never anything of its key. */
export const certificateChanged = (change: 'saved' | 'removed', names: readonly string[], until: Date | null): AuditEvent =>
    ({ action: 'CertificateChanged', about: THE_SERVER, values: { change, names, until: until?.toISOString() ?? null } });

/** What the service of Let's Encrypt calls once a new certificate is served (hosting/acme/service.ts); without a database it fails, which is a warning there. */
export const certificateIssued = (access: DbAccess | null) => async (names: readonly string[], until: Date): Promise<void> => {
    if (access === null) throw new Error('there is no database');
    await event(access, SERVER, certificateChanged('saved', names, until));
};

/** An import: the name of its file as the browser said it, the rows saved and those that were not. */
export const importedFile = (action: 'ItemsImported' | 'ClientsImported', file: string | null, saved: number, refused: number): AuditEvent =>
    ({ action, values: { file, saved, refused } });
