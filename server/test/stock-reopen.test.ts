// A return is taken back (src/stock/reopen.ts, #199): the counters, the record and its note are those from before it, the log keeps
// both, a receiver gets the checkout again, and a released piece is in check again without any message. Every rule that refuses:
// another return, too late, sent twice, taken again, lost, written off, a kit, a return into a check place or a machine, a part taken
// out of one, a piece with a serial number that is out again, one the return did not name itself, pieces that all have a number by
// now, an item that is gone or no longer reusable, and a check place that is none any more.
import assert from 'node:assert/strict';
import { apiDate } from '../src/lib/answers.ts';
import { checkInKit, checkOutKit } from '../src/modules/kits/kit-book.ts';
import { sendOut } from '../src/modules/maintenance/maintenance.ts';
import type { StockChange } from '../src/stock/change.ts';
import { deleteClientMachine } from '../src/stock/client-machines.ts';
import { deleteClient } from '../src/stock/clients.ts';
import { createLocation, deleteLocation, renameLocation, setCheckPlace } from '../src/stock/locations.ts';
import { checkIn, checkOut } from '../src/stock/records.ts';
import { reopen, UNDO_MS } from '../src/stock/reopen.ts';
import { groupsOf, installs, L } from './machine-helpers.ts';
import { list, row as scanned } from './scan-helpers.ts';
import { NOW } from './signin-helpers.ts';
import { ALEX, NOW_TEXT, rows, sql } from './stock-helpers.ts';
import { AT } from './stock-read-helpers.ts';
import { books, type Pieces } from './unit-helpers.ts';

const NO = 'This check-in can no longer be undone.';
const SAID = apiDate(NOW_TEXT);
const undo = (s: Pieces, recordId: number, { now, ...more }: { notes?: string | null; checkedInAt?: string | null; unlink?: boolean; now?: number } = {}) =>
    s.book((c) => reopen(c, { recordId, checkedInAt: SAID, notes: null, ...more }), now === undefined ? {} : { now });
const refuses = (s: Pieces, recordId: number, more = {}): Promise<void> => s.refuses(() => undo(s, recordId, more), NO);
const row = (s: Pieces, id: number) => rows(s.file, 'SELECT * FROM CheckoutRecords WHERE Id = ?', id)[0]!;

books('a return is taken back: the record, its note and the counters are as before, the log keeps both, a receiver hears of it', async (s) => {
    const drill = s.reusable('Drill', 5, 'DR-1');
    const { record } = await s.book((c) => checkOut(c, { itemId: drill, checkedOutBy: 'Sam', quantity: 2, notes: 'with case', jobNumber: 'J-7' }));
    const before = row(s, record.id), counters = s.counters(drill);
    const back = await s.book((c) => checkIn(c, record.id, 'case torn'));
    assert.deepEqual([s.counters(drill).checkedOut, row(s, record.id)['Notes']], [0, 'case torn']);
    s.fresh();
    // The time as the answer of a real return has it
    const { record: open } = await undo(s, record.id, { checkedInAt: apiDate(back.record.checkedInAt), notes: 'with case' });
    assert.deepEqual([open.checkedInAt, row(s, record.id), s.counters(drill)], [null, before, counters]);
    assert.deepEqual(s.logs().map((l) => [l['Username'], l['Action'], l['Details']]), [[ALEX.username, 'CheckInUndone', "'Sam' has 2x 'Drill' again"]]);
    assert.deepEqual(s.messages(), [['event', 'item.checkout',
        { item: { id: drill, name: 'Drill', sku: 'DR-1', quantity: 5 }, actor: 'alex', checkedOutBy: 'Sam', quantity: 2, undone: true }]]);
    // Sent twice, the second one finds it open. It can come back and be undone again
    await refuses(s, record.id);
    await s.back(record.id);
    await undo(s, record.id);
    assert.equal(s.counters(drill).checkedOut, 2);
});

books('a release is taken back: in check again at its place, and nobody is told, as nobody was told of the release', async (s) => {
    const drill = s.reusable('Drill', 3), a = s.add(drill, 'A');
    await s.check(drill, 2);
    const held = Number(s.records(drill)[0]![0]), marks = () => rows(s.file, 'SELECT * FROM CheckRecords');
    const before = [row(s, held), s.counters(drill), marks()];
    await s.back(held);
    s.fresh();
    await undo(s, held);
    assert.deepEqual([row(s, held), s.counters(drill), marks()], before);
    assert.deepEqual([s.details(), s.messages()], [["2x 'Drill' in check again at 'Returns'"], []]);
    assert.equal(s.unit(a)['RetiredAt'], null);
    // Of a piece with a serial number the line names it
    const saw = s.reusable('Saw', 2), b = s.add(saw, 'B');
    await s.move(list([scanned(saw, 1, { unitId: b })], { locationId: s.returns }));
    const piece = Number(s.records(saw)[0]![0]);
    await s.back(piece);
    s.fresh();
    await undo(s, piece);
    assert.deepEqual([s.details(), s.messages()], [["1x 'Saw (S/N B)' in check again at 'Returns'"], []]);
});

books('a release is taken back after its check place was changed: under its new name, and not at a place that is none any more', async (s) => {
    const drill = s.reusable('Drill', 3);
    await s.check(drill, 2);
    const held = Number(s.records(drill)[0]![0]), at = Number(rows(s.file, 'SELECT LocationId FROM CheckRecords')[0]!['LocationId']);
    await s.back(held);
    await s.book((c) => renameLocation(c, at, 'Bench', null));
    s.fresh();
    const { record } = await undo(s, held);
    assert.deepEqual([record.checkedOutBy, row(s, held)['CheckedOutBy'], s.details()], ['In check: Bench', 'In check: Bench', ["2x 'Drill' in check again at 'Bench'"]]);
    // Put together with another check place: there
    await s.back(held);
    await s.book((c) => createLocation(c, 'Desk'));
    const desk = Number(rows(s.file, "SELECT Id FROM Locations WHERE Name = 'Desk'")[0]!['Id']);
    await s.book((c) => setCheckPlace(c, desk, true, null));
    await s.book((c) => renameLocation(c, at, 'Desk', desk));
    await undo(s, held);
    assert.deepEqual([row(s, held)['CheckedOutBy'], rows(s.file, 'SELECT LocationId FROM CheckRecords')[0]!['LocationId']], ['In check: Desk', desk]);
    // An ordinary location again, and then deleted: while the pieces were in check there, both are refused
    await s.back(held);
    await s.book((c) => setCheckPlace(c, desk, false, null));
    await refuses(s, held);
    await s.book((c) => deleteLocation(c, desk, 0));
    await refuses(s, held);
});

books('only this return, and only for ten minutes', async (s) => {
    const drill = s.reusable('Drill', 5), id = await s.out(drill);
    await refuses(s, id);    // still out
    await s.back(id);
    for (const checkedInAt of [null, '', NOW_TEXT, '2026-12-15T12:00:00.001Z']) await refuses(s, id, { checkedInAt });
    await s.refuses(() => undo(s, 999), 'Checkout record not found.');
    await refuses(s, id, { now: NOW + UNDO_MS + 1 });
    await undo(s, id, { now: NOW + UNDO_MS });
});

books('lost, written off, and the pieces of a kit stay as they are', async (s) => {
    const drill = s.reusable('Drill', 5), kit = s.kit('Case', [[drill, 1]]);
    const id = await s.out(drill);
    await s.lose(id);
    await refuses(s, id);
    await s.writeOff(id);
    await refuses(s, id);
    await s.book((c) => checkOutKit(c, { kitId: kit, quantity: 1, checkedOutBy: 'Bea', clientId: null, notes: null, allowPartialFallback: false, jobNumber: null }));
    const part = Number(s.records(drill).at(-1)![0]);
    await s.book((c) => checkInKit(c, 1, null));
    await refuses(s, part);
});

books('a return into a check place: the pieces are on a record there, and would be out twice', async (s) => {
    const drill = s.reusable('Drill', 5), id = await s.out(drill, null, { quantity: 2 });
    await s.check(drill, 2, id);
    assert.deepEqual(s.records(drill).map((r) => r[3]), ['back', 'out']);
    await refuses(s, id);
    // One of several: the closed part as well
    const saw = s.reusable('Saw', 5), three = await s.out(saw, null, { quantity: 3 });
    await s.check(saw, 1, three);
    const part = Number(s.records(saw).find((r) => r[3] === 'back')![0]);
    await refuses(s, part);
});

installs('a part taken out of a machine is not put back in: it is installed again', async (s) => {
    const { laptop, ram } = s, disk = s.machine('Disk', 'D1');
    s.client(4, 'K-4', 'Ada', 'Miller');
    for (const ref of [laptop.ref, s.clientMachine(4, 'PC', 'P1')]) {
        await s.into(ref, [scanned(ram, 2), s.piece(disk)]);
        for (const item of [ram, disk.item]) {
            const part = Number(s.records(item).at(-1)![0]);
            await s.back(part);
            await refuses(s, part);
        }
    }
    await s.into(laptop.ref, [s.piece(disk)]);
});

installs('nor when the client\'s machine was deleted since, alone or with its client: nobody would have the part', async (s) => {
    const { ram } = s, disk = s.machine('Disk', 'D1');
    s.client(4, 'K-4', 'Ada', 'Miller');
    s.client(5, null, 'Bea', null);
    for (const [i, client, remove] of [[1, 4, (c: StockChange, id: number) => deleteClientMachine(c, id)], [3, 5, (c: StockChange) => deleteClient(c, 5)]] as const) {
        const ref = s.clientMachine(client, 'PC', 'P1'), now = NOW + i * 60_000;
        await s.into(ref, [scanned(ram, 2), s.piece(disk)]);
        const parts = [ram, disk.item].map((item) => Number(s.records(item).at(-1)![0]));
        // Taken out later than they were installed, so only the time at which the record began says that it was one of a part
        for (const id of parts) await s.book((c) => checkIn(c, id, null), { now });
        await s.book((c) => remove(c, ref.id), { now });
        for (const id of parts) {
            assert.equal(row(s, id)['InstalledInClientMachineId'], null);
            await refuses(s, id, { checkedInAt: apiDate(String(row(s, id)['CheckedInAt'])), now: now + 20_000 });
        }
    }
});

for (const whose of ['own', 'client']) installs(`a return whose pieces went into a machine (${whose}): they would count twice, also after they came out again`, async (s) => {
    s.client(4, 'K-4', 'Ada', 'Miller');
    const ref = whose === 'own' ? s.laptop.ref : s.clientMachine(4, 'PC', 'P1'), into = whose === 'own' ? { intoUnitId: ref.id } : { intoClientMachineId: ref.id };
    const { ram } = s, disk = s.machine('Disk', 'D1'), cable = s.drill('Cable', 3);
    const anna = await s.out(ram, null, { by: 'Anna', quantity: 2 }), sam = await s.out(disk.item, disk.unit);
    await s.check(cable);
    const checked = Number(s.records(cable)[0]![0]), now = NOW + 60_000;
    // Six are on the shelf, so there would be enough of them
    await s.move(list([scanned(ram, 2, { recordId: anna }), s.piece(disk), scanned(cable, 1, { recordId: checked })], into), { now });
    const checkedInAt = apiDate(String(row(s, anna)['CheckedInAt']));
    assert.deepEqual([anna, sam, checked].map((id) => apiDate(String(row(s, id)['CheckedInAt']))), Array(3).fill(checkedInAt));
    const all = async (): Promise<void> => {
        for (const id of [anna, sam, checked]) await refuses(s, id, { checkedInAt, now: now + 60_000 });
    };
    await all();
    assert.deepEqual(groupsOf(s, ram).map((g) => [g.quantity, g.machine]), [[2, ref]]);
    assert.deepEqual([ram, disk.item, cable].map((item) => s.counters(item).checkedOut), [2, 1, 1]);
    // What stays with a client only comes out when it is chosen
    const part = (item: number): { recordId: number } => ({ recordId: Number(s.records(item).at(-1)![0]) });
    await s.move(list([scanned(ram, 2, part(ram)), s.piece(disk), scanned(cable, 1, part(cable))]), { now: now + 30_000 });
    await all();
    // An ordinary return can still be undone, while others are in a machine
    await s.move(list([scanned(ram)], into), { now: now + 45_000 });
    const kim = await s.out(ram, null, { by: 'Kim' });
    await s.back(kim);
    await undo(s, kim);
    assert.deepEqual([s.records(ram).at(-1)![3], groupsOf(s, ram).map((g) => g.records[0]!.checkedOutBy).sort()], ['out', ['Kim', whose === 'own' ? L : 'PC (S/N P1)']]);
});

installs('a return whose pieces went into a client\'s machine, when they came out again and the machine was deleted, alone or with its client', async (s) => {
    const { ram } = s;
    s.client(4, 'K-4', 'Ada', 'Miller');
    s.client(5, null, 'Bea', null);
    for (const [i, client, remove] of [[1, 4, (c: StockChange, id: number) => deleteClientMachine(c, id)], [2, 5, (c: StockChange) => deleteClient(c, 5)]] as const) {
        const ref = s.clientMachine(client, 'PC', 'P1'), anna = await s.out(ram, null, { by: 'Anna', quantity: 2 }), now = NOW + i * 60_000;
        await s.move(list([scanned(ram, 2, { recordId: anna })], { intoClientMachineId: ref.id }), { now });
        const checkedInAt = apiDate(String(row(s, anna)['CheckedInAt'])), refused = () => refuses(s, anna, { checkedInAt, now: now + 20_000 });
        await s.move(list([scanned(ram, 2, { recordId: Number(s.records(ram).at(-1)![0]) })]), { now: now + 10_000 });
        await refused();
        await s.book((c) => remove(c, ref.id), { now: now + 10_000 });
        assert.equal(rows(s.file, 'SELECT count(*) AS n FROM CheckoutRecords WHERE InstalledInClientMachineId IS NOT NULL')[0]!['n'], 0);
        await refused();
    }
    // Kim's return at another time is an ordinary one
    const kim = await s.out(ram, null, { by: 'Kim' });
    await s.back(kim);
    await undo(s, kim);
});

books('the pieces have to be there still', async (s) => {
    const drill = s.reusable('Drill', 3), id = await s.out(drill, null, { quantity: 2 });
    await s.back(id);
    const other = await s.out(drill, null, { quantity: 2, by: 'Kim' });
    await refuses(s, id);
    await s.back(other);
    await s.book((c) => sendOut(c, { itemId: drill, quantity: 2, vendorId: null, notes: null }));
    await refuses(s, id);
    sql(s.file, 'DELETE FROM MaintenanceVisits');
    sql(s.file, 'UPDATE InventoryItems SET OutForMaintenanceCount = 0 WHERE Id = ?', drill);
    // By now all but one have a serial number: two without one are not there
    s.add(drill, 'A');
    const b = s.add(drill, 'B');
    await refuses(s, id);
    sql(s.file, 'UPDATE ItemUnits SET RetiredAt = ? WHERE Id = ?', AT, b);
    await undo(s, id);
});

books('a piece with a serial number: itself, not another one of its item', async (s) => {
    const drill = s.reusable('Drill', 3), a = s.add(drill, 'A'), id = await s.out(drill, a);
    await s.back(id);
    const again = await s.out(drill, a, { by: 'Kim' });
    await refuses(s, id);
    await s.back(again);
    s.fresh();
    await undo(s, id);
    assert.deepEqual([s.records(drill).map((r) => r[3]), s.details()], [['out', 'back'], ["'Sam' has 1x 'Drill (S/N A)' again"]]);
    assert.equal((s.messages()[0]![2] as { serialNumber?: string }).serialNumber, 'A');
    // Its number was removed since: it counts as one without a number
    await s.back(id);
    sql(s.file, 'UPDATE ItemUnits SET RetiredAt = ? WHERE Id = ?', AT, a);
    await undo(s, id);
    assert.equal(s.counters(drill).checkedOut, 1);
});

books('a return that said which piece it was, from the wrong person: the piece is nobody\'s again, and the right one brings it back', async (s) => {
    const drill = s.reusable('Drill', 4), anna = await s.out(drill, null, { by: 'Anna' }), ben = await s.out(drill, null, { by: 'Ben', quantity: 2 }), a = s.add(drill, 'A');
    const before = s.counts(drill);
    const { record: wrong } = await s.back(ben, a);
    assert.notEqual(wrong.id, ben, 'one of two has a record of its own');
    s.fresh();
    // The log line that says so is what makes it a return that named the piece
    await refuses(s, wrong.id, { unlink: true });
    const line = (details: string) => sql(s.file, `INSERT INTO ActivityLogs (Username, Action, EntityType, EntityId, Details, Timestamp) VALUES ('alex', 'UnitLinked', 'InventoryItem', ?, ?, ?)`, drill, details, wrong.checkedInAt);
    line("'Drill (S/N B)' is the piece held by 'Ben'");
    await refuses(s, wrong.id, { unlink: true });
    line("'Drill (S/N A)' is the piece held by 'Ben'");
    const { record } = await undo(s, wrong.id, { unlink: true });
    assert.deepEqual([record.unit, s.records(drill), s.counts(drill), s.counters(drill).checkedOut],
        [null, [[anna, 1, null, 'out'], [ben, 1, null, 'out'], [wrong.id, 1, null, 'out']], before, 3]);
    assert.equal(s.details().at(-1), "'Ben' has 1x 'Drill' again, without S/N A");
    assert.equal('serialNumber' in (s.messages()[0]![2] as object), false);
    // Nothing says any more that it came back, so it can be the one from Anna
    await s.back(anna, a);
    assert.deepEqual(s.records(drill)[0], [anna, 1, a, 'back']);
    // Without unlink, or from before the return, the number stays
    await undo(s, anna);
    assert.deepEqual(s.records(drill)[0], [anna, 1, a, 'out']);
});

books('a release that said which piece it was: in check again without it; not while the piece is out with somebody by now', async (s) => {
    const drill = s.reusable('Drill', 4);
    await s.check(drill, 1);
    const held = Number(s.records(drill)[0]![0]), a = s.add(drill, 'A');
    await s.back(held, a);
    const kim = await s.out(drill, a, { by: 'Kim' });
    await refuses(s, held, { unlink: true });
    await s.back(kim);
    s.sound();
    await undo(s, held, { unlink: true });
    assert.deepEqual([s.records(drill).map((r) => r.slice(1)), s.details().at(-1)], [[[1, null, 'out'], [1, a, 'back']], "1x 'Drill' in check again at 'Returns', without S/N A"]);
});

books('two pieces came back in one booking, and only one of them got its number by it: the other one keeps its own', async (s) => {
    const drill = s.reusable('Drill', 4), a = s.add(drill, 'A'), b = s.add(drill, 'B'), known = await s.out(drill, a), plain = await s.out(drill);
    await s.book((c) => { checkIn(c, known, null, { unitId: a }); checkIn(c, plain, null, { unitId: b }); });
    await refuses(s, known, { unlink: true });
    await undo(s, plain, { unlink: true });
    assert.deepEqual(s.records(drill).map((r) => r.slice(2)), [[a, 'back'], [null, 'out']]);
});

books('the record named a piece whose number was removed: it names that one again, unless the number was entered again', async (s) => {
    for (const isBack of [false, true]) {
        const item = s.reusable(isBack ? 'Saw' : 'Drill', 4), old = s.add(item, isBack ? 'R2' : 'R1'), id = await s.out(item, old), a = s.add(item, isBack ? 'A2' : 'A1');
        sql(s.file, 'UPDATE ItemUnits SET RetiredAt = ? WHERE Id = ?', AT, old);
        await s.back(id, a);
        assert.deepEqual(s.records(item), [[id, 1, a, 'back']]);
        if (isBack) sql(s.file, 'UPDATE ItemUnits SET RetiredAt = NULL WHERE Id = ?', old);
        await undo(s, id, { unlink: true });
        assert.deepEqual(s.records(item), [[id, 1, isBack ? null : old, 'out']]);
    }
});

books('a number the record had before its return is not taken from it', async (s) => {
    const drill = s.reusable('Drill', 4), a = s.add(drill, 'A'), id = await s.out(drill, a), plain = await s.out(drill);
    await s.back(id);
    await refuses(s, id, { unlink: true });
    await s.back(plain);
    await refuses(s, plain, { unlink: true });
});

books('an item that became a consumable, or is gone', async (s) => {
    const drill = s.reusable('Drill', 3), id = await s.out(drill);
    await s.back(id);
    sql(s.file, 'UPDATE InventoryItems SET ItemType = 0 WHERE Id = ?', drill);
    await refuses(s, id);
    sql(s.file, 'UPDATE InventoryItems SET ItemType = 1 WHERE Id = ?', drill);
    sql(s.file, 'UPDATE CheckoutRecords SET InventoryItemId = 999 WHERE Id = ?', id);
    await refuses(s, id);
    sql(s.file, 'UPDATE CheckoutRecords SET InventoryItemId = ? WHERE Id = ?', drill, id);
});
