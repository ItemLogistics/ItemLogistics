// For the tests of the audit history on both databases (#50): the same work on a SQLite file and on PostgreSQL, and what each history says then.
// DbAccess.write also keeps the index of the search, which PostgreSQL does not have yet; so a write here is the rest of it.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { checkHistory } from '../src/audit/check.ts';
import { audited } from '../src/audit/record.ts';
import type { Who } from '../src/audit/who.ts';
import { all, get, insert, int, run, withImmediate, type Db, type Value } from '../src/db/db.ts';
import { openDb } from '../src/db/open.ts';
import { fileOf, placeAt, type Place } from '../src/db/place.ts';
import { dbAccess, type DbAccess } from '../src/lib/db-access.ts';
import { setValue } from '../src/lib/settings.ts';
import { bookStock, type StockChange } from '../src/stock/change.ts';
import { tempFolder } from './db-helpers.ts';
import { NEW } from './postgres-both.ts';
import { onPostgres } from './postgres-helpers.ts';

export type Kind = 'sqlite' | 'postgres';
export const SWITCH = 'module.audit.enabled';
export const ALEX: Who = { id: 1, username: 'alex', origin: 'page' }, SAM: Who = { id: 2, username: 'sam', origin: 'page' };
const START = Date.UTC(2026, 11, 15, 12);

export interface Entry { readonly action: string; readonly type: string | null; readonly about: number | null; readonly user: string | null; readonly data: Record<string, unknown> | null }
export interface Site {
    readonly kind: Kind;
    readonly place: Place;
    readonly folder: string;
    readonly access: DbAccess;
    /** Runs a statement for both databases that the history does not see. */
    sql(text: string, ...values: Value[]): void;
    rows(text: string, ...values: Value[]): Record<string, unknown>[];
    /** Runs statements in the words of this database. */
    own(text: string): void;
    book<T>(body: (change: StockChange) => T, who?: Who): Promise<T>;
    entries(): Entry[];
    /** Every entry with everything it says, but for what is random: the salt and the hashes that hold it. */
    history(): unknown[];
    fault(): Promise<unknown>;
    /** The rows that are noted at the moment; SQLite has no table for them. */
    noted(): number;
}

export function siteOn(t: TestContext, kind: Kind, accounts = true): Site {
    const place = placeAt(NEW[kind](t)), folder = kind === 'sqlite' ? join(fileOf(place), '..') : tempFolder(t);
    const on = <T>(body: (db: Db) => T): T => { const db = openDb(place, { timeoutMs: 10_000 }); try { return body(db); } finally { db.close(); } };
    const real = dbAccess(place, null, folder);
    // A second later for each write, so that both histories have the same times
    let at = START;
    const access: DbAccess = {
        place, dataDir: folder, read: (body) => real.read(body), readPaged: (body) => real.readPaged(body),
        write: async (who, body) => on((db) => withImmediate(db, () => audited(db, who, new Date(at += 1_000), () => body(db)))),
    };
    // Without the setting the module is on
    on((db) => setValue(db, SWITCH, 'false', new Date(START)));
    if (accounts) on((db) => {
        for (const [name, role] of [['alex', 0], ['sam', 3], ['kim', 2]] as const)
            insert(db, "INSERT INTO Users (Username, PasswordHash, Role, IsActive, CreatedAt) VALUES (?, 'x', ?, 1, '2026-01-02 03:04:05')", name, int(role));
    });
    const rows = (text: string, ...values: Value[]): Record<string, unknown>[] => on((db) => all(db, text, ...values));
    const stored = (): Record<string, unknown>[] => rows('SELECT e.Id, e.Batch, e.At, e.UserId, e.Username, e.Origin, e.ApiKeyId, e.Action, e.EntityType, e.EntityId, e.TakenFrom, v.Data '
        + 'FROM AuditEntries AS e LEFT JOIN AuditValues AS v ON v.EntryId = e.Id ORDER BY e.Id').map(({ Data, ...entry }) => {
        const { salt, ...data } = JSON.parse(String(Data ?? '{}')) as Record<string, unknown>;
        return { ...entry, Data: salt === undefined ? null : data };
    });
    return {
        kind, place, folder, access, rows,
        sql: (text, ...values) => on((db) => void run(db, text, ...values)),
        own: (text) => on((db) => (db.postgres === undefined ? void run(db, text) : void db.postgres.own(text).run())),
        book: (body, who = ALEX) => bookStock(access, who, (text) => text, () => at, body, { request: null, batch: false }),
        entries: () => stored().map((r) => ({ action: String(r['Action']), type: r['EntityType'] as string | null, about: r['EntityId'] as number | null, user: r['Username'] as string | null, data: r['Data'] as Entry['data'] })),
        history: () => stored().map((entry) => JSON.stringify(entry)),
        fault: async () => (await real.readPaged((db) => checkHistory(db, null))).fault,
        noted: () => (kind === 'sqlite' ? 0 : on((db) => Number(get(db, 'SELECT count(*) AS "n" FROM "AuditNoted"')!['n']))),
    };
}

/** The switch of the module, as an admin sets it. */
export const switchTo = (site: Site, on: boolean, who: Who = ALEX): Promise<void> => site.access.write(who, (db) => setValue(db, SWITCH, String(on), new Date(START)));

/** Runs work on a SQLite file and on PostgreSQL: both histories are without a fault and say the same, and nothing stays noted. */
export function onBothTheSame(name: string, work: (site: Site, t: TestContext) => Promise<void>, accounts = true): void {
    test(name, onPostgres, async (t) => {
        const found: unknown[][] = [];
        for (const kind of ['sqlite', 'postgres'] as const) {
            const site = siteOn(t, kind, accounts);
            await work(site, t);
            assert.deepEqual([await site.fault(), site.noted()], [null, 0], kind);
            found.push(site.history());
        }
        assert.deepEqual(found[1], found[0]);
    });
}
