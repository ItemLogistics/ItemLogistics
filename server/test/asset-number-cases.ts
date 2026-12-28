// The migration of the additional number (#457, src/db/v0002-asset-number.ts) on the frozen database of 1.0.0: the cases of
// db-asset-number.test.ts (SQLite) and postgres-asset-number.test.ts. Every row is kept, and there is a way back. 1.0.0 then runs on the
// new tables, as the updater does not touch the data: it leaves them as they are, writes with the statements it was released with
// (AS_1_0_0), and the numbers are still there when the new release comes back.
import assert from 'node:assert/strict';
import type { Migration } from '../src/db/migration.ts';
import { MIGRATIONS } from '../src/db/migrations.ts';
import { V1 } from './db-next-cases.ts';

/** This release as it is today; a later one has more migrations behind this one. */
export const NOW: readonly Migration[] = MIGRATIONS.slice(0, MIGRATIONS.findIndex(({ id }) => id === 'v0002_asset_number') + 1);

/** One of the two databases: runs statements, gives rows as text, and starts a release on it. */
export interface Held {
    readonly run: (sql: string) => void;
    readonly rows: (sql: string) => string[];
    /** Everything in it, to show that a start changed nothing. */
    readonly all: () => string;
    readonly start: (list: readonly Migration[], mode?: 'start' | 'check') => { readonly code: number; readonly events: readonly string[]; readonly unknown: unknown };
}

export const OLD_COLUMNS = '"Id", "InventoryItemId", "SerialNumber", "SerialKey", "LocationId", "CreatedAt", "RetiredAt", "LeftStock"';
export const NUMBERS = 'SELECT "Id", "AssetNumber", "AssetKey" FROM "ItemUnits" ORDER BY "Id"';
const GIVE = `UPDATE "ItemUnits" SET "AssetNumber" = 'inv-' || "Id", "AssetKey" = 'INV-' || "Id"`;

/** What 1.0.0 writes to a piece, word for word (stock/unit-edit.ts, unit-write.ts, item-location.ts there), with values in place of the parameters. */
const AS_1_0_0 = [
    ...['NEW-1', 'NEW-2'].map((serial) => `INSERT INTO "ItemUnits" ("InventoryItemId", "SerialNumber", "SerialKey", "CreatedAt") VALUES (5, '${serial}', '${serial}', '2026-12-20 08:00:00')`),
    `UPDATE "ItemUnits" SET "SerialNumber" = 'renamed', "SerialKey" = 'RENAMED' WHERE "Id" = 1`,
    'UPDATE "ItemUnits" SET "LocationId" = 1 WHERE "Id" = 1',
    `UPDATE "ItemUnits" SET "RetiredAt" = '2026-12-20 08:00:00', "LeftStock" = 1, "LocationId" = NULL WHERE "Id" = 2`,
    `UPDATE "ItemUnits" SET "SerialNumber" = 'PMP-OLD', "SerialKey" = 'PMP-OLD', "RetiredAt" = NULL, "LeftStock" = 0, "LocationId" = NULL, "CreatedAt" = '2026-12-20 08:00:00' WHERE "Id" = 3`,
];

export function kept(held: Held): void {
    const rows = (columns: string): string[] => held.rows(`SELECT ${columns} FROM "ItemUnits" ORDER BY "Id"`);
    const before = rows(OLD_COLUMNS), others = ['InventoryItems', 'CheckoutRecords', 'AuditEntries', 'Users', 'AppSettings'].map((table) => `SELECT * FROM "${table}" ORDER BY "Id"`);
    const was = others.map(held.rows);
    assert.equal(before.length, 3);
    const { code, events } = held.start(NOW);
    assert.deepEqual([code, events.filter((event) => event !== 'backup')], [0, ['migrate-start', 'migration', 'migrated']]);
    assert.deepEqual([rows(OLD_COLUMNS), others.map(held.rows)], [before, was]);
    assert.deepEqual(held.rows(NUMBERS), ['1||', '2||', '3||']);
}

export function wayBack(held: Held): void {
    assert.equal(held.start(NOW).code, 0);
    held.run(GIVE);
    const newer = held.all();
    for (const mode of ['start', 'check'] as const) {
        const { code, events, unknown } = held.start(V1, mode);
        assert.deepEqual([code, events, unknown], [0, ['migrate-start', 'newer'], 'v0002_asset_number'], '1.0.0 starts on it');
    }
    assert.equal(held.all(), newer, 'and changes nothing by that');
    for (const sql of AS_1_0_0) {
        held.run('DELETE FROM "SearchQueue"');
        held.run(sql);
        assert.ok(held.rows('SELECT "Of" FROM "SearchQueue"').length > 0, `its search learns of ${sql}`);
    }
    const [, , , fourth, fifth] = held.rows('SELECT "Id" FROM "ItemUnits" ORDER BY "Id"');
    assert.deepEqual(held.rows(NUMBERS), ['1|inv-1|INV-1', '2|inv-2|INV-2', '3|inv-3|INV-3', `${fourth!}||`, `${fifth!}||`], 'each piece has its number still, and two new ones have none');
    const { code, events } = held.start(NOW);
    assert.deepEqual([code, events], [0, ['migrate-start', 'up-to-date']], 'and the new release goes on with them');
    // The index is there: no number twice
    assert.throws(() => held.run(`UPDATE "ItemUnits" SET "AssetKey" = 'INV-1' WHERE "Id" = 2`), /unique/i);
    held.run('DELETE FROM "SearchQueue"');
    held.run(`UPDATE "ItemUnits" SET "AssetNumber" = 'x' WHERE "Id" = 1`);
    assert.deepEqual(held.rows('SELECT "Kind", "Of" FROM "SearchQueue"'), ['item|5']);
}
