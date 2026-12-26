// The report of the stock counters at the start (stock/counter-check.ts, #65 step 12g): the cases of .NET's StockCounterCheck, and
// that it changes nothing and never stops the start.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { asSqlite } from '../src/db/sqlite.ts';
import { SERVER } from '../src/audit/who.ts';
import { reportCounters } from '../src/stock/counter-check.ts';
import { sendOut, takeBack } from '../src/modules/maintenance/maintenance.ts';
import { checkIn, checkOut, markLost } from '../src/stock/records.ts';
import { tempFolder } from './db-helpers.ts';
import type { LogLine } from './front-call-helpers.ts';
import { sql, stock } from './stock-helpers.ts';
import { addUnit } from './stock-read-helpers.ts';

function report(file: string): LogLine[] {
    const lines: LogLine[] = [];
    reportCounters(file, (level, msg, fields = {}) => void lines.push({ level, msg, fields }));
    return lines;
}
const sentences = (file: string): string[] => report(file).map(({ level, msg }) => {
    assert.equal(level, 'warn');
    assert.ok(msg.startsWith('Stock counter does not match the records. '), msg);
    return msg.slice('Stock counter does not match the records. '.length);
});

/** A drill of 20 pieces: 5 out (2 of them lost), 3 came back, 4 are away for maintenance, 1 was. All counters are right. */
async function booked(s: ReturnType<typeof stock>): Promise<number> {
    const id = s.reusable('Drill', 20);
    const out = (quantity: number) => s.book((c) => checkOut(c, { itemId: id, checkedOutBy: 'Sam', quantity, notes: null, clientId: null, jobNumber: null }));
    await out(3);
    const lost = await out(2);
    const back = await out(3);
    await s.book((c) => markLost(c, lost.record.id, null));
    await s.book((c) => checkIn(c, back.record.id, null));
    await s.book((c) => sendOut(c, { itemId: id, quantity: 1, vendorId: null, notes: null }));
    await s.book((c) => takeBack(c, id, null));
    await s.book((c) => sendOut(c, { itemId: id, quantity: 4, vendorId: null, notes: null }));
    return id;
}

test('counters that match say nothing, whatever was booked', async (t) => {
    const s = stock(t);
    const id = await booked(s);
    s.reusable('Unused', 2);
    const { CheckedOutCount, LostCount, OutForMaintenanceCount } = s.item(id);
    assert.deepEqual([CheckedOutCount, LostCount, OutForMaintenanceCount].map(Number), [3, 2, 4], 'none of the three is 0');
    assert.deepEqual(report(s.file), []);
});

test('one warning for each counter that differs, by item, and nothing is changed', async (t) => {
    const s = stock(t);
    const id = await booked(s);
    const other = s.reusable("O'Neil's saw", 1);
    sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = 1, LostCount = 0, OutForMaintenanceCount = 5 WHERE Id = ?', id);
    sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = 2 WHERE Id = ?', other);
    const before = s.everything();
    assert.deepEqual(sentences(s.file), [
        `Item ${id} 'Drill': counter says 1 checked out, records say 3.`,
        `Item ${id} 'Drill': counter says 0 lost, records say 2.`,
        `Item ${id} 'Drill': counter says 5 in maintenance, records say 4.`,
        `Item ${other} 'O'Neil's saw': counter says 2 checked out, records say 0.`,
    ]);
    assert.equal(s.everything(), before);
});

test('a NULL counter counts as 0; other items and records without an item do not count', async (t) => {
    const s = stock(t);
    const id = s.reusable('Converted', 1);
    sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = NULL, LostCount = NULL, OutForMaintenanceCount = NULL WHERE Id = ?', id);
    const screws = s.consumable('Screws', 5);
    const kit = s.kit('Case', [[id, 1]]);
    for (const item of [screws, kit]) sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = 9, LostCount = 9 WHERE Id = ?', item);
    const gone = s.reusable('Gone', 5);
    for (const item of [screws, gone])
        await s.book((c) => c.db.prepare(`INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) VALUES (?, 'sam', 1, '2026-01-05 00:00:00', 0)`).run(BigInt(item)));
    await s.gone(gone);
    assert.deepEqual(sentences(s.file), []);
    sql(s.file, `INSERT INTO MaintenanceVisits (InventoryItemId, Quantity, OutForMaintenanceAt) VALUES (?, 2, '2026-01-08 00:00:00')`, id);
    assert.deepEqual(sentences(s.file), [`Item ${id} 'Converted': counter says 0 in maintenance, records say 2.`]);
});

test('a file that cannot be read is one warning, and the start goes on', (t) => {
    const folder = tempFolder(t);
    writeFileSync(join(folder, 'broken.db'), 'no database '.repeat(100));
    writeFileSync(join(folder, 'empty.db'), '');
    for (const name of ['missing.db', 'broken.db', 'empty.db']) {
        const lines = report(join(folder, name));
        assert.deepEqual(lines.map(({ level, msg }) => [level, msg]), [['warn', 'Stock counters could not be compared with the records.']], name);
        assert.ok(String(lines[0]!.fields['error']).length > 5);
    }
});

test('more serial numbers than pieces: one warning, after those of the counters; removed ones and other items do not count', async (t) => {
    const s = stock(t);
    const drill = s.reusable('Drill', 2), screws = s.consumable('Screws', 0), gone = s.reusable('Gone', 0), below = s.reusable('Below', -1);
    for (const serial of ['A', 'B']) addUnit(s.file, drill, serial);
    addUnit(s.file, drill, 'C', { RetiredAt: '2026-01-05 00:00:00' });
    for (const item of [screws, gone]) addUnit(s.file, item, 'A');
    await s.gone(gone);
    assert.deepEqual([sentences(s.file), Number(s.item(below)['Quantity'])], [[], -1]);
    sql(s.file, 'UPDATE InventoryItems SET Quantity = 1, LostCount = 1 WHERE Id = ?', drill);
    const before = s.everything();
    assert.deepEqual(sentences(s.file), [`Item ${drill} 'Drill': counter says 1 lost, records say 0.`, `Item ${drill} 'Drill': quantity is 1, pieces with a serial number are 2.`]);
    assert.equal(s.everything(), before);
});

test('a checkout that names two machines, and one that is open in a machine that is gone (#11)', async (t) => {
    const s = stock(t);
    const laptop = s.reusable('Laptop', 1), unit = addUnit(s.file, laptop, 'L1'), ram = s.reusable('RAM', 9), usb = s.reusable('USB', 9);
    s.client(4, null, 'Ada', null);
    sql(s.file, "INSERT INTO ClientMachines (Id, ClientId, Name, Number, NumberKey, CreatedAt) VALUES (7, 4, 'PC', 'P1', 'P1', 'x')");
    const record = (id: number, item: number, own: number | null, client: number | null, more = 'NULL, 0'): Promise<void> => s.access.write(SERVER, (db) => {
        asSqlite(db).exec(`INSERT INTO CheckoutRecords (Id, InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, InstalledInUnitId, InstalledInClientMachineId)
            VALUES (${id}, ${item}, 'x', 1, 'x', ${more}, ${own}, ${client})`);
        asSqlite(db).exec(`UPDATE InventoryItems SET CheckedOutCount = (SELECT count(*) FROM CheckoutRecords AS r WHERE r.InventoryItemId = InventoryItems.Id AND r.CheckedInAt IS NULL),
            LostCount = (SELECT count(*) FROM CheckoutRecords AS r WHERE r.InventoryItemId = InventoryItems.Id AND r.IsLost)`);
    });
    await record(1, ram, unit, null);
    await record(2, ram, null, 7);
    assert.deepEqual(sentences(s.file), []);
    // A lost or ended record can name one that is gone: the piece is in nothing any more
    await record(3, usb, 99, null, "'x', 0");
    await record(4, usb, null, 99, "'x', 1");
    assert.deepEqual(sentences(s.file), []);
    await record(5, usb, 99, null);
    await record(6, usb, null, 99);
    await record(7, ram, unit, 7, "'x', 0");
    const gone = (id: number): string => `Item ${usb} 'USB': checkout ${id} is installed in a machine that is gone.`;
    const two = `Item ${ram} 'RAM': checkout 7 names two machines.`;
    assert.deepEqual(sentences(s.file), [two, gone(5), gone(6)]);
    sql(s.file, "UPDATE ItemUnits SET RetiredAt = 'x'");
    assert.deepEqual(sentences(s.file), [`Item ${ram} 'RAM': checkout 1 is installed in a machine that is gone.`, two, gone(5), gone(6)]);
});
