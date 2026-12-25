// Reports > Checked Out and the checkouts of a client's window (#65 step 9), one list for both: the cases of the .NET
// app's test on a database, and the consumables used for a client, which only the client's window adds.
import assert from 'node:assert/strict';
import test from 'node:test';
import { checkoutsCsv } from '../src/modules/reports/csv.ts';
import { checkoutList, isOverdue, standingOf, type CheckoutFilter, type CheckoutRow } from '../src/modules/reports/data/checkout-list.ts';
import { activeCheckouts } from '../src/stock/checkouts.ts';
import { at, KIT, LANGUAGES, reportDb, reusable, textsOf, type Seed, type Values } from './report-helpers.ts';

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 2, 31, 12);
const DRILL = 1, LADDER = 2, INSTALL_KIT = 3, SCREWS = 4, BATTERIES = 5;
const ACME = 1, OTHER = 2;
const ALL: CheckoutFilter = { show: 'All', clientId: null, text: null, from: null, to: null, onlyOverdue: false, withUsed: false };
const OUT: CheckoutFilter = { ...ALL, show: 'Out' };

function seeded(t: { after(fn: () => void): void }): Seed {
    const seed = reportDb(t);
    seed.add('InventoryItems', reusable('Drill', { Id: DRILL, SKU: 'DR-1', Location: 'Shelf 4', Quantity: 20 }));
    seed.add('InventoryItems', reusable('Ladder', { Id: LADDER, SKU: 'LA-1', Quantity: 20 }));
    seed.add('InventoryItems', { Id: INSTALL_KIT, Name: 'Install kit', ItemType: KIT });
    seed.add('InventoryItems', { Id: SCREWS, Name: 'Screws', Quantity: 100 });
    seed.add('InventoryItems', { Id: BATTERIES, Name: 'Batteries', Quantity: 100 });
    seed.add('Clients', { Id: ACME, FirstName: 'Acme' });
    seed.add('Clients', { Id: OTHER, FirstName: 'Müller', LastName: 'GmbH' });
    seed.add('KitCheckouts', { Id: 1, KitItemId: INSTALL_KIT });
    const record = (who: string, item: number, daysAgo: number, client: number, more: Values = {}): void =>
        void seed.add('CheckoutRecords', { CheckedOutBy: who, InventoryItemId: item, ClientId: client, CheckedOutAt: at(NOW - daysAgo * DAY), ...more });
    record('Long', DRILL, 400, ACME);
    record('Kit', LADDER, 2, ACME, { KitCheckoutId: 1, JobNumber: 'J-7', Notes: 'two; three' });
    record('Back', DRILL, 60, ACME, { CheckedInAt: '2026-03-09 23:30:00' });
    record('Old', DRILL, 300, OTHER, { CheckedInAt: at(NOW - 200 * DAY) });
    record('Lost', LADDER, 20, OTHER, { IsLost: 1, CheckedInAt: at(NOW - 10 * DAY) });
    record('Gone', LADDER, 90, OTHER, { CheckedInAt: at(NOW - 80 * DAY), WrittenOffAt: at(NOW - 5 * DAY), WrittenOffBy: 'kim' });
    return seed;
}
const list = (seed: Seed, filter: CheckoutFilter, zone = 'UTC', unknown = 'Unknown'): Promise<CheckoutRow[]> =>
    seed.read((db) => checkoutList(db, filter, { zone, now: NOW, unknown }));
const names = async (seed: Seed, filter: CheckoutFilter, zone?: string): Promise<string> => (await list(seed, filter, zone)).map((r) => r.checkedOutBy).join(' ');

for (const [show, expected] of [['Out', 'Long Kit'], ['Returned', 'Back Old'], ['Lost', 'Lost'], ['WrittenOff', 'Gone'], ['All', 'Kit Long Gone Lost Back Old']] as const)
    test(`${show} shows its checkouts`, async (t) => {
        assert.equal(await names(seeded(t), { ...ALL, show }), expected);
    });

test('the period counts from the end and never hides what is still out', async (t) => {
    const seed = seeded(t);
    assert.equal(await names(seed, { ...ALL, show: 'Returned', from: '2026-03-09', to: '2026-03-09' }), 'Back');
    assert.equal(await names(seed, { ...ALL, from: '2026-03-09' }), 'Kit Long Gone Lost Back');
    assert.equal(await names(seed, { ...ALL, to: '2026-03-08' }), 'Kit Long Old');
});

test('the period uses the time zone of the site', async (t) => {
    const seed = seeded(t);
    const tenth: CheckoutFilter = { ...ALL, show: 'Returned', from: '2026-03-10', to: '2026-03-10' };
    assert.equal(await names(seed, tenth), '');
    assert.equal(await names(seed, tenth, 'Europe/Berlin'), 'Back');
});

test('the numbers of a client are the same as in the report', async (t) => {
    const seed = seeded(t);
    const window = await list(seed, { ...ALL, clientId: OTHER });
    for (const show of ['Out', 'Returned', 'Lost', 'WrittenOff'] as const)
        assert.deepEqual((await list(seed, { ...ALL, show, clientId: OTHER })).map((r) => r.id), window.filter((r) => r.standing === standingOf(show)).map((r) => r.id));
    assert.equal(window.length, 3);
    assert.equal(await names(seed, { ...ALL, clientId: ACME }), 'Kit Long Back');
    assert.deepEqual(await list(seed, { ...ALL, clientId: 99 }), []);
});

for (const [text, expected] of [['dril', 'Long'], ['la-1', 'Kit'], ['INSTALL', 'Kit'], ['j-7', 'Kit'], ['shelf 4', 'Long'], ['lon', 'Long'], ['acme', 'Long Kit']] as const)
    test(`the text is found in every column: ${text}`, async (t) => {
        assert.equal(await names(seeded(t), { ...OUT, text }), expected);
    });

test('only what is still out can be overdue, after more than seven whole days', async (t) => {
    const seed = seeded(t);
    assert.equal(await names(seed, { ...OUT, onlyOverdue: true }), 'Long');
    assert.equal(await names(seed, { ...ALL, show: 'Lost', onlyOverdue: true }), '');
    seed.add('CheckoutRecords', { CheckedOutBy: 'Seven', InventoryItemId: DRILL, CheckedOutAt: at(NOW - 8 * DAY + 1_000) });
    seed.add('CheckoutRecords', { CheckedOutBy: 'Eight', InventoryItemId: DRILL, CheckedOutAt: at(NOW - 8 * DAY) });
    assert.equal(await names(seed, { ...OUT, onlyOverdue: true }), 'Long Eight');
    assert.deepEqual((await list(seed, OUT)).filter(isOverdue).map((r) => r.daysOut), [400, 8]);
});

test('what is installed in a machine is never overdue (#11)', async (t) => {
    const seed = seeded(t);
    seed.add('ItemUnits', { Id: 1, InventoryItemId: DRILL, SerialNumber: 'D-1', SerialKey: 'D-1' });
    seed.add('ClientMachines', { Id: 1, ClientId: ACME, Name: 'PC', Number: 'P-1', NumberKey: 'P-1' });
    seed.add('CheckoutRecords', { CheckedOutBy: 'Own', InventoryItemId: LADDER, CheckedOutAt: at(NOW - 30 * DAY), InstalledInUnitId: 1 });
    seed.add('CheckoutRecords', { CheckedOutBy: 'Theirs', InventoryItemId: LADDER, CheckedOutAt: at(NOW - 30 * DAY), InstalledInClientMachineId: 1 });
    assert.equal(await names(seed, { ...OUT, onlyOverdue: true }), 'Long');
    assert.deepEqual((await list(seed, OUT)).filter(isOverdue).map((r) => r.checkedOutBy), ['Long']);
});

test('what is out the longest comes first, whichever was entered first', async (t) => {
    const seed = seeded(t);
    seed.add('CheckoutRecords', { CheckedOutBy: 'Longest', InventoryItemId: DRILL, CheckedOutAt: at(NOW - 500 * DAY) });
    assert.equal(await names(seed, OUT), 'Longest Long Kit');
    assert.deepEqual(await seed.read(async (db) => (await activeCheckouts(db)).map((r) => r.checkedOutBy)), ['Kit', 'Long', 'Longest']);
});

test('the days out end when a piece came back, not when it was written off', async (t) => {
    assert.deepEqual((await list(seeded(t), { ...ALL, show: 'WrittenOff' })).map((r) => r.daysOut), [10]);
});

test('a part of a kit names its kit', async (t) => {
    const rows = await list(seeded(t), OUT);
    assert.deepEqual(rows.map((r) => r.kitName), [null, 'Install kit']);
    assert.deepEqual(rows.map((r) => r.daysOut), [400, 2]);
});

for (const lang of LANGUAGES)
    test(`a checkout of a deleted item, kit or client keeps its row (${lang})`, async (t) => {
        const seed = seeded(t);
        const unknown = textsOf(lang).t('Unknown');
        seed.run('DELETE FROM InventoryItems; DELETE FROM Clients;');
        const [row] = await list(seed, { ...OUT, text: 'j-7' }, 'UTC', unknown);
        assert.deepEqual([row!.itemName, row!.sku, row!.kitName, row!.clientId, row!.clientName], [lang === 'de' ? 'Unbekannt' : 'Unknown', null, null, ACME, null]);
    });

test('the export uses the separator of the language', async (t) => {
    const rows = await list(seeded(t), { ...ALL, show: 'WrittenOff' });
    assert.equal((await checkoutsCsv(rows, 'en')).join(''), 'Client,Person,Item,SKU,Quantity,Status,CheckedOut (UTC),Ended (UTC),Job,Notes,Kit,SerialNumber\n'
        + 'Müller GmbH,Gone,Ladder,LA-1,1,Written off,2025-12-31 12:00,2026-03-26 12:00,,,,\n');
    assert.equal((await checkoutsCsv(rows.map((r) => ({ ...r, itemName: 'a;b' })), 'de')).join('').split('\n')[1],
        'Müller GmbH;Gone;"a;b";LA-1;1;Written off;2025-12-31 12:00;2026-03-26 12:00;;;;');
});

test('the export has the job, the notes and the kit of a checkout', async (t) => {
    const rows = await list(seeded(t), { ...OUT, text: 'j-7' });
    assert.equal((await checkoutsCsv(rows, 'en')).join('').split('\n')[1], 'Acme,Kit,Ladder,LA-1,1,Checked out,2026-03-29 12:00,,J-7,"two; three",Install kit,');
});

test('a checkout names its numbered piece, also one that was removed since, in the file last, and the text finds it (#10)', async (t) => {
    const seed = seeded(t);
    const unit = (serial: string, more: Values = {}): number => seed.add('ItemUnits', { InventoryItemId: DRILL, SerialNumber: serial, SerialKey: serial.toUpperCase(), ...more });
    seed.add('CheckoutRecords', { CheckedOutBy: 'Ann', InventoryItemId: DRILL, UnitId: unit('FXCblt'), CheckedOutAt: at(NOW - DAY) });
    seed.add('CheckoutRecords', { CheckedOutBy: 'Bob', InventoryItemId: DRILL, UnitId: unit('OLD-1', { RetiredAt: at(NOW), LeftStock: 1 }), CheckedOutAt: at(NOW - DAY), CheckedInAt: at(NOW) });
    assert.deepEqual((await list(seed, { ...ALL, text: 'drill' })).map((r) => [r.checkedOutBy, r.serial]), [['Ann', 'FXCblt'], ['Long', null], ['Bob', 'OLD-1'], ['Back', null], ['Old', null]]);
    for (const [text, expected] of [['cBLT', 'Ann'], ['old-', 'Bob'], ['S/N', '']] as const) assert.equal(await names(seed, { ...ALL, text }), expected, text);
    assert.equal((await checkoutsCsv(await list(seed, { ...OUT, text: 'fxc' }), 'en')).join('').split('\n')[1], ',Ann,Drill,DR-1,1,Checked out,2026-03-30 12:00,,,,,FXCblt');
    // On a shelf of its own the piece is there and not where the item is, for the text as well
    seed.add('Locations', { Id: 70, Name: 'Own Shelf' });
    const before = (await list(seed, { ...ALL, text: 'drill' })).map((r) => r.itemLocation);
    seed.run("UPDATE ItemUnits SET LocationId = 70 WHERE SerialNumber = 'FXCblt'");
    assert.deepEqual((await list(seed, { ...ALL, text: 'drill' })).map((r) => r.itemLocation), ['Own Shelf', ...before.slice(1)]);
    assert.equal(await names(seed, { ...ALL, text: 'own shelf' }), 'Ann');
});

test('what was used for a client is added to its window, less what came back unused', async (t) => {
    const seed = seeded(t);
    const use = (quantity: number, daysAgo: number, more: Values = {}): number =>
        seed.add('StockMovements', { InventoryItemId: SCREWS, Quantity: quantity, ClientId: ACME, Timestamp: at(NOW - daysAgo * DAY), ...more });
    const single = use(3, 1, { JobNumber: 'J-9', Notes: 'by hand' });
    const kit = use(10, 2, { KitCheckoutId: 1 });
    use(4, 0, { KitCheckoutId: 1, ChangeType: 'Restock' });
    // Another item of the same kit has a line of its own
    const batteries = use(5, 2, { KitCheckoutId: 1, InventoryItemId: BATTERIES });
    // All of it came back
    use(5, 3, { KitCheckoutId: 2 });
    use(5, 3, { KitCheckoutId: 2, ChangeType: 'Restock' });
    // Another client's
    use(7, 3, { ClientId: OTHER });
    const window: CheckoutFilter = { ...ALL, clientId: ACME, withUsed: true };

    const used = (await list(seed, window)).filter((r) => r.standing === 'Used');
    assert.deepEqual(used.map((r) => [r.id, r.itemName, r.quantity, r.kitName, r.jobNumber, r.notes]), [[single, 'Screws', 3, null, 'J-9', 'by hand'],
        [kit, 'Screws', 6, 'Install kit', null, null], [batteries, 'Batteries', 5, 'Install kit', null, null]]);
    // Used at once: it went out and ended at the same time, and its person is the client
    assert.ok(used.every((r) => r.checkedInAt === r.checkedOutAt && r.checkedOutBy === 'Acme' && r.clientName === 'Acme' && r.daysOut === 0));
    assert.equal(await names(seed, window), 'Kit Long Acme Acme Acme Back');
    assert.deepEqual((await list(seed, { ...window, show: 'Used' })).map((r) => r.id), [single, kit, batteries]);
    assert.deepEqual((await list(seed, { ...window, show: 'Returned' })).map((r) => r.checkedOutBy), ['Back']);
    // Never without the client or in the report's own list
    assert.equal(await names(seed, { ...window, clientId: null }), 'Kit Long Gone Lost Back Old');
    assert.equal(await names(seed, { ...window, withUsed: false }), 'Kit Long Back');
});
