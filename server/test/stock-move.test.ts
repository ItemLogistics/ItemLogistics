// A list of scanned items booked in one step (src/stock/move.ts, #65 step 10c): what ScanMoveTests checked in the .NET app: to a
// person, back and onto a shelf, a part of the pieces, kits, all rows or none, one push message for the list.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ListDiscarded, MAX_QUANTITY, RowRefused, type ScanRow } from '../src/stock/move.ts';
import { checkOut } from '../src/stock/records.ts';
import { Refused } from '../src/stock/change.ts';
import { list, row, scans } from './scan-helpers.ts';
import { sql } from './stock-helpers.ts';
import { addUnit } from './stock-read-helpers.ts';

type Scans = ReturnType<typeof scans>;
const take = (s: Scans, itemId: number, checkedOutBy: string, quantity: number, more: { clientId?: number; jobNumber?: string } = {}) =>
    s.book((c) => checkOut(c, { itemId, checkedOutBy, quantity, notes: 'fragile', ...more }));
/** The row and the text a list was refused with; the row is null for the whole list. */
async function refused(booking: Promise<unknown>): Promise<[number | null, string]> {
    const error = await booking.then(() => assert.fail('booked'), (e: unknown) => e);
    assert.ok(error instanceof Refused && !(error instanceof ListDiscarded), String(error));
    return [error instanceof RowRefused ? error.row : null, error.message];
}

test('five items go out, come back and move in one step', async (t) => {
    const s = scans(t);
    const items = [0, 1, 2, 3, 4].map((i) => s.drill(`Drill ${i}`)), shelfB = s.shelf('Shelf B');
    assert.deepEqual(await s.move(list(items.map((i) => row(i, 2)), { to: ' Anna ', jobNumber: 'J-7' })), { rows: 5, kitsBack: [] });
    for (const item of items) {
        const [record, ...more] = s.recordsOf(item);
        assert.deepEqual([record!['CheckedOutBy'], record!['Quantity'], record!['JobNumber'], more.length, s.out(item)], ['Anna', 2, 'J-7', 0, 2]);
    }
    await s.move(list(items.map((i) => row(i, 2))));
    for (const item of items) assert.ok(s.out(item) === 0 && s.recordsOf(item)[0]!['CheckedInAt'] !== null);
    await s.move(list(items.map((i) => row(i)), { locationId: shelfB }));
    assert.deepEqual(items.map(s.place), items.map(() => 'Shelf B'));
    assert.deepEqual(s.differences(), []);
});

test('one bad row saves nothing and names the row and why', async (t) => {
    const s = scans(t);
    const drills = [0, 1, 2, 3].map((i) => s.drill(`Drill ${i}`)), saw = s.drill('Saw', 2), screws = s.consumable('Screws', 20);
    const before = s.everything();
    assert.deepEqual(await refused(s.move(list([...drills.map((d) => row(d)), row(screws, 3), row(saw, 5)], { to: 'Anna' }))),
        [5, 'Only 2 available. Cannot check out 5.']);
    // Two rows of one item count together
    assert.deepEqual(await refused(s.move(list([row(saw, 2), row(saw, 1)], { to: 'Anna' }))), [1, 'Only 0 available. Cannot check out 1.']);
    assert.deepEqual(await refused(s.move(list([row(saw), row(999)], { to: 'Anna' }))), [1, 'Item not found.']);
    assert.equal(s.everything(), before);
    assert.deepEqual(s.saved(), []);
});

test('two of five come back: three stay out, on a copy with the same client, job and note', async (t) => {
    const s = scans(t);
    const drill = s.drill();
    s.client(7, 'K-7', 'Müller GmbH', null);
    await take(s, drill, 'Müller GmbH', 5, { clientId: 7, jobNumber: 'J-100' });
    await s.move(list([row(drill, 2)]));
    const [rest, back] = s.recordsOf(drill);
    assert.deepEqual([rest!['Quantity'], rest!['CheckedInAt'], back!['Quantity'], back!['CheckedInAt'] === null], [3, null, 2, false]);
    const same = ({ Id: _i, Quantity: _q, CheckedInAt: _c, ...others }: Record<string, unknown>) => others;
    assert.deepEqual(same(back!), same(rest!));
    assert.deepEqual([back!['ClientId'], back!['JobNumber'], back!['Notes']], [7, 'J-100', 'fragile']);
    assert.deepEqual([s.out(drill), s.differences()], [3, []]);
});

test('one piece back onto another shelf leaves the usual place; moveAll moves it; so does a return when nothing is in stock', async (t) => {
    const s = scans(t);
    const drill = s.drill(), shelfB = s.shelf('Shelf B');
    await take(s, drill, 'Anna', 3);
    await s.move(list([row(drill)], { locationId: shelfB }));
    assert.deepEqual([s.place(drill), s.out(drill), s.recordsOf(drill).map((r) => r['Quantity'])], ['Shelf A', 2, [2, 1]]);
    await s.move(list([row(drill, 1, { moveAll: true })], { locationId: shelfB }));
    assert.deepEqual([s.place(drill), s.out(drill)], ['Shelf B', 1]);

    const all = s.drill('Saw', 3), none = s.drill('Lamp', 3, null);
    await take(s, all, 'Anna', 3);
    await take(s, none, 'Anna', 1);
    await s.move(list([row(all, 3), row(none)], { locationId: shelfB }));
    assert.deepEqual([s.place(all), s.place(none), s.out(all), s.differences()], ['Shelf B', 'Shelf B', 0, []]);
});

test('parts of a kit: the kit is named when its last part is back, and it stays out itself', async (t) => {
    const s = scans(t);
    const drill = s.drill('Drill', 5), saw = s.drill('Saw', 5), lamp = s.drill('Lamp', 5);
    const { kit, checkout } = s.kitOut('Install kit', [drill, saw], 2);
    const second = s.kitOut('Light kit', [lamp]);
    assert.deepEqual((await s.move(list([row(drill)]))).kitsBack, []);
    assert.deepEqual((await s.move(list([row(drill)]))).kitsBack, []);
    assert.deepEqual((await s.move(list([row(lamp), row(saw, 2)]))).kitsBack, [{ kitId: second.kit, name: 'Light kit' }, { kitId: kit, name: 'Install kit' }]);
    assert.deepEqual(s.recordsOf(drill).map((r) => [r['Quantity'], r['KitCheckoutId'], r['JobNumber']]), [[1, checkout, 'J-5'], [1, checkout, 'J-5']]);
    assert.deepEqual([s.out(drill), s.out(saw), s.differences()], [0, 0, []]);

    // A lost part does not hold the kit back; a kit that is back or lost already is not named
    const { checkout: third } = s.kitOut('Kit', [drill, saw]);
    sql(s.file, 'UPDATE CheckoutRecords SET IsLost = 1, CheckedInAt = CheckedOutAt WHERE KitCheckoutId = ? AND InventoryItemId = ?', third, saw);
    assert.equal((await s.move(list([row(drill)]))).kitsBack.length, 1);
    const { checkout: fourth } = s.kitOut('Kit', [drill]);
    sql(s.file, 'UPDATE KitCheckouts SET IsLost = 1 WHERE Id = ?', fourth);
    assert.deepEqual((await s.move(list([row(drill)]))).kitsBack, []);
    const { checkout: fifth } = s.kitOut('Kit', [drill]);
    sql(s.file, 'UPDATE KitCheckouts SET CheckedInAt = CheckedOutAt WHERE Id = ?', fifth);
    assert.deepEqual((await s.move(list([row(drill)]))).kitsBack, []);
});

test('several holders: the list asks whose it is; a record that is closed or of another item is refused', async (t) => {
    const s = scans(t);
    const drill = s.drill('Drill red'), other = s.drill('Saw');
    const anna = (await take(s, drill, 'Anna', 1)).record.id, foreign = (await take(s, other, 'Cem', 1)).record.id;
    await take(s, drill, 'Ben', 1);
    assert.deepEqual(await refused(s.move(list([row(drill)]))), [0, 'Several people have Drill red. Choose whose it is.']);
    assert.deepEqual(await refused(s.move(list([row(drill, 2, { recordId: anna })]))), [0, 'Anna has only 1 of them.']);
    assert.deepEqual(await refused(s.move(list([row(drill, 1, { recordId: foreign })]))), [0, 'This checkout of Drill red is no longer open.']);
    await s.move(list([row(drill, 1, { recordId: anna })]));
    assert.deepEqual(s.recordsOf(drill).filter((r) => r['CheckedInAt'] === null).map((r) => r['CheckedOutBy']), ['Ben']);
    assert.deepEqual(await refused(s.move(list([row(drill, 1, { recordId: anna })]))), [0, 'This checkout of Drill red is no longer open.']);
});

test('the only loan came back meanwhile: a row that names it is refused with and without a shelf, and the item keeps its usual place', async (t) => {
    const s = scans(t), drill = s.drill(), saw = s.drill('Saw'), shelfB = s.shelf('Shelf B'), was = s.place(drill);
    const { id } = (await take(s, drill, 'Anna', 2)).record, late = row(drill, 2, { recordId: id });
    await s.move(list([late]));
    const before = s.everything(), gone = 'This checkout of Drill is no longer open.';
    assert.deepEqual(await refused(s.move(list([late]))), [0, gone]);
    assert.deepEqual(await refused(s.move(list([row(saw), late], { locationId: shelfB }))), [1, gone]);
    assert.deepEqual([s.everything(), s.place(drill)], [before, was]);
    // A row that names no loan still means the item: it moves
    await s.move(list([row(drill)], { locationId: shelfB }));
    assert.equal(s.place(drill), 'Shelf B');
});

test('consumables to a person are used up with a note, and the ledger says who took them, with and without a client', async (t) => {
    const s = scans(t);
    const screws = s.consumable('Screws', 20), shelfB = s.shelf('Shelf B');
    s.client(7, 'K-1', 'Müller GmbH', null);
    await s.move(list([row(screws, 3)], { to: 'Anna', jobNumber: 'J-1' }));
    await s.move(list([row(screws, 2)], { to: 'k-1' }));
    await s.move(list([row(screws, 1)], { clientId: 7, to: 'ignored' }));
    assert.deepEqual(s.movements().map((m) => [m['ChangeType'], m['Quantity'], m['Notes'], m['JobNumber'], m['ClientId'], m['UsedBy']]), [
        ['Consume', 3, 'Taken by Anna', 'J-1', null, 'Anna'], ['Consume', 2, 'Taken by Müller GmbH', null, 7, 'Müller GmbH'],
        ['Consume', 1, 'Taken by Müller GmbH', null, 7, 'Müller GmbH']]);
    assert.equal(s.counters(screws).quantity, 14);
    // Without a person only the place changes
    assert.deepEqual(await refused(s.move(list([row(screws)]))), [0, 'Screws is not checked out. Scan a shelf or enter who gets it.']);
    await s.move(list([row(screws, 5)], { locationId: shelfB }));
    assert.deepEqual([s.place(screws), s.counters(screws).quantity, s.movements().length], ['Shelf B', 14, 3]);
});

test('kits are refused with the hint to open them', async (t) => {
    const s = scans(t);
    const drill = s.drill(), { kit } = s.kitOut('Install kit', [s.drill('Saw')]);
    for (const to of ['Anna', null])
        assert.deepEqual(await refused(s.move(list([row(kit)], { to }))), [0, 'Install kit is a kit. Open the kit to check it out or return it.']);
    assert.deepEqual((await refused(s.move(list([row(drill), row(kit)], { to: 'Anna' }))))[0], 1);
    assert.equal(s.recordsOf(drill).length, 0);
});

test('a list sends one push message, but events and low stock for each item', async (t) => {
    const s = scans(t);
    const items = [0, 1, 2, 3].map((i) => s.drill(`Drill ${i}`)), screws = s.consumable('Screws', 10, 9), nails = s.consumable('Nails', 10, 9);
    const count = () => Object.entries(Object.groupBy(s.messages(), (m) => `${m[0]} ${m[1]}`)).map(([k, v]) => `${k}: ${v!.length}`).sort();
    s.clear();
    await s.move(list([...items.map((i) => row(i)), row(screws, 2), row(nails, 2)], { to: 'Anna' }));
    assert.deepEqual(count(), ['event item.checkout: 4', 'event item.consumed: 2', 'event item.lowstock: 2', 'notice batch: 1', 'notice lowstock: 2']);
    assert.equal((s.messages().at(-1)![2] as { pushes: unknown[] }).pushes.length, 4);
    s.clear();
    await s.move(list(items.map((i) => row(i))));
    assert.deepEqual(count(), ['event item.checkin: 4', 'notice batch: 1']);
    assert.deepEqual((s.messages().at(-1)![2] as { pushes: unknown[] }).pushes[0], { out: false, item: 'Drill 0', who: 'Anna', quantity: 1 });
});

test('broken lists and rows are refused before anything is read, with the number of the row', async (t) => {
    const s = scans(t);
    const drill = s.drill('Drill', 300), before = s.everything();
    const broken: [ScanRow | null, string][] = [[null, 'This row is empty.'], [row(0), 'Item not found.'], [row(drill, 0), 'Quantity must be at least 1.'],
        [row(drill, -3), 'Quantity must be at least 1.'], [row(drill, MAX_QUANTITY + 1), 'Quantity must be at most 1000000.'],
        [row(drill, 99_999_999_999), 'Quantity must be at most 1000000.']];
    for (const [bad, message] of broken) assert.deepEqual(await refused(s.move(list([row(drill), bad], { to: 'Anna' }))), [1, message]);
    for (const rows of [null, []]) assert.deepEqual(await refused(s.move(list(rows))), [null, 'The list is empty.']);
    for (const requestId of [null, '', ' ', 'x'.repeat(101)]) assert.deepEqual(await refused(s.move(list([row(drill)], { requestId }))), [null, 'The request has no valid id.']);
    assert.deepEqual(await refused(s.move(list(Array.from({ length: 201 }, () => row(drill)), { to: 'Anna' }))), [null, 'At most 200 items can be booked at once.']);
    assert.equal(s.everything(), before);
    assert.deepEqual(await s.move(list(Array.from({ length: 200 }, () => row(drill)), { to: 'Anna', requestId: 'x'.repeat(100) })), { rows: 200, kitsBack: [] });
    assert.deepEqual([s.out(drill), s.differences()], [200, []]);
});

test('without a place only what is out can come back; a shelf or client that is gone refuses the whole list', async (t) => {
    const s = scans(t);
    const drill = s.drill();
    assert.deepEqual(await refused(s.move(list([row(drill)], { to: '  ' }))), [0, 'Drill is not checked out. Scan a shelf or enter who gets it.']);
    await take(s, drill, 'Anna', 2);
    assert.deepEqual(await refused(s.move(list([row(drill, 3)]))), [0, 'Anna has only 2 of them.']);
    assert.deepEqual(await refused(s.move(list([row(drill)], { locationId: 999 }))), [null, 'This location no longer exists.']);
    assert.deepEqual(await refused(s.move(list([row(drill)], { clientId: 999, to: 'Anna' }))), [null, 'Client not found.']);
    assert.deepEqual([s.out(drill), s.saved()], [2, []]);
});

test('a list has one target: with a location and a client the location counts, with a client and a name the client; a machine is named alone', async (t) => {
    const s = scans(t), drill = s.drill(), shelfB = s.shelf('Shelf B'), into = addUnit(s.file, s.drill('Laptop', 1), 'L1');
    s.client(4, 'K-4', 'Ada', 'Miller');
    await s.move(list([row(drill)], { locationId: shelfB, clientId: 4, to: 'Anna' }));
    assert.deepEqual([s.place(drill), s.recordsOf(drill)], ['Shelf B', []]);
    await s.move(list([row(drill)], { clientId: 4, to: 'Anna' }));
    assert.deepEqual(s.recordsOf(drill).map((r) => [r['CheckedOutBy'], r['ClientId']]), [['Ada Miller', 4]]);
    const before = s.everything();
    // Each other target beside a machine of either kind, and both kinds
    for (const machine of [{ intoUnitId: into }, { intoClientMachineId: 1 }]) for (const more of [{ locationId: shelfB }, { clientId: 4 }, { to: 'Anna' }, { intoUnitId: into, intoClientMachineId: 1 }])
        assert.deepEqual(await refused(s.move(list([row(drill)], { ...machine, ...more }))), [null, 'A list can only have one target.'], JSON.stringify([machine, more]));
    assert.deepEqual(await refused(s.move(list([row(drill)], { intoClientMachineId: 1, to: ' ' }))), [null, 'This machine no longer exists.']);
    assert.equal(s.everything(), before);
    await s.move(list([row(drill)], { intoUnitId: into, to: ' ' }));
    assert.deepEqual([s.out(drill), s.differences()], [2, []]);
});
