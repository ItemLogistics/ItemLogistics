// The audit history of a site that is restored (audit-restore.test.ts, restore-keep.test.ts): changes with their entries on any
// database file, and what the history says afterwards.
import assert from 'node:assert/strict';
import { type TestContext } from 'node:test';
import { checkHistory, type HistoryCheck } from '../src/audit/check.ts';
import { insert, withImmediate, type Db } from '../src/db/db.ts';
import { headSchema } from '../src/db/migrator.ts';
import { compareSchema, readSchema } from '../src/db/schema.ts';
import { asSqlite } from '../src/db/sqlite.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { setValue } from '../src/lib/settings.ts';
import { createClient } from '../src/modules/clients/store.ts';
import { bookStock, type StockChange } from '../src/stock/change.ts';
import { deleteClient } from '../src/stock/clients.ts';
import { execute, fileOf, openDb, type At } from './any-db.ts';
import { intact, site } from './restore-helpers.ts';
import { open } from './signin-helpers.ts';
import { ALEX, english, rows } from './stock-helpers.ts';
import { NOW } from './step7-helpers.ts';

export const SWITCH = 'module.audit.enabled';
export const OTHER_SERVER = "UPDATE Users SET CreatedAt = '2020-02-02 02:02:02'";
/** Takes the guards of the history away, so that a test can change what is in it. */
export const OPEN = ['TR_AuditEntries_Update', 'TR_AuditEntries_Delete', 'TR_AuditValues_Update', 'TR_AuditValues_Delete'].map((name) => `DROP TRIGGER IF EXISTS ${name};`).join(' ');
export const NO_HISTORY = `${OPEN} DELETE FROM AuditCuts; DELETE FROM AuditValues; DELETE FROM AuditEntries;`;
export type Data = { name: string | null; leftOut?: boolean; values?: Record<string, unknown>; rows: unknown[] };
export interface Line { id: number; batch: number; user: string | null; userId: number | null; origin: string; action: string; type: string | null; about: number | null; from: string | null; hash: string; at: string; data: Data }

export const lines = (file: At): Line[] => rows(file, 'SELECT e.*, v.Data FROM AuditEntries AS e LEFT JOIN AuditValues AS v ON v.EntryId = e.Id ORDER BY e.Id').map((r) => ({
    id: Number(r['Id']), batch: Number(r['Batch']), user: r['Username'] as string | null, userId: r['UserId'] as number | null, origin: String(r['Origin']),
    action: String(r['Action']), type: r['EntityType'] as string | null, about: r['EntityId'] as number | null, from: r['TakenFrom'] as string | null,
    hash: String(r['Hash']), at: String(r['At']), data: JSON.parse(String(r['Data'] ?? 'null')) as Data,
}));
export const hashes = (file: At): string[] => lines(file).map((line) => line.hash);
export const actions = (all: readonly Line[]): string[] => all.map((line) => line.action);
export const check = (file: At): Promise<HistoryCheck> => dbAccess(file).readPaged((db) => checkHistory(db, null));
/** What the entry of the restore says; it is the last one. */
export const said = (file: At): Record<string, unknown> | undefined => {
    const last = lines(file).at(-1);
    assert.equal(last?.action, 'BackupRestored');
    assert.deepEqual([last?.type, last?.from], ['Server', null]);
    return last?.data.values;
};

/** The history has no fault and as many entries, and its triggers and indexes are those of this release. */
export async function sound(file: At, entries: number): Promise<void> {
    const found = await check(file);
    assert.deepEqual([found.fault, found.entries], [null, entries]);
    const db = open(file);
    try {
        assert.deepEqual(compareSchema(readSchema(asSqlite(db)), headSchema()), { differs: [], extra: [] });
    } finally {
        db.close();
    }
    intact(fileOf(file));
}

export const inOne = <T>(file: At, work: (db: Db) => T): T => {
    const db = openDb(file);
    try {
        return withImmediate(db, () => work(db));
    } finally {
        db.close();
    }
};
/** Somebody who only has the file: without the triggers, which are as before afterwards. */
export function tamper(file: At, sql: string): void {
    inOne(file, (db) => {
        const guards = db.prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'trigger' AND tbl_name LIKE 'Audit%'").all();
        for (const { name } of guards) execute(db, `DROP TRIGGER "${String(name)}"`);
        execute(db, sql);
        for (const guard of guards) execute(db, String(guard['sql']));
    });
}

/** Writes on any file, in the recorder. */
export function on(file: At) {
    const access = dbAccess(file, '1.0');
    const book = <T>(body: (change: StockChange) => T): Promise<T> => bookStock(access, ALEX, english, () => NOW, body, { request: null, batch: false });
    return {
        module: (state: 'true' | 'false' | null = 'true'): Promise<void> => access.write(ALEX, (db) => setValue(db, SWITCH, state)),
        rename: (id: number, name: string): Promise<unknown> => access.write(ALEX, (db) => db.prepare('UPDATE InventoryItems SET Name = ? WHERE Id = ?').run(name, id)),
        account: (name: string): Promise<number> => access.write(ALEX, (db) => insert(db, `INSERT INTO Users (Username, PasswordHash, Role, IsActive, CreatedAt)
            VALUES (?, 'x', 0, 1, '2026-12-15 12:00:00')`, name)),
        client: (name: string): Promise<number> => book((c) => createClient(c, {
            firstName: name, lastName: `${name}-Last`, phone: null, email: `${name}@example.test`, dateOfBirth: null, address: null, notes: null, number: null, numberTemplateId: null,
        }).id),
        forget: (id: number): Promise<unknown> => book((c) => void deleteClient(c, id)),
    };
}

/** A site with the module on, its history begun by alex: HistoryStarted, the switch. */
export async function recording(t: TestContext) {
    const s = site(t), live = on(s.live);
    await live.module();
    return { ...s, ...live };
}
