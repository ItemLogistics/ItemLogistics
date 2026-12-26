// How long it takes to know where the pieces of a long list are (#11, src/stock/unit-places.ts), for an item with far more pieces, loans
// and records in check than a site has, and to enter a number that was away. It measures time, so it runs alone (npm run test:timing).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { itemById } from '../src/stock/item-row.ts';
import { machinesNow } from '../src/stock/machines.ts';
import { beforeList } from '../src/stock/move-unit.ts';
import { FreePlaces } from '../src/stock/unit-places.ts';
import { addSerial } from '../src/stock/unit-edit.ts';
import { machines, type Machines } from './machine-helpers.ts';
import { rows, sql } from './stock-helpers.ts';

/** The processor time of a list about a fifth of the pieces of an item, the best of some rounds: other programs on the machine do not count. */
function measure(s: Machines, name: string, pieces: number, inCheck: boolean): number {
    const loans = pieces * 0.3, item = s.drill(name, pieces * 1.3);
    // Every loan began between two numbers, so no two pieces are equal
    sql(s.file, `WITH RECURSIVE n(i) AS (VALUES (0) UNION ALL SELECT i + 1 FROM n WHERE i < ?)
        INSERT INTO ItemUnits (InventoryItemId, SerialNumber, SerialKey, CreatedAt) SELECT ?, ? || i, ? || i, datetime('2026-11-01', (5 * i + 3) || ' minutes') FROM n`, pieces - 1, item, name, name);
    sql(s.file, `WITH RECURSIVE n(i) AS (VALUES (0) UNION ALL SELECT i + 1 FROM n WHERE i < ?)
        INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) SELECT ?, 'P' || i, 1, datetime('2026-11-01', (? * i) || ' minutes'), 0 FROM n`, loans - 1, item, inCheck ? 7 : 16);
    sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = ? WHERE Id = ?', loans, item);
    if (inCheck) sql(s.file, 'INSERT INTO CheckRecords (CheckoutRecordId, LocationId) SELECT Id, ? FROM CheckoutRecords WHERE InventoryItemId = ?', s.returns, item);
    const oldest = Number(rows(s.file, 'SELECT min(Id) AS Id FROM CheckoutRecords WHERE InventoryItemId = ?', item)[0]!['Id']);
    // In check all of them say so, and each gets a record of the one group
    const listed = rows(s.file, 'SELECT Id FROM ItemUnits WHERE InventoryItemId = ? ORDER BY Id LIMIT ? OFFSET ?', item, pieces / 5, pieces * 0.4)
        .map((r) => ({ unitId: Number(r['Id']), recordId: inCheck ? oldest : null, quantity: 1 }));
    return s.read((db) => {
        assert.equal(new FreePlaces(db, itemById(db, item)!).of(listed[0]!.unitId).there, true);
        return Math.min(...Array.from({ length: 30 }, () => {
            const start = process.cpuUsage(), { free } = beforeList({ db } as unknown as Parameters<typeof beforeList>[0], item, listed, machinesNow(db, [item]), true)!;
            const { user, system } = process.cpuUsage(start);
            assert.deepEqual([free.size, [...free.values()].filter(({ record }) => record !== null).length], [listed.length, inCheck ? listed.length : 0]);
            return (user + system) / 1000;
        }));
    });
}

/** The processor time of entering a number again, with hundreds of loans without one. isBack: it came back since they began, so it is on none of them. */
async function enter(s: Machines, name: string, pieces: number, isBack: boolean): Promise<number> {
    const loans = pieces * 0.3, item = s.drill(name, pieces * 1.3), times: number[] = [];
    sql(s.file, `WITH RECURSIVE n(i) AS (VALUES (0) UNION ALL SELECT i + 1 FROM n WHERE i < ?)
        INSERT INTO ItemUnits (InventoryItemId, SerialNumber, SerialKey, CreatedAt) SELECT ?, ? || i, ? || i, datetime('2026-11-01', (5 * i + 3) || ' minutes') FROM n`, pieces - 1, item, name, name);
    sql(s.file, `WITH RECURSIVE n(i) AS (VALUES (0) UNION ALL SELECT i + 1 FROM n WHERE i < ?)
        INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) SELECT ?, 'P' || i, 1, datetime('2026-11-01', (16 * i) || ' minutes'), 0 FROM n`, loans - 1, item);
    sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = ? WHERE Id = ?', loans, item);
    const unit = Number(rows(s.file, 'SELECT max(Id) AS Id FROM ItemUnits WHERE InventoryItemId = ?', item)[0]!['Id']);
    if (isBack) sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, UnitId)
        VALUES (?, 'Kim', 1, datetime('2026-12-10'), datetime('2026-12-11'), 0, ?)`, item, unit);
    for (let round = 0; round < 10; round++) {
        sql(s.file, 'UPDATE ItemUnits SET RetiredAt = CreatedAt WHERE Id = ?', unit);
        await s.book((c) => {
            const start = process.cpuUsage(), { outWithout } = addSerial(c, { itemId: item, serialNumber: `${name}${pieces - 1}` }), { user, system } = process.cpuUsage(start);
            assert.equal(outWithout.length, isBack ? 0 : loans);
            times.push((user + system) / 1000);
        });
    }
    return Math.min(...times);
}

// Six times what it takes on a fast machine, as a busy CI runner needs three times as long. A look at the whole item for each row takes seconds
for (const [inCheck, most] of [[false, 150], [true, 600]] as const) test(`a thousand pieces and a list of 200 rows${inCheck ? ', all from one check place' : ''}: where they are is known at once`, (t) => {
    const took = measure(machines(t), 'Fan', 1000, inCheck);
    t.diagnostic(`${took.toFixed(1)} ms`);
    assert.ok(took < most, `${took} ms`);
});

for (const isBack of [true, false]) test(`a number entered again on an item with a thousand pieces and 300 loans${isBack ? ', whose piece is on none of them' : ''}`, async (t) => {
    const took = await enter(machines(t), 'Fan', 1000, isBack);
    t.diagnostic(`${took.toFixed(1)} ms`);
    assert.ok(took < 120, `${took} ms`);
});
