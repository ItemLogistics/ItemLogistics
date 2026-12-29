// The bookings of pieces people take and bring back (src/stock/records.ts, #65 step 10a), with the cases of the .NET app's
// LostItemTests, WriteOffTests, JobNumberFormatTests and the checkout parts of StockTransactionTests and
// JobNumberRecordingTests: the counters each function changes, the first refusal, the row, the log and the messages, and
// that a booking is saved whole or not at all.
import assert from 'node:assert/strict';
import test from 'node:test';
import { SERVER } from '../src/audit/who.ts';
import { bookStock, Refused, type StockChange } from '../src/stock/change.ts';
import { jobNumber, JOB_NUMBER_LENGTH } from '../src/stock/borrower.ts';
import { splitOff } from '../src/stock/record-rows.ts';
import { checkIn, checkOut, markFound, markLost } from '../src/stock/records.ts';
import { isBusy } from '../src/signin/store.ts';
import { writeOff } from '../src/stock/write-off.ts';
import { alter, execute } from './any-db.ts';
import { open } from './signin-helpers.ts';
import { patient } from './step7-helpers.ts';
import { ALEX, english, NOW_TEXT, refusal, rows, sql, stock } from './stock-helpers.ts';
import { addUnit } from './stock-read-helpers.ts';

type Stock = ReturnType<typeof stock>;
const take = (s: Stock, itemId: number, quantity = 1, more: { job?: string; notes?: string; by?: string; client?: number } = {}) =>
    s.book((c) => checkOut(c, { itemId, checkedOutBy: more.by ?? 'Sam', quantity, notes: more.notes ?? null, clientId: more.client ?? null, jobNumber: more.job ?? null }));
const lose = async (s: Stock, itemId: number, quantity = 1, job?: string): Promise<number> => {
    const { record } = await take(s, itemId, quantity, job === undefined ? {} : { job });
    await s.book((c) => markLost(c, record.id, null));
    return record.id;
};

test('checkOut: the record, the counter, the log and the messages', async (t) => {
    const s = stock(t);
    const drill = s.reusable('Drill', 5, 'DR-1');
    const { record } = await take(s, drill, 2, { job: ' J-7 ', notes: 'with case' });
    assert.deepEqual(s.records(), [{
        Id: record.id, InventoryItemId: drill, CheckedOutBy: 'Sam', Quantity: 2, CheckedOutAt: NOW_TEXT, CheckedInAt: null, IsLost: 0,
        Notes: 'with case', ClientId: null, JobNumber: 'J-7', WrittenOffAt: null, WrittenOffBy: null, KitCheckoutId: null, UnitId: null,
        InstalledInUnitId: null, InstalledInClientMachineId: null, ComesBack: null, InstalledForClientId: null, ServiceId: null,
    }]);
    assert.deepEqual(s.counters(drill), { quantity: 5, checkedOut: 2, lost: 0 });
    assert.equal(s.item(drill)['UpdatedAt'], NOW_TEXT);
    const { Id, ...log } = s.logs()[0]!;
    assert.deepEqual([typeof Id, log], ['number', {
        UserId: 1, Username: 'alex', Action: 'CheckOut', EntityType: 'InventoryItem', EntityId: drill, Details: "'Sam' checked out 2x 'Drill' (job J-7)",
        Timestamp: NOW_TEXT,
    }]);
    // The bytes too: the order of the members, and .NET's default encoder
    assert.deepEqual(rows(s.file, 'SELECT Kind, Name, Payload FROM Notifications ORDER BY Id'), [
        { Kind: 'notice', Name: 'checkout', Payload: '{"item":"Drill","by":"Sam","client":null,"quantity":2}' },
        { Kind: 'event', Name: 'item.checkout', Payload: `{"item":{"id":${drill},"name":"Drill","sku":"DR-1","quantity":5},"actor":"alex","checkedOutBy":"Sam","quantity":2}` },
    ]);
});

test('checkOut: the refusals in their order, and nothing is written', async (t) => {
    const s = stock(t);
    const drill = s.reusable('Drill', 5), screws = s.consumable('Screws', 5);
    await take(s, drill, 3);
    const before = s.everything();
    for (const quantity of [0, -3]) assert.equal(await refusal(take(s, 999, quantity)), 'Quantity must be at least 1.');
    assert.equal(await refusal(take(s, 999)), 'Item not found.');
    assert.equal(await refusal(take(s, screws, 9)), 'Only reusable items can be checked out.');
    assert.equal(await refusal(take(s, drill, 3)), 'Only 2 available. Cannot check out 3.');
    await assert.rejects(take(s, drill, 3), Refused);
    assert.equal(s.everything(), before);
    await take(s, drill, 2);
    assert.equal(await refusal(take(s, drill)), 'Only 0 available. Cannot check out 1.');
});

test('checkOut: a customer number typed as the name stands for its client; a chosen client keeps the name', async (t) => {
    const s = stock(t);
    const drill = s.reusable('Drill', 5);
    s.client(4, 'K-10', 'Ada', 'Lovelace');
    const typed = await take(s, drill, 1, { by: ' k-10 ' });
    assert.deepEqual([typed.record.clientId, typed.record.checkedOutBy], [4, 'Ada Lovelace']);
    const chosen = await take(s, drill, 1, { by: 'Ada', client: 4 });
    assert.deepEqual([chosen.record.clientId, chosen.record.checkedOutBy], [4, 'Ada']);
});

test('a job number: blank is none, trimmed, cut to the maximum', () => {
    for (const none of [null, '', '   ']) assert.equal(jobNumber(none), null);
    assert.equal(jobNumber('  J-1042 '), 'J-1042');
    assert.equal(jobNumber('7'.repeat(200))!.length, JOB_NUMBER_LENGTH);
});

test('checkIn: closes the record; the note of the record stays without a new one', async (t) => {
    const s = stock(t);
    const drill = s.reusable('Drill', 5);
    const first = await take(s, drill, 2, { notes: 'old note' }), second = await take(s, drill, 1, { notes: 'old note' });
    const back = await s.book((c) => checkIn(c, first.record.id, null));
    await s.book((c) => checkIn(c, second.record.id, 'scratched'));
    assert.deepEqual([back.record.notes, back.record.checkedInAt], ['old note', NOW_TEXT]);
    assert.deepEqual(s.records().map((r) => [r['CheckedInAt'], r['Notes'], r['IsLost']]), [[NOW_TEXT, 'old note', 0], [NOW_TEXT, 'scratched', 0]]);
    assert.deepEqual(s.counters(drill), { quantity: 5, checkedOut: 0, lost: 0 });
    assert.equal(s.logs()[2]!['Details'], "'Sam' checked in 2x 'Drill'");
    assert.deepEqual(s.messages().slice(4, 6), [['notice', 'checkin', { item: 'Drill', by: 'Sam', quantity: 2 }],
        ['event', 'item.checkin', { item: { id: drill, name: 'Drill', sku: null, quantity: 5 }, actor: 'alex', checkedOutBy: 'Sam', quantity: 2 }]]);
    assert.equal(await refusal(s.book((c) => checkIn(c, first.record.id, null))), 'This item is already checked in.');
    assert.equal(await refusal(s.book((c) => markLost(c, first.record.id, null))), 'Cannot mark a returned item as lost.');
    assert.equal(await refusal(s.book((c) => markFound(c, first.record.id, null))), 'This item is not marked lost.');
    assert.equal(await refusal(s.book((c) => writeOff(c, first.record.id, null))), 'This item is not marked lost.');
    for (const book of [checkIn, markLost, markFound, writeOff])
        assert.equal(await refusal(s.book((c) => book(c, 999, null))), 'Checkout record not found.');
});

test('markLost and markFound: from one counter to the other and back; a lost item is reported as lost, not as returned', async (t) => {
    const s = stock(t);
    const drill = s.reusable('Drill', 5);
    const id = await lose(s, drill, 2);
    assert.deepEqual(s.counters(drill), { quantity: 5, checkedOut: 0, lost: 2 });
    assert.deepEqual([s.records()[0]!['IsLost'], s.records()[0]!['CheckedInAt']], [1, NOW_TEXT]);
    assert.equal(s.logs()[1]!['Details'], "2x 'Drill' marked as lost (checked out by 'Sam')");
    assert.deepEqual(s.messages().slice(2).map((m) => m.slice(0, 2)), [['notice', 'lost'], ['event', 'item.lost']]);
    assert.deepEqual(s.messages()[2]![2], { item: 'Drill', by: 'Sam', quantity: 2 });
    assert.deepEqual(s.differences(), []);
    assert.equal(await refusal(s.book((c) => checkIn(c, id, null))), 'This item was marked lost and cannot be checked in.');
    assert.equal(await refusal(s.book((c) => markLost(c, id, null))), 'This item is already marked lost.');

    await s.book((c) => markFound(c, id, 'behind the shelf'));
    assert.deepEqual(s.counters(drill), { quantity: 5, checkedOut: 2, lost: 0 });
    assert.deepEqual([s.records()[0]!['IsLost'], s.records()[0]!['CheckedInAt'], s.records()[0]!['Notes']], [0, null, 'behind the shelf']);
    assert.equal(s.logs()[2]!['Details'], "2x 'Drill' marked as found (was checked out by 'Sam')");
    assert.deepEqual(s.messages().slice(4).map((m) => m.slice(0, 2)), [['event', 'item.found']], 'no push for a find');
    await s.book((c) => checkIn(c, id, null));
    assert.deepEqual(s.counters(drill), { quantity: 5, checkedOut: 0, lost: 0 });
});

test('writeOff: lowers the quantity, says who and when, and closes the record for good', async (t) => {
    const s = stock(t);
    const drill = s.reusable('Drill', 5);
    const id = await lose(s, drill, 2, 'J-7');
    const { record } = await s.book((c) => writeOff(c, id, 'fell into the river'), { actor: { ...ALEX, id: 2, username: 'kim' } });
    assert.deepEqual([record.writtenOffBy, record.writtenOffAt, record.isLost, record.jobNumber], ['kim', NOW_TEXT, false, 'J-7']);
    assert.deepEqual(s.counters(drill), { quantity: 3, checkedOut: 0, lost: 0 });
    assert.deepEqual(s.differences(), []);
    const row = s.records()[0]!;
    assert.deepEqual([row['IsLost'], row['CheckedInAt'], row['WrittenOffAt'], row['WrittenOffBy'], row['Notes']], [0, NOW_TEXT, NOW_TEXT, 'kim', 'fell into the river']);
    assert.equal(s.logs()[2]!['Details'], "2x 'Drill' written off (lost by 'Sam'), quantity is now 3");
    assert.deepEqual(s.messages().slice(4), [['event', 'item.writtenoff',
        { item: { id: drill, name: 'Drill', sku: null, quantity: 3 }, actor: 'kim', checkedOutBy: 'Sam', quantity: 2 }]]);
    const before = s.everything();
    for (const book of [checkIn, markLost, markFound, writeOff])
        assert.equal(await refusal(s.book((c) => book(c, id, null))), 'This was written off. If it turned up again, raise the quantity of the item.');
    assert.equal(s.everything(), before);
});

test('counters never go below 0, and an item that is gone or changed its type is refused', async (t) => {
    const s = stock(t);
    const drill = s.reusable('Drill', 5);
    const lost = await lose(s, drill, 3), { record } = await take(s, drill, 2);
    sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = 1, LostCount = 1, Quantity = 2 WHERE Id = ?', drill);
    await s.book((c) => checkIn(c, record.id, null));
    await s.book((c) => writeOff(c, lost, null));
    assert.deepEqual(s.counters(drill), { quantity: 0, checkedOut: 0, lost: 0 });
    sql(s.file, 'UPDATE CheckoutRecords SET WrittenOffAt = NULL, CheckedInAt = NULL');
    sql(s.file, 'UPDATE InventoryItems SET ItemType = 0 WHERE Id = ?', drill);
    assert.equal(await refusal(s.book((c) => checkIn(c, record.id, null))), 'Expected a reusable item for this checkout record.');
    sql(s.file, 'DELETE FROM InventoryItems WHERE Id = ?', drill);
    assert.equal(await refusal(s.book((c) => markLost(c, record.id, null))), 'Item not found.');
});

test('only the changed counter and UpdatedAt of the item are written', async (t) => {
    const s = stock(t);
    const drill = s.reusable('Drill', 5);
    sql(s.file, "UPDATE InventoryItems SET Location = 'Shelf', MinimumQuantity = 3, OutForMaintenanceCount = 1, Description = 'x' WHERE Id = ?", drill);
    const old = s.item(drill);
    const id = await lose(s, drill, 2);
    await s.book((c) => writeOff(c, id, null));
    assert.deepEqual(s.item(drill), { ...old, Quantity: 3, UpdatedAt: NOW_TEXT });
});

test('splitOff: a copy with the split quantity; the sum stays', async (t) => {
    const s = stock(t);
    const drill = s.reusable('Drill', 5);
    const { record } = await take(s, drill, 3, { job: 'J-1', notes: 'n' });
    sql(s.file, `INSERT INTO KitCheckouts (Id, KitItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, NeedsReconciliation)
        VALUES (8, 99, 'Sam', 1, '2026-01-01 00:00:00', 0, 0)`);
    await s.access.write(SERVER, (db) => execute(db, 'UPDATE CheckoutRecords SET KitCheckoutId = 8, ClientId = 4, InstalledInUnitId = 6, ComesBack = 1, InstalledForClientId = 4'));
    const whole = { ...record, kitCheckoutId: 8, clientId: 4, installedIn: { kind: 'own' as const, id: 6 }, comesBack: true, installedFor: 4 };
    const part = await s.book((c) => splitOff(c, whole, 1));
    const [first, second] = s.records();
    assert.deepEqual([first!['Quantity'], second], [2, { ...first, Id: part.id, Quantity: 1 }]);
    assert.deepEqual([second!['InstalledInUnitId'], second!['InstalledInClientMachineId'], second!['ComesBack']], [6, null, 1]);
    assert.deepEqual(s.differences(), []);
    await s.access.write(SERVER, (db) => execute(db, `UPDATE CheckoutRecords SET InstalledInUnitId = NULL, InstalledInClientMachineId = 5, ComesBack = 0 WHERE Id = ${record.id}`));
    await s.book((c) => splitOff(c, { ...whole, quantity: 2, installedIn: { kind: 'client', id: 5 }, comesBack: false }, 1));
    assert.deepEqual(s.records().map((r) => [r['Quantity'], r['InstalledInUnitId'], r['InstalledInClientMachineId'], r['ComesBack']]), [[1, null, 5, 0], [1, 6, null, 1], [1, null, 5, 0]]);
    for (const wrong of [0, -1, 3, 4, 1.5]) await assert.rejects(s.book((c) => splitOff(c, whole, wrong)), RangeError);
});

test('a throw after the last write leaves no row and no message', async (t) => {
    const s = stock(t);
    const drill = s.reusable('Drill', 5);
    const { record } = await take(s, drill);
    const before = s.everything();
    const fail = (book: (c: StockChange) => unknown) => refusal(s.book((c) => {
        book(c);
        throw new Error('broken');
    }));
    const wants = { itemId: drill, checkedOutBy: 'Sam', quantity: 1, notes: null };
    for (const book of [(c: StockChange) => checkOut(c, wants), (c: StockChange) => checkIn(c, record.id, null), (c: StockChange) => markLost(c, record.id, null)])
        assert.equal(await fail(book), 'broken');
    // A message that cannot be written fails the change
    alter(s.file, 'ALTER TABLE "Notifications" RENAME TO "Gone"');
    await assert.rejects(take(s, drill), /no such table|does not exist/);
    alter(s.file, 'ALTER TABLE "Gone" RENAME TO "Notifications"');
    assert.equal(s.everything(), before);
    await take(s, drill);
    assert.deepEqual(s.counters(drill), { quantity: 5, checkedOut: 2, lost: 0 });
});

test('a busy lock runs the body again and books once', async (t) => {
    const s = stock(t);
    const drill = s.reusable('Drill', 5);
    let runs = 0;
    // The first try reads and writes, then finds the file busy (as a busy COMMIT would); its messages are not kept
    await s.book((c) => {
        const booked = checkOut(c, { itemId: drill, checkedOutBy: 'Sam', quantity: 1, notes: null });
        if (++runs === 1) throw Object.assign(new Error('database is locked'), { errcode: 5 });
        return booked;
    });
    assert.deepEqual([runs, s.records().length, s.logs().length, s.messages().length], [2, 1, 1, 2]);
    assert.deepEqual(s.counters(drill), { quantity: 5, checkedOut: 1, lost: 0 });

    // A lock of another program: the booking waits, and runs when the lock is free
    const other = open(s.file);
    other.prepare('BEGIN IMMEDIATE').run();
    const waiting = s.book((c) => checkOut(c, { itemId: drill, checkedOutBy: 'Sam', quantity: 1, notes: null }), { access: patient(s.access) });
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(s.records().length, 1);
    other.prepare('COMMIT').run();
    other.close();
    await waiting;
    assert.equal(s.counters(drill).checkedOut, 2);
});

test('still busy at the deadline: a busy error, nothing booked', async (t) => {
    const s = stock(t);
    const drill = s.reusable('Drill', 5);
    const other = open(s.file);
    other.prepare('BEGIN IMMEDIATE').run();
    const short = { ...s.access, write: <T>(...[who, body]: Parameters<typeof s.access.write<T>>) => s.access.write(who, body, { deadlineMs: 40 }) };
    await assert.rejects(s.book((c) => checkOut(c, { itemId: drill, checkedOutBy: 'Sam', quantity: 1, notes: null }), { access: short }), isBusy);
    other.prepare('ROLLBACK').run();
    other.close();
    assert.equal(s.records().length, 0);
});

test('a batch: one push with a line for each item, after all events; the losses keep their own', async (t) => {
    const s = stock(t);
    const drill = s.reusable('Drill', 5), saw = s.reusable('Saw', 5);
    const { record } = await take(s, saw), lostSaw = await take(s, saw);
    sql(s.file, 'DELETE FROM Notifications');
    await s.book((c) => {
        checkOut(c, { itemId: drill, checkedOutBy: 'Kim', quantity: 2, notes: null });
        checkIn(c, record.id, null);
        markLost(c, lostSaw.record.id, null);
    }, { batch: true });
    assert.deepEqual(s.messages().map((m) => m[1]), ['item.checkout', 'item.checkin', 'lost', 'item.lost', 'batch']);
    assert.deepEqual(s.messages().at(-1)![2], { pushes: [{ out: true, item: 'Drill', who: 'Kim', quantity: 2 }, { out: false, item: 'Saw', who: 'Sam', quantity: 1 }] });
    sql(s.file, 'DELETE FROM Notifications');
    await s.book(() => null, { batch: true });
    assert.deepEqual(s.messages(), []);
});

test('several at the same time: a return and a write-off count once, no more goes out than there is', async (t) => {
    const s = stock(t);
    const drill = s.reusable('Drill', 30);
    const count = async (bookings: Promise<unknown>[]): Promise<number> =>
        (await Promise.allSettled(bookings)).filter((r) => r.status === 'fulfilled').length;
    assert.equal(await count(Array.from({ length: 50 }, () => take(s, drill))), 30);
    assert.deepEqual([s.counters(drill).checkedOut, s.differences()], [30, []]);
    const ids = s.records().map((r) => Number(r['Id']));
    assert.equal(await count([...ids, ...ids].map((id) => s.book((c) => checkIn(c, id, null)))), 30);
    assert.deepEqual([s.counters(drill).checkedOut, s.differences()], [0, []]);
    const lost = await lose(s, drill);
    assert.equal(await count(Array.from({ length: 6 }, () => s.book((c) => writeOff(c, lost, null)))), 1);
    assert.deepEqual([s.counters(drill), s.differences()], [{ quantity: 29, checkedOut: 0, lost: 0 }, []]);
});

test('bookStock hands the change its own time and language', async (t) => {
    const s = stock(t);
    const seen = await bookStock(s.access, ALEX, english, () => Date.UTC(2026, 0, 2, 3, 4, 5, 60), (c) => [c.at, c.now.getTime(), c.t('Only {0}', 5)], { request: null });
    assert.deepEqual(seen, ['2026-01-02 03:04:05.06', Date.UTC(2026, 0, 2, 3, 4, 5, 60), 'Only 5']);
});

test('writeOff: without a serial number only while enough pieces are left for those that have one', async (t) => {
    const s = stock(t);
    const drill = s.reusable('Drill', 4);
    const two = await lose(s, drill, 2), one = await lose(s, drill);
    const unit = addUnit(s.file, drill, 'A');
    addUnit(s.file, drill, 'B');
    const removed = addUnit(s.file, drill, 'C', { RetiredAt: NOW_TEXT });
    const why = 'This cannot be written off without a serial number: more pieces would have one than are left. Say first which piece was lost.';
    await s.book((c) => writeOff(c, two, null, 0));
    assert.equal(s.counters(drill).quantity, 2);
    const before = s.everything();
    assert.equal(await refusal(s.book((c) => writeOff(c, one, null))), why);
    assert.equal(s.everything(), before);
    // A removed number says nothing about which piece was lost
    sql(s.file, 'UPDATE CheckoutRecords SET UnitId = ? WHERE Id = ?', removed, one);
    assert.equal(await refusal(s.book((c) => writeOff(c, one, null))), why);
    assert.equal(s.counters(drill).quantity, 2);
    // Its piece is known: that one goes, so the others keep their numbers
    sql(s.file, 'UPDATE CheckoutRecords SET UnitId = ? WHERE Id = ?', unit, one);
    await s.book((c) => writeOff(c, one, null));
    assert.deepEqual([s.counters(drill), s.differences()], [{ quantity: 1, checkedOut: 0, lost: 0 }, []]);
    // Without any piece nothing is refused, also when the quantity is wrong
    const saw = s.reusable('Saw', 2), lost = await lose(s, saw, 2);
    sql(s.file, 'UPDATE InventoryItems SET Quantity = 1 WHERE Id = ?', saw);
    await s.book((c) => writeOff(c, lost, null));
    assert.equal(s.counters(saw).quantity, 0);
});
