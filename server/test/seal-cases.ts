// The migration of the seals (#460, src/db/v0007-seals.ts) on the frozen database of 1.0.0: the cases of db-seals.test.ts (SQLite) and
// postgres-seals.test.ts. It makes one table and touches nothing else. The updater leaves the data as it is, so an older release then runs with that
// table there: it never looks at it, and writes with the statements it was released with. What it did to a sealed piece is seen in the records
// (seal-states.test.ts), and a seal whose piece it deleted keeps its row, as its number is used.
import assert from 'node:assert/strict';
import type { Migration } from '../src/db/migration.ts';
import { MIGRATIONS } from '../src/db/migrations.ts';
import { NOW as AS_OF_1_1_0, type Held } from './asset-number-cases.ts';
import { NOW as AS_OF_1_2_0 } from './condition-cases.ts';
import { V1 } from './db-next-cases.ts';
import { NOW as AS_OF_1_3_0 } from './service-cases.ts';
import { OTHERS } from './software-cases.ts';

/** This release as it is today; a later one has more migrations behind this one. */
export const NOW: readonly Migration[] = MIGRATIONS.slice(0, MIGRATIONS.findIndex(({ id }) => id === 'v0007_seals') + 1);
/** The migrations of the released versions, and which of those of this one each does not know. */
export const EARLIER = ([['1.0.0', V1], ['1.1.0', AS_OF_1_1_0], ['1.2.0', AS_OF_1_2_0], ['1.3.0', AS_OF_1_3_0]] as const)
    .map(([version, from]) => ({ version, from, unknown: NOW.slice(from.length).map(({ id }) => id).join() }));

export const SEALS = 'SELECT "Id", "UnitId", "Number", "NumberKey", "SealedAt", "SealedBy", "LookedAt", "LookedBy", "EndedAt", "EndedBy", "Outcome", "TouchedAt" FROM "Seals" ORDER BY "Id"';

export function kept(held: Held): void {
    const was = OTHERS.map(held.rows);
    for (const { version, from } of EARLIER) assert.equal(held.start(from).code, 0, version);
    const { code, events } = held.start(NOW);
    assert.deepEqual([code, events.filter((event) => event !== 'backup')], [0, ['migrate-start', ...NOW.slice(AS_OF_1_3_0.length).map(() => 'migration'), 'migrated']]);
    assert.deepEqual([OTHERS.map(held.rows), held.rows(SEALS)], [was, []], 'nothing is sealed');
    assert.deepEqual(held.start(NOW).events, ['migrate-start', 'up-to-date']);
}

const AT = '2026-12-20 08:00:00', LATER = '2026-12-21 08:00:00';
const seal = (unit: number, number: string, ended: string | null = null): string => `INSERT INTO "Seals" ("UnitId", "Number", "NumberKey", "SealedAt", "SealedBy", "LookedAt", "LookedBy", "EndedAt", "EndedBy", "Outcome")
    VALUES (${unit}, '${number}', '${number}', '${AT}', 'ada', '${AT}', 'ada', ${ended === null ? 'NULL, NULL, NULL' : `'${LATER}', 'ada', '${ended}'`})`;
/** Both pumps are sealed, the first for the second time, and a numbered drill. */
const FILLED = [`INSERT INTO "ItemUnits" ("InventoryItemId", "SerialNumber", "SerialKey", "CreatedAt") VALUES (2, 'DRL-1', 'DRL-1', '${AT}')`,
    seal(1, 'A-1', 'Opened'), seal(1, 'A-2'), seal(2, 'A-3'), seal(4, 'A-4')];
/** What each earlier release writes, word for word (records.ts, unit-edit.ts, item-delete.ts there): the first pump removed, the drill deleted. */
const AS_BEFORE = [
    `UPDATE "ItemUnits" SET "RetiredAt" = '${LATER}', "LeftStock" = 1, "LocationId" = NULL WHERE "Id" = 1`,
    'DELETE FROM "CheckRecords" WHERE "CheckoutRecordId" IN (SELECT "Id" FROM "CheckoutRecords" WHERE "InventoryItemId" = 2)',
    ...['CheckoutRecords', 'ItemUnits', 'ItemCosts', 'MaintenanceSchedules', 'MaintenanceVisits'].map((table) => `DELETE FROM "${table}" WHERE "InventoryItemId" = 2`),
    'DELETE FROM "KitComponents" WHERE "KitItemId" = 2 OR "ComponentItemId" = 2', 'DELETE FROM "InventoryItems" WHERE "Id" = 2',
];

/** from: the release the database was updated from. unknown: the migrations it does not know. */
export function wayBack(held: Held, { from, unknown }: Pick<(typeof EARLIER)[number], 'from' | 'unknown'>): void {
    assert.equal(held.start(from).code, 0);
    assert.equal(held.start(NOW).code, 0);
    for (const sql of FILLED) held.run(sql);
    const seals = held.rows(SEALS), newer = held.all();
    assert.deepEqual([seals.length, seals[0]], [4, `1|1|A-1|A-1|${AT}|ada|${AT}|ada|${LATER}|ada|Opened|`]);
    for (const mode of ['start', 'check'] as const) {
        const { code, events, unknown: said } = held.start(from, mode);
        assert.deepEqual([code, events, said], [0, ['migrate-start', 'newer'], unknown], 'the release before starts on it');
    }
    assert.equal(held.all(), newer, 'and changes nothing by that');
    for (const sql of AS_BEFORE) held.run(sql);
    assert.deepEqual(held.rows(SEALS), seals, 'also the seals of a piece that is gone');
    assert.deepEqual(held.start(NOW).events, ['migrate-start', 'up-to-date'], 'and the new release goes on with them');
    assert.deepEqual(held.rows(SEALS), seals);
    // A number is used once, over all rows, and no new row gets the Id of a deleted one
    assert.throws(() => held.run(seal(2, 'A-4')), /unique/i);
    held.run(seal(2, 'A-5'));
    const last = (): number => Number(held.rows('SELECT max("Id") FROM "Seals"')[0]), first = last();
    held.run(`DELETE FROM "Seals" WHERE "Id" = ${first}`);
    held.run(seal(2, 'A-5'));
    assert.equal(last(), first + 1);
}
