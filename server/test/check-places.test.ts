// Check places (#9) around the bookings: which location may be one, what happens to it, that no item gets one as its usual
// place, and what the pages, lists, reports and messages show while something is in check.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import type { Db } from '../src/db/db.ts';
import { toJson, type Json } from '../src/lib/dotnet-json.ts';
import { dashboardSummary } from '../src/modules/dashboard/summary.ts';
import { checkoutsCsv, lostCsv } from '../src/modules/reports/csv.ts';
import { checkoutList, isOverdue, type CheckoutFilter } from '../src/modules/reports/data/checkout-list.ts';
import { jobReport, NO_JOB_FILTER } from '../src/modules/reports/data/jobs.ts';
import { lostReport } from '../src/modules/reports/data/lost.ts';
import { noticeLines } from '../src/notify/mail-lines.ts';
import { batchBody, noticePush } from '../src/notify/render.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { convertItem } from '../src/stock/item-convert.ts';
import { deleteItem } from '../src/stock/item-delete.ts';
import { itemForm } from '../src/stock/item-form.ts';
import { findLocation, setItemLocation } from '../src/stock/item-location.ts';
import { createItem, updateItem } from '../src/stock/item-write.ts';
import { scanned } from '../src/stock/list.ts';
import { deleteLocation, ItemsThere, locationRows, putInside, renameLocation, setCheckPlace } from '../src/stock/locations.ts';
import { locationLabel } from '../src/stock/location-label.ts';
import { Names } from '../src/stock/names.ts';
import { checkIn, checkOut, markLost } from '../src/stock/records.ts';
import { itemStatus } from '../src/stock/status.ts';
import { openDb } from './any-db.ts';
import { itemEdit, newItem } from './item-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { addUnit } from './stock-read-helpers.ts';
import { list, row, scans } from './scan-helpers.ts';
import { stepApp } from './step7-helpers.ts';
import { english, NOW_TEXT, refusal, rows, sql } from './stock-helpers.ts';

const DAY = 86_400_000;
const plain = (value: Json): any => JSON.parse(toJson(value, 'relaxed'));

function places(t: TestContext) {
    const s = scans(t);
    const read = async <T>(body: (db: Db) => T | Promise<T>): Promise<T> => {
        const db = openDb(s.file, { readOnly: true });
        try {
            return await body(db);
        } finally {
            db.close();
        }
    };
    return {
        ...s, read,
        tick: (id: number, on = true, moveTo: number | null = null) => s.book((c) => setCheckPlace(c, id, on, moveTo)),
        into: (place: number, item: number, quantity = 1) => s.move(list([row(item, quantity)], { locationId: place })),
        checks: (): unknown[] => rows(s.file, 'SELECT LocationId FROM CheckPlaces ORDER BY LocationId').map((r) => r['LocationId']),
        marks: (): unknown[] => rows(s.file, 'SELECT LocationId FROM CheckRecords ORDER BY CheckoutRecordId').map((r) => r['LocationId']),
        holders: (): unknown[] => s.records().map((r) => r['CheckedOutBy']),
        actions: (): unknown[] => s.logs().map((l) => `${String(l['Action'])}: ${String(l['Details'])}`),
        sound: (): void => assert.deepEqual([rows(s.file, 'PRAGMA foreign_key_check'), s.differences()], [[], []]),
    };
}

test('the tick: on, off, twice the same, refused for a location that is gone', async (t) => {
    const s = places(t), returns = s.shelf('Returns');
    assert.equal(await s.tick(returns), 'Returns');
    await s.tick(returns);
    assert.deepEqual(s.checks(), [returns]);
    assert.deepEqual(await s.read((db) => locationRows(db, 'en').map((l) => [l.name, l.check])), [['Returns', true]]);
    await s.tick(returns, false);
    assert.deepEqual([s.checks(), s.actions()], [[], ["CheckPlaceOn: Location 'Returns' is now a check place", "CheckPlaceOff: Location 'Returns' is no longer a check place"]]);
    assert.equal(await refusal(s.tick(999)), 'This location no longer exists.');
});

test('items with their usual place there: named in the refusal, then moved in the same step', async (t) => {
    const s = places(t), returns = s.shelf('Returns'), shelf = s.shelf('Shelf A'), other = s.shelf('Other');
    const ids = Array.from({ length: 23 }, (_, i) => s.drill(`Drill ${String(i).padStart(2, '0')}`, 1, 'Returns'));
    const error = await s.tick(returns).then(() => assert.fail('ticked'), (e: unknown) => e);
    assert.ok(error instanceof ItemsThere);
    assert.deepEqual([error.message, error.items.length, error.more, error.items[0]],
        ["These items have their usual place at 'Returns'. Choose a new place for them.", 20, 3, { id: ids[0], name: 'Drill 00' }]);
    assert.ok(await s.tick(returns, true, returns).then(() => null, (e: unknown) => e) instanceof ItemsThere, 'not to itself');
    await s.tick(other);
    assert.equal(await refusal(s.tick(returns, true, other)), "'Other' is a check place. It cannot be the usual place of an item.");
    assert.deepEqual([s.checks(), ids.map(s.place)], [[other], ids.map(() => 'Returns')]);
    await s.tick(returns, true, shelf);
    assert.deepEqual([s.checks(), ids.map(s.place)], [[returns, other], ids.map(() => 'Shelf A')]);
});

test('no item gets a check place as its usual place, whichever way; one it had already stays', async (t) => {
    const s = places(t), returns = s.shelf('Returns'), drill = s.drill('Drill', 2, 'Returns');
    sql(s.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (?)', returns);
    const why = "'Returns' is a check place. It cannot be the usual place of an item.";
    await s.book((c) => updateItem(c, drill, itemEdit({ quantity: 2, openingQuantity: 2, location: 'Returns', openingLocation: 'Returns' })));
    assert.equal(s.place(drill), 'Returns', 'as an older release can have left it');
    assert.deepEqual(await s.read((db) => locationRows(db, 'en').map((l) => [l.name, l.check, l.items])), [['Returns', true, 1]], 'Settings counts it, so it is noticed');
    const saw = s.drill('Saw', 2);
    for (const name of ['Returns', ' returns ']) {
        assert.equal(await refusal(s.book((c) => updateItem(c, saw, itemEdit({ quantity: 2, location: name })))), why);
        assert.equal(await refusal(s.book((c) => createItem(c, newItem({ location: name })))), why);
        assert.equal(await refusal(s.book((c) => setItemLocation(c, saw, name))), why);
        assert.equal(await refusal(s.book((c) => findLocation(c, name, new Names(c.db)))), why, 'an import');
    }
    assert.equal(s.place(saw), 'Shelf A');
    assert.ok(!('inCheck' in (await s.read((db) => plain(itemForm(db, 'en', saw)))).item));
    const { locations } = await s.read((db) => itemForm(db, 'en', null)) as { locations: string[] };
    assert.ok(!locations.includes('Returns'));
});

test('while something is in check or lost there, the place cannot be switched off, deleted or put into an ordinary one', async (t) => {
    const s = places(t), returns = s.shelf('Returns'), shelf = s.shelf('Shelf A'), drill = s.drill('Drill', 2);
    await s.tick(returns);
    await s.into(returns, drill);
    const [record] = s.recordsOf(drill);
    const id = Number(record!['Id']), why = "Items are still in check at 'Returns'. Release them first.";
    for (const step of ['open', 'lost']) {
        if (step === 'lost') await s.book((c) => markLost(c, id, null));
        assert.equal(await refusal(s.tick(returns, false)), why);
        assert.equal(await refusal(s.book((c) => deleteLocation(c, returns, 0))), why);
        assert.equal(await refusal(s.book((c) => renameLocation(c, returns, 'Shelf A', shelf))), why);
    }
    sql(s.file, 'UPDATE CheckoutRecords SET IsLost = 0, CheckedInAt = ? WHERE Id = ?', '2026-12-15 12:00:00', id);
    await s.book((c) => deleteLocation(c, returns, 0));
    assert.deepEqual([s.checks(), s.marks()], [[], [null]], 'the mark stays as history, without a place');
    assert.deepEqual(rows(s.file, 'PRAGMA foreign_key_check'), []);
});

test('renamed and put together: what is in check goes along with its text', async (t) => {
    const s = places(t), returns = s.shelf('Returns'), second = s.shelf('Second'), shelf = s.shelf('Shelf A'), drill = s.drill('Drill', 3);
    await s.tick(returns);
    await s.tick(second);
    await s.into(returns, drill);
    await s.book((c) => checkIn(c, Number(s.recordsOf(drill)[0]!['Id']), null));
    await s.into(returns, drill);
    await s.book((c) => renameLocation(c, returns, 'Bench', null));
    assert.deepEqual(s.holders(), ['In check: Returns', 'In check: Bench'], 'what was released is history');
    await s.book((c) => renameLocation(c, returns, 'Second', second));
    assert.deepEqual([s.holders()[1], s.marks(), s.checks()], ['In check: Second', [second, second], [second]]);
    // An ordinary location into a check place: only without items
    assert.equal(await refusal(s.book((c) => renameLocation(c, shelf, 'Second', second))), "'Second' is a check place. It cannot be the usual place of an item.");
    sql(s.file, 'UPDATE InventoryItems SET Location = NULL');
    await s.book((c) => renameLocation(c, shelf, 'Second', second));
    s.sound();
});

test('the status of an item and the scan of a label: where what is in check is; nothing new for any other item', async (t) => {
    const s = places(t), returns = s.shelf('Returns'), drill = s.drill('Drill', 3), saw = s.drill('Saw', 3, 'Returns');
    sql(s.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (?)', returns);
    await s.book((c) => checkOut(c, { itemId: drill, checkedOutBy: 'Anna', quantity: 2, notes: null }));
    const before = await s.read((db) => plain(itemStatus(db, drill)));
    assert.ok(!('inCheck' in before) && !('check' in before.activeCheckouts[0]));
    await s.into(returns, drill);
    const status = await s.read((db) => plain(itemStatus(db, drill)));
    assert.deepEqual([status.inCheck, status.checkedOutCount, status.availableQuantity], [1, 2, 1]);
    const edited = (await s.read((db) => plain(itemForm(db, 'en', drill)))).item;
    assert.deepEqual([edited.inCheck, edited.checkedOutCount], [1, 2], 'the edit window has the same numbers');
    assert.deepEqual(status.activeCheckouts.map((r: { check?: unknown }) => r.check), [undefined, { id: returns, name: 'Returns' }]);
    const scan = await s.read((db) => plain(scanned(db, locationLabel(returns), true)));
    assert.equal(scan.location.check, true);
    assert.deepEqual(scan.location.contents.map((r: { id: number; inCheck: number }) => [r.id, r.inCheck]), [[drill, 1]], 'not an item that only has its place there');
    assert.equal(s.place(saw), 'Returns');
    await s.book((c) => markLost(c, Number(s.recordsOf(drill).at(-1)!['Id']), null));
    const lost = await s.read((db) => plain(itemStatus(db, drill)));
    assert.deepEqual([lost.inCheck, lost.lostCheckouts[0].check], [undefined, { id: returns, name: 'Returns' }]);
    assert.ok(!('inCheck' in (await s.read((db) => plain(itemForm(db, 'en', drill)))).item));
});

test('an item whose category needs a location always has one: when its place becomes a check place, in check and after it', async (t) => {
    const s = places(t), returns = s.shelf('Returns'), shelf = s.shelf('Shelf A'), drill = s.drill('Drill', 1, 'Returns');
    sql(s.file, "INSERT INTO Categories (Name, LocationRequired) VALUES ('Tools', 1)");
    sql(s.file, 'UPDATE InventoryItems SET CategoryId = (SELECT max(Id) FROM Categories) WHERE Id = ?', drill);
    assert.ok(await s.tick(returns).then(() => null, (e: unknown) => e) instanceof ItemsThere);
    assert.equal(s.place(drill), 'Returns');
    await s.tick(returns, true, shelf);
    const seen = [s.place(drill)];
    await s.into(returns, drill);
    seen.push(s.place(drill));
    await s.move(list([row(drill)]));
    assert.deepEqual([...seen, s.place(drill)], ['Shelf A', 'Shelf A', 'Shelf A']);
    s.sound();
});

test('the history of a client and of a job: the loan that ended, and nothing of the check', async (t) => {
    const s = places(t), returns = s.shelf('Returns'), drill = s.drill('Drill', 3), saw = s.drill('Saw', 3);
    await s.tick(returns);
    s.client(7, 'K-7', 'Anna', null);
    for (const itemId of [drill, saw]) await s.book((c) => checkOut(c, { itemId, checkedOutBy: 'Anna', quantity: 1, notes: null, clientId: 7, jobNumber: 'J-7' }));
    const history = async (): Promise<unknown> => ({
        client: await (await stepApp(s.file).call('/api/clients/7/history')).json(),
        job: await s.read(async (db) => plain(await jobReport(db, NO_JOB_FILTER, { lang: 'en', now: Date.UTC(2026, 11, 20), deleted: 'Deleted item' }) as unknown as Json)),
    });
    // The drill is returned the ordinary way, the saw into check: both look the same but for their item
    await s.move(list([row(drill)]));
    await s.into(returns, saw);
    const before = await history() as { client: { itemName: string; standing: string }[]; job: unknown[] };
    assert.deepEqual(before.client.map((r) => [r.itemName, r.standing]).sort(), [['Drill', 'Returned'], ['Saw', 'Returned']]);
    assert.equal(before.job.length, 1);
    assert.ok(!JSON.stringify(before).includes('In check'));
    await s.into(returns, drill, 2);
    assert.deepEqual(await history(), before, 'from the shelf into check');
    await s.move(list([row(saw)]));
    assert.deepEqual(await history(), before, 'and released');
});

const FILTER: CheckoutFilter = { show: 'Out', clientId: null, text: null, from: null, to: null, onlyOverdue: false, withUsed: false, withInstalled: false };

test('dashboard and reports: in check is not checked out, never overdue, and counted once', async (t) => {
    const s = places(t), returns = s.shelf('Returns'), drill = s.drill('Drill', 9);
    await s.tick(returns);
    await s.book((c) => checkOut(c, { itemId: drill, checkedOutBy: 'Anna', quantity: 3, notes: null }));
    await s.into(returns, drill, 2);
    const now = Date.UTC(2026, 11, 15, 12) + 30 * DAY, german = (place: string | null) => `In Prüfung: ${place ?? ''}`;
    const summary = await dashboardSummary(s.access, { now, zone: 'UTC', hosted: false, maintenance: true, unknown: 'Unknown', holder: german });
    assert.deepEqual([summary.checkedOutCount, summary.inCheckCount, [...summary.overdue.rows, ...summary.otherOut.rows].map((r) => r.checkedOutBy)], [1, 2, ['Anna']]);

    const listed = (filter: Partial<CheckoutFilter> = {}) => s.read((db) => checkoutList(db, { ...FILTER, ...filter }, { zone: 'UTC', now, unknown: 'Unknown', holder: german }));
    const seen = async (filter: Partial<CheckoutFilter> = {}) => (await listed(filter)).map((r) => `${r.checkedOutBy} ${r.quantity} ${r.standing}`).sort();
    assert.deepEqual(await seen(), ['Anna 1 Checked out', 'In Prüfung: Returns 2 In check']);
    assert.deepEqual((await listed()).map((r) => [r.standing, isOverdue(r)]).sort(), [['Checked out', true], ['In check', false]]);
    assert.deepEqual(await seen({ onlyOverdue: true }), ['Anna 1 Checked out']);
    assert.deepEqual(await seen({ show: 'Returned' }), ['Anna 2 Returned']);
    const csv = (await checkoutsCsv(await listed(), 'en')).join('');
    assert.match(csv, /^,,Drill,[^,]*,2,In check,/m, 'nobody has it');
    assert.match(csv, /^,Anna,Drill,[^,]*,1,Checked out,/m);

    const held = Number(s.recordsOf(drill).at(-1)!['Id']);
    await s.book((c) => checkIn(c, held, null));
    assert.deepEqual(await seen({ show: 'All' }), ['Anna 1 Checked out', 'Anna 2 Returned'], 'the check itself is no checkout that ended');
    await s.into(returns, drill, 1);
    await s.book((c) => markLost(c, Number(s.recordsOf(drill).at(-1)!['Id']), null));
    const lost = await s.read((db) => lostReport(db, { unknown: 'Unknown', holder: german }));
    assert.deepEqual(lost.rows.map((r) => r.lastCheckedOutBy), ['In Prüfung: Returns']);
    assert.match((await lostCsv(lost.rows, 'en')).join(''), /,In check: Returns,/);
    assert.deepEqual((await dashboardSummary(s.access, { now, zone: 'UTC', hosted: false, maintenance: true, unknown: 'Unknown', holder: german })).lost.rows.map((r) => r.lastCheckedOutBy), ['In Prüfung: Returns']);
});

/** A page as an admin gets it, on the tests' clock: the text of its body with single spaces. */
async function pageText(s: ReturnType<typeof places>, path: string, lang: string): Promise<string> {
    const key = 'check-test-'.padEnd(43, 'k');
    const res = await createApp(key, texts, () => {}, { assets, db: s.access, now: () => Date.parse(`${NOW_TEXT.replace(' ', 'T')}Z`) }).request(path, { headers: {
        [KEY_HEADER]: key, [CULTURE_HEADER]: lang, [ROLES_HEADER]: 'Admin', [SHELL_HEADER]: encodeShell(shell({ user: {}, path: '/', returnUrl: '%2F' })),
    } });
    assert.equal(res.status, 200);
    const html = await res.text();
    return html.slice(html.indexOf('<main')).replace(/<script[\s\S]*?<\/script>|<[^>]+>/g, ' ').replace(/\s+/g, ' ').replaceAll('&#xFC;', 'ü');
}

test('the pages in each language: the headline counts what people have, what is in check beside it, and the holder is translated', async (t) => {
    const s = places(t), returns = s.shelf('Returns'), drill = s.drill('Drill', 9);
    await s.tick(returns);
    await s.into(returns, drill, 2);
    const report = (lang: string, more = ''): Promise<string> => pageText(s, `/Reports?tab=checkout${more}`, lang);
    const only = await report('en');
    assert.ok(only.includes('All clear : no items currently checked out. In check: 2 '), only);
    assert.ok(!only.includes('currently checked out ('));
    await s.book((c) => checkOut(c, { itemId: drill, checkedOutBy: 'Anna', quantity: 3, notes: null }));
    const both = await report('en');
    assert.ok(both.includes('3 pieces currently checked out (checkouts: 1). In check: 2 '), both);
    assert.ok(both.includes(' In check: Returns '));
    const filtered = await report('en', '&show=All');
    assert.ok(filtered.includes(' 1 checkout with 3 pieces in total In check: 2 '), filtered);
    const german = await report('de');
    assert.ok(german.includes(' In Prüfung: 2 ') && german.includes(' In Prüfung: Returns ') && !german.includes('In check'), german);
    await s.book((c) => markLost(c, Number(s.recordsOf(drill)[0]!['Id']), null));
    // The activity log on the dashboard keeps its stored English text
    for (const path of ['/Reports?tab=lost', '/']) assert.ok((await pageText(s, path, 'de')).includes(' In Prüfung: Returns '), path);
    assert.ok((await pageText(s, '/Reports?tab=lost', 'en')).includes(' In check: Returns '));
});

test('the item list, the stock levels and the count sheet: what is in check is not out, and is named', async (t) => {
    const s = places(t), returns = s.shelf('Returns'), drill = s.drill('Drill', 9), saw = s.drill('Saw', 4);
    await s.tick(returns);
    await s.into(returns, drill, 2);
    await s.into(returns, saw, 1);
    await s.book((c) => markLost(c, Number(s.recordsOf(saw)[0]!['Id']), null));
    const has = async (path: string, lang: string, text: string): Promise<void> => {
        const page = await pageText(s, path, lang);
        assert.ok(page.includes(text), `${path} ${lang}: ${text}\n${page}`);
    };
    // Total, available, out, lost
    for (const tab of ['stock', 'inventory']) {
        await has(`/Reports?tab=${tab}`, 'en', ' 9 7 In check: 2 - - ');
        await has(`/Reports?tab=${tab}`, 'de', ' 9 7 In Prüfung: 2 - - ');
        await has(`/Reports?tab=${tab}`, 'en', ' 4 3 - 1 ');
    }
    await has('/Inventory', 'en', ' 9 7 of 9 available 0 - In check ');
    await has('/Inventory', 'de', ' 9 7 von 9 verfügbar 0 - In Prüfung ');
    await s.book((c) => checkOut(c, { itemId: drill, checkedOutBy: 'Anna', quantity: 3, notes: null }));
    for (const tab of ['stock', 'inventory']) await has(`/Reports?tab=${tab}`, 'en', ' 9 4 In check: 2 3 - ');
    await has('/Inventory', 'en', ' 9 4 of 9 available 0 - In check Checked Out ');
});

test('deleted, converted or with too small a quantity: the refusal names what is in check apart from what people have', async (t) => {
    const s = places(t), returns = s.shelf('Returns'), drill = s.drill('Drill', 9);
    await s.tick(returns);
    await s.into(returns, drill, 2);
    await s.book((c) => checkOut(c, { itemId: drill, checkedOutBy: 'Anna', quantity: 1, notes: null }));
    const why = async (): Promise<string[]> => [
        await refusal(s.book((c) => deleteItem(c, drill))), await refusal(s.book((c) => convertItem(c, drill))),
        await refusal(s.book((c) => updateItem(c, drill, itemEdit({ quantity: 0 })))),
    ];
    assert.deepEqual(await why(), ['This item cannot be deleted: 1 piece is checked out. Check it in first.', 'Cannot convert: 1 unit is currently checked out.',
        'Cannot set Quantity to 0: 1 checked out, 2 in check, 0 lost, 0 in maintenance.']);
    await s.book((c) => checkIn(c, Number(s.recordsOf(drill).at(-1)!['Id']), null));
    assert.deepEqual(await why(), ['This item cannot be deleted: 2 pieces are in check. Release them first.', 'Cannot convert: 2 units are in check.',
        'Cannot set Quantity to 0: 0 checked out, 2 in check, 0 lost, 0 in maintenance.']);
    await s.move(list([row(drill)]));
    assert.deepEqual((await why()).slice(0, 2), ['This item cannot be deleted: 1 piece is in check. Release it first.', 'Cannot convert: 1 unit is in check.']);
    await s.move(list([row(drill)]));
    await s.book((c) => deleteItem(c, drill));
    s.sound();
});

const ON = { checkout: true, checkin: true, lost: true, lowstock: true, login: true };

test('messages: a return into check says so, alone, in a list and in a mail; without it nothing changes', () => {
    const back = { out: false, item: 'Drill', who: 'Anna', quantity: 1 }, held = { ...back, check: 'Returns' };
    assert.equal(noticePush('checkin', { item: 'Drill', by: 'Anna', quantity: 1, check: 'Returns' }, ON)!.body, 'Anna returned Drill (in check: Returns)');
    assert.equal(noticePush('checkin', { item: 'Drill', by: 'Anna', quantity: 1 }, ON)!.body, 'Anna returned Drill');
    assert.equal(noticePush('batch', { pushes: [held] }, ON)!.body, 'Anna returned Drill (in check: Returns)');
    assert.equal(batchBody([held, back, held]), 'Anna returned 2x Drill (in check: Returns)\nAnna returned 1x Drill');
    const lines = (Name: string, payload: unknown): string[] =>
        noticeLines({ Id: 1, Kind: 'notice', Name, Payload: JSON.stringify(payload), CreatedAt: 1 }, english).map((l) => l.text);
    assert.deepEqual(lines('batch', { pushes: [held, back] }), ['Anna returned 1x Drill (in check: Returns)', 'Anna returned 1x Drill']);
    assert.deepEqual(lines('checkin', { item: 'Drill', by: 'Anna', quantity: 2, check: 'Returns' }), ['Anna returned 2x Drill (in check: Returns)']);
    assert.deepEqual(lines('lost', { item: 'Drill', by: 'In check: Returns', quantity: 1, check: 'Returns' }), ['1x Drill marked as lost, last with In check: Returns']);
});

test('single pieces with their own shelf there count like items: named once, moved in the same step, and not put into a check place', async (t) => {
    const s = places(t), returns = s.shelf('Returns'), shelf = s.shelf('Shelf A'), other = s.shelf('Other');
    const drill = s.drill('Drill', 3, 'Returns'), saw = s.drill('Saw', 3), axe = s.drill('Axe', 3, 'Other');
    for (const [item, serial] of [[drill, 'D1'], [saw, 'S1'], [saw, 'S2'], [axe, 'A1']] as const) addUnit(s.file, item, serial, { LocationId: item === drill ? shelf : returns });
    const shelves = (): unknown[] => rows(s.file, 'SELECT LocationId FROM ItemUnits ORDER BY Id').map((r) => r['LocationId']);
    const error = await s.tick(returns).then(() => assert.fail('ticked'), (e: unknown) => e);
    assert.ok(error instanceof ItemsThere);
    assert.deepEqual([error.items, error.more], [[{ id: axe, name: 'Axe' }, { id: drill, name: 'Drill' }, { id: saw, name: 'Saw' }], 0]);
    // Without an item that has its place there, only pieces
    sql(s.file, 'UPDATE InventoryItems SET Location = NULL WHERE Id = ?', drill);
    await s.tick(other, true, shelf);
    const before = [shelves(), s.checks()];
    assert.ok(await s.tick(returns).then(() => null, (e: unknown) => e) instanceof ItemsThere);
    assert.equal(await refusal(s.tick(returns, true, other)), "'Other' is a check place. It cannot be the usual place of an item.");
    assert.equal(await refusal(s.tick(returns, true, 999)), 'This location no longer exists.');
    assert.equal(await refusal(s.book((c) => renameLocation(c, returns, 'Other', other))), "'Other' is a check place. It cannot be the usual place of an item.");
    assert.deepEqual([shelves(), s.checks()], before);
    sql(s.file, "UPDATE InventoryItems SET Location = 'Returns' WHERE Id = ?", drill);
    sql(s.file, 'UPDATE InventoryItems SET Location = NULL WHERE Id = ?', axe);
    await s.tick(returns, true, shelf);
    assert.deepEqual([shelves(), s.place(drill), s.checks()], [[null, null, null, shelf], 'Shelf A', [returns, other]], 'who is at the place of its item has no own shelf');
    s.sound();
});

test('nothing can be put into a check place, whichever way; it can stand in another location itself, with what is in check there', async (t) => {
    const s = places(t), returns = s.shelf('Returns'), shelf = s.shelf('Shelf A'), box = s.shelf('Box 7'), drill = s.drill('Drill', 2);
    const put = (id: number, parent: number | null): Promise<boolean> => s.book((c) => putInside(c, id, parent));
    const parents = (): unknown[] => rows(s.file, 'SELECT ParentId FROM Locations ORDER BY Id').map((r) => r['ParentId']);
    await s.tick(returns);
    assert.equal(await refusal(put(box, returns)), "'Returns' is a check place. No other location can be put there.");
    await s.into(returns, drill);
    const held = [s.records(), rows(s.file, 'SELECT * FROM CheckRecords')];
    await put(returns, shelf);
    assert.equal(s.actions().at(-1), "LocationMoved: Location 'Returns' with 1 item moved from 'none' to 'Shelf A'");
    assert.deepEqual([[s.records(), rows(s.file, 'SELECT * FROM CheckRecords')], parents()], [held, [shelf, null, null]]);
    // A location with others in it does not become one, which is said before the question about its items, nor goes into one
    const other = s.shelf('Other');
    await s.tick(other);
    await put(box, shelf);
    const where = parents(), why = "Other locations are in 'Shelf A'. Take them out first.";
    assert.equal(await refusal(s.tick(shelf)), why);
    assert.equal(await refusal(s.tick(shelf, true, box)), why);
    sql(s.file, 'UPDATE InventoryItems SET Location = NULL');
    const before = s.everything();
    assert.equal(await refusal(s.book((c) => renameLocation(c, shelf, 'Other', other))), why);
    assert.deepEqual([s.everything(), parents(), s.checks()], [before, where, [returns, other]]);
    await put(box, null);
    await put(returns, null);
    await s.book((c) => renameLocation(c, shelf, 'Other', other));
    s.sound();
});
