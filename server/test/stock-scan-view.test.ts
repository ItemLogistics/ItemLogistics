// A list of scanned items that names its view (#462, src/stock/scan-view.ts): where such a list may go, the answer each row has when it goes to a
// check place, what happened to an item between the scan and the booking, and that a list without a view is booked as ever. Every state an item
// can be in is in scan-views.test.ts.
import assert from 'node:assert/strict';
import { Refused } from '../src/stock/change.ts';
import { RowRefused, type ScanList, type ScanRow } from '../src/stock/move.ts';
import { installs, L, T, told, type Fixture } from './machine-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { rows, sql } from './stock-helpers.ts';

const OLD = 'This page is out of date. Reload it and try again.';
type Refusal = [row: number | null, text: string];

/** The row (null: the whole list) and the text of a refusal, after which nothing is changed and no list is saved. */
async function refused(s: Fixture, scanned: ScanList): Promise<Refusal> {
    const all = (): string => s.everything() + JSON.stringify(['ItemUnits', 'CheckRecords', 'ScanRequests'].map((table) => rows(s.file, `SELECT * FROM ${table}`))), before = all();
    const error = await s.move(scanned).then(() => assert.fail('booked'), (e: unknown) => e);
    assert.ok(error instanceof Refused, String(error));
    assert.equal(all(), before);
    return [error instanceof RowRefused ? error.row : null, error.message];
}
const log = (s: Fixture): string[] => s.logs().map((l) => `${String(l['Action'])}: ${String(l['Details'])}`);
/** Every open record of an item: quantity, holder. */
const open = (s: Fixture, item: number): unknown[] => told(s, item).map((r) => r as unknown[]).filter((r) => r[3] === 'open').map((r) => r.slice(0, 2));

installs('where a list may go, by its view; anything else is no list of this page, whatever its rows say', async (s) => {
    s.client(4, 'K-4', 'Ada', 'Miller');
    const { ram, laptop, returns } = s, shelf = s.shelf('Shelf B'), sam = await s.out(ram), inTower = s.install(ram, s.other.ref, { text: T });
    const machine = { intoUnitId: laptop.unit }, theirs = { intoClientMachineId: (s.clientMachine(4, 'PC', 'P1')).id }, check = { locationId: returns, check: true };
    const never: Record<string, Partial<ScanList>[]> = {
        // Without a person an older page meant a return
        out: [{}, { to: '' }, { to: ' ' }, { locationId: shelf, check: false }, check, machine, theirs, { to: 'Kim', ...check }, { to: 'Kim', ...machine }, { clientId: 4, locationId: shelf }],
        in: [{ to: 'Kim' }, { clientId: 4 }, machine, theirs, { locationId: shelf, check: false }, { locationId: shelf }, { locationId: returns }, { locationId: returns, check: false }, { ...check, to: 'Kim' }, { ...check, ...machine }],
        install: [{}, { to: 'Kim' }, { clientId: 4 }, check, { locationId: shelf }],
    };
    never['takeout'] = never['in']!;
    const recordOf: Record<string, number | null> = { out: 0, in: sam, install: null, takeout: inTower };
    for (const [view, targets] of Object.entries(never)) for (const target of targets)
        assert.deepEqual(await refused(s, list([row(ram, 1, { recordId: recordOf[view]! })], { ...target, view })), [null, OLD], `${view} ${JSON.stringify(target)}`);
    for (const view of ['', 'Out', 'review', 'everything']) assert.deepEqual(await refused(s, list([row(ram)], { to: 'Kim', view })), [null, OLD], view);
    // A machine beside another target, or none that exists: today's text
    assert.deepEqual(await refused(s, list([row(ram)], { ...machine, to: 'Kim', view: 'install' })), [null, 'A list can only have one target.']);
    assert.deepEqual(await refused(s, list([row(ram)], { intoUnitId: 999, view: 'install' })), [null, 'This machine no longer exists.']);
    assert.deepEqual(await refused(s, list([row(ram, 1, { recordId: sam })], { locationId: 999, check: true, view: 'in' })), [null, 'This location no longer exists.']);

    // Which row needs no check: only a list back that names a check place can say it
    const fine = (recordId: number | null, target: Partial<ScanList>): ScanList => list([row(ram, 1, { recordId }), row(ram, 1, { recordId, toStock: true })], target);
    for (const [view, target] of [['in', {}], ['takeout', {}], ['out', { to: 'Kim' }], ['install', machine], ['in', { locationId: shelf, check: false }]] as const)
        assert.deepEqual(await refused(s, fine(recordOf[view]!, { ...target, view })), [null, OLD], `toStock, ${view} ${JSON.stringify(target)}`);
});

installs('a job number, an agreement and a blank name do not stop what comes back', async (s) => {
    const { ram, returns } = s;
    for (const more of [{ jobNumber: 'J-7' }, { jobNumber: '' }, { serviceId: 9 }, { to: ' ' }] satisfies Partial<ScanList>[]) for (const target of [{}, { locationId: returns, check: true }]) {
        const sam = await s.out(ram), part = s.install(ram, s.other.ref, { text: T });
        await s.move(list([row(ram, 1, { recordId: sam })], { ...target, ...more, view: 'in' }));
        await s.move(list([row(ram, 1, { recordId: part })], { ...target, ...more, view: 'takeout' }));
        for (const { id } of rows(s.file, 'SELECT "CheckoutRecordId" AS "id" FROM "CheckRecords" INNER JOIN "CheckoutRecords" AS "r" ON "r"."Id" = "CheckoutRecordId" WHERE "r"."CheckedInAt" IS NULL')) await s.back(Number(id));
        assert.equal(s.counters(ram).checkedOut, 0);
    }
});

installs('one list, an answer for each row: what is fine goes back to its usual place, the rest into check', async (s) => {
    const { ram, returns, other } = s, dock = s.machine('Dock', 'K1'), disk = s.machine('Disk', 'D1'), saw = s.drill('Saw', 4);
    const box = s.shelf('Box 7'), loans = [await s.out(ram, null, { quantity: 5 }), await s.out(dock.item, dock.unit), await s.out(disk.item, disk.unit), await s.out(saw, null, { quantity: 2 })] as const;
    await s.place(dock.item, dock.unit, box);
    s.fresh();
    const [five, one, two, three] = loans;
    const mixed: readonly ScanRow[] = [row(ram, 3, { recordId: five, toStock: true }), { ...s.piece(dock, one), toStock: true }, s.piece(disk, two), row(saw, 2, { recordId: three, toStock: false })];
    assert.deepEqual(await s.move(list(mixed, { locationId: returns, check: true, view: 'in' })), { rows: 4, kitsBack: [] });
    assert.deepEqual([ram, dock.item, disk.item, saw].map((item) => open(s, item)), [[[2, 'Sam']], [], [[1, 'In check: Returns']], [[2, 'In check: Returns']]]);
    assert.deepEqual([s.item(ram)['Location'], s.item(saw)['Location'], Number(s.unit(dock.unit)['LocationId'])], ['Shelf A', 'Shelf A', box], 'the usual places stay');
    assert.deepEqual(log(s), ["CheckIn: 'Sam' checked in 3x 'RAM'", "CheckIn: 'Sam' checked in 1x 'Dock (S/N K1)'", "CheckIn: 'Sam' checked in 1x 'Disk (S/N D1)'",
        "CheckStart: 1x 'Disk (S/N D1)' put into check at 'Returns'", "CheckIn: 'Sam' checked in 2x 'Saw'", "CheckStart: 2x 'Saw' put into check at 'Returns'"]);

    // The same out of a machine
    const part = s.install(ram, other.ref, { quantity: 4, text: T }), inside = s.install(dock.item, other.ref, { unit: dock.unit, text: T });
    await s.move(list([row(ram, 1, { recordId: part }), { ...s.piece(dock, inside), toStock: true }], { locationId: returns, check: true, view: 'takeout' }));
    assert.deepEqual([open(s, ram), open(s, dock.item)], [[[2, 'Sam'], [3, T], [1, 'In check: Returns']], []]);
    // All rows are fine, and the page names the place nevertheless
    await s.move(list([row(ram, 3, { recordId: part, toStock: true })], { locationId: returns, check: true, view: 'takeout' }));
    assert.deepEqual(open(s, ram), [[2, 'Sam'], [1, 'In check: Returns']]);
});

installs('a check place that is none any more since the scan: the text of today, for every row and also when all are fine', async (s) => {
    const { ram, returns } = s, sam = await s.out(ram);
    sql(s.file, 'DELETE FROM CheckPlaces WHERE LocationId = ?', returns);
    const text = "'Returns' is no longer a check place. Scan its label again.";
    for (const toStock of [false, true]) assert.deepEqual(await refused(s, list([row(ram, 1, { recordId: sam, toStock })], { locationId: returns, check: true, view: 'in' })), [null, text]);
});

installs('somebody was faster between the scan and the booking: the row says so, nothing is saved, and the others can be booked', async (s) => {
    const { ram, returns } = s, dock = s.machine('Dock', 'K1'), saw = s.drill('Saw', 2), good = await s.out(saw);
    const both = (second: ScanRow, view = 'in'): ScanList => list([row(saw, 1, { recordId: view === 'in' ? good : null }), second], view === 'in' ? { view } : { view, to: 'Kim' });
    const loan = await s.out(dock.item, dock.unit), some = await s.out(ram);
    await s.back(loan);
    await s.back(some);
    assert.deepEqual(await refused(s, both(s.piece(dock, loan))), [1, 'This checkout of Dock is no longer open.']);
    assert.deepEqual(await refused(s, both(row(ram, 1, { recordId: some }))), [1, 'This checkout of RAM is no longer open.']);
    const bea = await s.out(dock.item, dock.unit, { by: 'Bea' });
    assert.deepEqual(await refused(s, both(s.piece(dock, loan))), [1, 'S/N K1 is already checked out to Bea.']);
    await s.move(list([s.piece(dock, bea)], { locationId: returns, check: true }));
    assert.deepEqual(await refused(s, both(s.piece(dock, bea))), [1, 'S/N K1 is in check. Release it first.']);
    assert.deepEqual(await refused(s, both(s.piece(dock), 'out')), [1, 'S/N K1 is in check. Release it first.']);
    // The record of another item, of none, and of a part whose machine it left
    assert.deepEqual(await refused(s, both(row(ram, 1, { recordId: good }))), [1, 'This checkout of RAM is no longer open.']);
    assert.deepEqual(await refused(s, both(row(ram, 1, { recordId: 9999 }))), [1, 'This checkout of RAM is no longer open.']);
    assert.deepEqual(await refused(s, both(row(9999, 1, { recordId: good }))), [1, 'Item not found.']);
    const part = s.install(ram, s.other.ref, { text: T });
    await s.back(part);
    assert.deepEqual(await refused(s, list([row(ram, 1, { recordId: part })], { view: 'takeout' })), [0, 'This checkout of RAM is no longer open.']);
    await s.move(list([row(saw, 1, { recordId: good })], { view: 'in' }));
    assert.equal(s.counters(saw).checkedOut, 0);
});

installs('into a machine: what is in check by now stays there, and without a view it is released as ever', async (s) => {
    const { ram, laptop, returns } = s, dock = s.machine('Dock', 'K1'), cable = s.drill('Cable', 1), saw = s.drill('Saw', 2);
    // Scanned on the shelf, so the page leaves it to the server where it is; then a colleague finds it broken
    await s.move(list([s.piece(dock)], { locationId: returns, check: true }));
    // Three are wanted; one is on the shelf, and five are in check
    await s.out(ram, null, { quantity: 2 }).then((sam) => s.back(sam));
    sql(s.file, 'UPDATE InventoryItems SET Quantity = 6 WHERE Id = ?', ram);
    await s.check(ram, 5);
    // The only one is in check, and gets its number afterwards
    await s.check(cable);
    const free = s.add(cable, 'C1', { CreatedAt: '2027-01-01 08:00:00' });
    const tried: readonly [scanned: ScanRow, text: string, item: number][] = [
        [s.piece(dock), 'S/N K1 is in check. Release it first.', dock.item], [row(ram, 3), 'RAM is in check. Release it first.', ram],
        [row(cable, 1, { unitId: free }), 'S/N C1 is in check. Release it first.', cable]];
    for (const [scanned, text] of tried) assert.deepEqual(await refused(s, list([row(saw), scanned], { intoUnitId: laptop.unit, view: 'install' })), [1, text]);
    // What is on the shelf goes in, and nothing is released for it
    await s.move(list([row(ram)], { intoUnitId: laptop.unit, view: 'install' }));
    assert.deepEqual(open(s, ram), [[5, 'In check: Returns'], [1, L]]);
    // The machine itself may be in check
    await s.move(list([row(saw)], { intoUnitId: dock.unit, view: 'install' }));
    assert.deepEqual(open(s, saw), [[1, 'Dock (S/N K1)']]);
    s.fresh();
    for (const [scanned] of tried) await s.move(list([scanned], { intoUnitId: laptop.unit }));
    assert.deepEqual(log(s).filter((text) => text.startsWith('CheckDone')), ["CheckDone: 1x 'Dock (S/N K1)' checked and back in stock", "CheckDone: 3x 'RAM' checked and back in stock", "CheckDone: 1x 'Cable (S/N C1)' checked and back in stock"]);
});

installs('a list that was booked gets its old answer, also when it would be refused now; a discarded one stays discarded', async (s) => {
    const { ram, returns } = s, sam = await s.out(ram), booked = list([row(ram, 1, { recordId: sam })], { locationId: returns, check: true, view: 'in' });
    const answer = await s.move(booked), before = s.everything();
    sql(s.file, 'DELETE FROM CheckPlaces WHERE LocationId = ?', returns);
    assert.deepEqual(await s.move(booked), answer);
    assert.deepEqual(await s.move({ ...booked, view: 'of a later release' }), answer);
    assert.equal(s.everything(), before);
    const late = list([row(ram, 1, { recordId: 0 })], { to: 'Kim', view: 'out' });
    assert.equal(await s.find(late.requestId!), null);
    for (const again of [late, { ...late, view: 'in' }]) await assert.rejects(s.move(again), { message: 'This list was discarded.' });
    assert.equal(s.everything(), before);
});

installs('without a view a row that says it needs no check is booked as by a release that does not know it: all goes into check', async (s) => {
    const { ram, returns } = s, sam = await s.out(ram, null, { quantity: 2 }), bea = await s.out(ram, null, { by: 'Bea' });
    for (const [recordId, more] of [[sam, {}], [bea, { view: null }]] as const)
        await s.move(list([row(ram, 1, { recordId, toStock: true }), row(ram, 1, { recordId: 0 })], { locationId: returns, check: true, ...more }));
    assert.deepEqual(open(s, ram), [[1, 'Sam'], ...Array.from({ length: 4 }, () => [1, 'In check: Returns'])]);
    // Nor is anything asked of its target or its records: this is a return today
    await s.move(list([row(ram, 1, { recordId: sam, toStock: true })]));
    assert.deepEqual([s.counters(ram).checkedOut, s.item(ram)['Location']], [4, 'Shelf A']);
});
