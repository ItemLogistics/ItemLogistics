// The standard location of a condition (#455): chosen in the settings, renamed, put together with another location, deleted and made a check
// place, what the answers about a piece say of it, and the pieces the dashboard leaves out as they are in check where their condition is kept.
// It is only proposed: the button is in tests/scripts/put-offer.test.mjs, what it books at the end here and in stock-unit-move.test.ts. The rest of the conditions:
// stock-conditions.test.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Json } from '../src/lib/dotnet-json.ts';
import { dashboardSummary } from '../src/modules/dashboard/summary.ts';
import { addCondition, choicesJson, conditionsByPlace, deleteCondition, editCondition, placedConditions } from '../src/stock/conditions.ts';
import { itemById } from '../src/stock/item-row.ts';
import { deleteLocation, locationRows, renameLocation, setCheckPlace } from '../src/stock/locations.ts';
import { moveUnit } from '../src/stock/move-unit.ts';
import { itemUnits, unitJson } from '../src/stock/unit-status.ts';
import { setCondition } from '../src/stock/unit-condition.ts';
import { accessTo, brokenLinks } from './any-db.ts';
import { list, row } from './scan-helpers.ts';
import { settingsApp } from './settings-helpers.ts';
import { rows, sql } from './stock-helpers.ts';
import { books, type Pieces } from './unit-helpers.ts';

const GONE = 'This location no longer exists.';
const add = (s: Pieces, name: string, place: number | null = null): Promise<string> => s.book((c) => addCondition(c, name, place));
const idOf = (s: Pieces, name: string): number => Number(rows(s.file, 'SELECT Id FROM Conditions WHERE Name = ?', name)[0]!['Id']);
const stored = (s: Pieces): unknown[] => rows(s.file, 'SELECT Name, LocationId FROM Conditions ORDER BY Id').map((r) => [r['Name'], r['LocationId']]);
const places = (s: Pieces): string[] => s.read(placedConditions).map(({ name, place }) => `${name}: ${place === null ? '-' : place.name + (place.check ? ' (check)' : '')}`);

books('chosen when a condition is made or changed: any location that is there, or none; the name alone leaves it as it is', async (s) => {
    const shelf = s.shelf('Shelf B');
    await add(s, 'Broken', s.returns);
    await add(s, 'Loan only', shelf);
    await add(s, 'Test device');
    assert.deepEqual(places(s), ['Broken: Returns (check)', 'Loan only: Shelf B', 'Test device: -']);
    const broken = idOf(s, 'Broken');
    s.fresh();
    for (const place of [0, -1, 9999]) {
        await s.refuses(() => add(s, 'New', place), GONE);
        await s.refuses(() => s.book((c) => editCondition(c, broken, 'New', place)), GONE);
    }
    await s.book((c) => editCondition(c, broken, 'Defective'));
    assert.deepEqual(places(s)[0], 'Defective: Returns (check)');
    await s.book((c) => editCondition(c, broken, 'Defective', shelf));
    assert.deepEqual([places(s)[0], [...s.read(conditionsByPlace)]], ['Defective: Shelf B', [[shelf, ['Defective', 'Loan only']]]]);
    await s.book((c) => editCondition(c, broken, 'Defective', null));
    assert.deepEqual(stored(s)[0], ['Defective', null]);
    // A condition that goes leaves the location alone
    await s.book((c) => deleteCondition(c, idOf(s, 'Loan only')));
    assert.deepEqual([rows(s.file, 'SELECT Id FROM Locations WHERE Id = ?', shelf).length, s.read(conditionsByPlace).size], [1, 0]);
});

books('its location renamed: it stays; put together: it goes along; a check place or no more: looked up as it is now', async (s) => {
    const shelf = s.shelf('Shelf B'), other = s.shelf('Shelf C');
    await add(s, 'Broken', shelf);
    await add(s, 'Loan only', other);
    await s.book((c) => renameLocation(c, shelf, 'Repair', null));
    assert.deepEqual(places(s), ['Broken: Repair', 'Loan only: Shelf C']);
    await s.book((c) => renameLocation(c, shelf, 'Shelf C', other));
    assert.deepEqual([places(s), stored(s)], [['Broken: Shelf C', 'Loan only: Shelf C'], [['Broken', other], ['Loan only', other]]]);
    await s.book((c) => setCheckPlace(c, other, true, null));
    assert.deepEqual(places(s), ['Broken: Shelf C (check)', 'Loan only: Shelf C (check)']);
    await s.book((c) => setCheckPlace(c, other, false, null));
    assert.deepEqual(places(s), ['Broken: Shelf C', 'Loan only: Shelf C']);
});

books('its location deleted: the list names the conditions, the form has to know them, and they have none then', async (s) => {
    const shelf = s.shelf('Shelf B');
    await add(s, 'Broken', shelf);
    await add(s, 'Loan only', shelf);
    await add(s, 'Test device', s.returns);
    assert.deepEqual(s.read((db) => locationRows(db, 'en')).filter((l) => l.conditions.length > 0).map((l) => [l.name, l.conditions]), [['Returns', ['Test device']], ['Shelf B', ['Broken', 'Loan only']]]);
    const why = "Location 'Shelf B' was not removed. The conditions with this standard location have changed in the meantime.";
    for (const known of [undefined, 1, 3]) await s.refuses(() => s.book((c) => deleteLocation(c, shelf, 0, 0, 0, known)), why);
    await s.book((c) => deleteLocation(c, shelf, 0, 0, 0, 2));
    assert.deepEqual([stored(s), brokenLinks(s.file)], [[['Broken', null], ['Loan only', null], ['Test device', s.returns]], []]);
});

books('a location 1.0.0 deleted counts as none, in the list, in the answers and in the question', async (s) => {
    const drill = s.drill('Drill', 2), a = s.add(drill, 'A');
    await add(s, 'Broken', s.returns);
    await add(s, 'Old one', s.shelf('Old'));
    sql(s.file, 'UPDATE ItemUnits SET ConditionId = ? WHERE Id = ?', idOf(s, 'Old one'), a);
    sql(s.file, "DELETE FROM Locations WHERE Name = 'Old'");
    assert.deepEqual([places(s), [...s.read(conditionsByPlace).keys()]], [['Broken: Returns (check)', 'Old one: -'], [s.returns]]);
    assert.deepEqual(s.read(choicesJson), { conditions: [{ id: idOf(s, 'Broken'), name: 'Broken', color: null, place: { id: s.returns, name: 'Returns', check: true } }, { id: idOf(s, 'Old one'), name: 'Old one', color: null }] });
    // Its window shows no location then, and saving it says so
    await s.book((c) => editCondition(c, idOf(s, 'Old one'), 'Old one', null));
    assert.deepEqual(stored(s)[1], ['Old one', null]);
});

books('what is said of a piece: each condition with its location, and one without has no more than before', async (s) => {
    const drill = s.drill('Drill', 2), a = s.add(drill, 'A'), shelf = s.shelf('Shelf B');
    await add(s, 'Broken', s.returns);
    await add(s, 'Loan only', shelf);
    await add(s, 'Test device');
    const [broken, loan, device] = ['Broken', 'Loan only', 'Test device'].map((name) => idOf(s, name)) as [number, number, number];
    assert.deepEqual(await s.book((c) => setCondition(c, { id: a, conditionId: broken })), { id: a, condition: { id: broken, name: 'Broken', color: null } }, 'the answer of setting one is as before');
    const CHOICES = [{ id: broken, name: 'Broken', color: null, place: { id: s.returns, name: 'Returns', check: true } }, { id: loan, name: 'Loan only', color: null, place: { id: shelf, name: 'Shelf B' } }, { id: device, name: 'Test device', color: null }];
    // The card of a piece and the list of all pieces of its item
    const said = (json: Json): unknown => (json as { conditions?: unknown }).conditions;
    assert.deepEqual(s.read((db) => [said(unitJson(db, itemById(db, drill)!, a)), said(itemUnits(db, drill))]), [CHOICES, CHOICES]);
});

books('the dashboard leaves out what is in check where its condition is kept, and only that; no other number changes', async (s) => {
    const drill = s.drill('Drill', 9), other = s.shelf('Test bench'), shelf = s.shelf('Shelf B');
    sql(s.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (?)', other);
    await add(s, 'Broken', s.returns);
    await add(s, 'Loan only', shelf);
    await add(s, 'Test device');
    // In check at its place, at another check place, without a location, with an ordinary one, without a condition; one that is out
    const made: Record<string, number> = {};
    for (const [serial, name, place] of [['HOME', 'Broken', s.returns], ['AWAY', 'Broken', other], ['NONE', 'Test device', s.returns], ['SHELF', 'Loan only', s.returns], ['PLAIN', null, s.returns]] as const) {
        const unit = made[serial] = s.add(drill, serial);
        if (name !== null) await s.book((c) => setCondition(c, { id: unit, conditionId: idOf(s, name) }));
        await s.move(list([row(drill, 1, { unitId: unit })], { locationId: place }));
    }
    await s.check(drill, 2);
    const summary = async () => dashboardSummary(accessTo(s.file), { now: Date.UTC(2026, 11, 20, 12), zone: 'UTC', hosted: false, maintenance: true, unknown: '-' });
    const seen = async () => { const d = await summary(); return [d.settledCount, d.inCheck.count, d.inCheck.rows.map((r) => r.serial ?? '-').toSorted()]; };
    assert.deepEqual(await seen(), [1, 5, ['-', 'AWAY', 'NONE', 'PLAIN', 'SHELF']]);
    const { settledCount: _, inCheck: __, activity: ___, ...rest } = await summary();
    assert.equal(rest.inCheckCount, 7, 'the figure at the top has all of them');
    // The condition is taken away, or its location: it needs work again
    await s.book((c) => editCondition(c, idOf(s, 'Broken'), 'Broken', null));
    assert.deepEqual((await seen()).slice(0, 2), [0, 6]);
    const { settledCount: _a, inCheck: _b, activity: _c, ...same } = await summary();
    assert.deepEqual(same, rest, 'nothing else depends on it');
    await s.book((c) => editCondition(c, idOf(s, 'Broken'), 'Broken', other));
    assert.deepEqual(await seen(), [1, 5, ['-', 'HOME', 'NONE', 'PLAIN', 'SHELF']]);
    await s.book((c) => setCondition(c, { id: made['AWAY']!, conditionId: null }));
    assert.deepEqual((await seen()).slice(0, 2), [0, 6]);
});

books('the button for a piece that was on the shelf, pressed after the piece went somewhere else: no loan, check or installation ends unsaid', async (s) => {
    const shelf = s.shelf('Shelf B'), before = s.shelf('Shelf C'), drill = s.drill(), [a, pc] = [s.add(drill, 'A'), s.add(s.drill('PC'), 'PC-1')];
    // What the button asks for, by the card as it was: put-offer.test.mjs
    const intoCheck = () => s.move(list([row(drill, 1, { unitId: a, recordId: 0 })], { locationId: s.returns, check: true }));
    const ontoShelf = () => s.book((c) => moveUnit(c, drill, a, shelf));
    const open = () => rows(s.file, 'SELECT Id FROM CheckoutRecords WHERE UnitId = ? AND CheckedInAt IS NULL', a).map((r) => r['Id']);
    const away: [string, () => Promise<unknown>, string][] = [
        ['handed out', () => s.out(drill, a, { by: 'Anna' }), 'S/N A is already checked out to Anna.'],
        ['in check', () => intoCheck(), 'S/N A is in check. Release it first.'],
        ['installed', () => s.move(list([row(drill, 1, { unitId: a })], { intoUnitId: pc })), 'S/N A is installed in PC (S/N PC-1). Take it out first.'],
    ];
    for (const [what, go, text] of away) {
        await go();
        const record = open();
        assert.equal(record.length, 1, what);
        await s.refuses(intoCheck, text);
        await ontoShelf();
        assert.deepEqual([open(), s.unit(a)['LocationId']], [record, shelf], `${what}: only its usual place is another one`);
        await s.back(Number(record[0]));
        await s.book((c) => moveUnit(c, drill, a, before));
    }
    // Still there: both do what the button says
    await ontoShelf();
    assert.deepEqual([open(), s.unit(a)['LocationId']], [[], shelf]);
    await intoCheck();
    assert.equal(open().length, 1);
});

test('the settings: the choice of the location in both windows, the line in the list, and what a form may say', async (t) => {
    const s = settingsApp(t), page = async (tab = 'conditions', lang = 'en'): Promise<string> => (await s.ask(`?tab=${tab}`, { lang })).text();
    const post = async (handler: string, form: Record<string, string>): Promise<string | null> => {
        const to = new URL((await s.ask(`?handler=${handler}`, { form, roles: 'Manager' })).headers.get('location') ?? '/none', 'http://node').searchParams;
        return to.get('success') ?? to.get('error');
    };
    const stands = (): unknown[] => rows(s.file, 'SELECT Name, LocationId FROM Conditions ORDER BY Id').map((r) => [r['Name'], r['LocationId']]);
    sql(s.file, 'DELETE FROM Locations');
    sql(s.file, "INSERT INTO Locations (Id, Name) VALUES (501, 'Shelf <b>'), (502, 'Bench')");
    sql(s.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (502)');
    assert.equal(await post('AddCondition', { name: 'Broken', location: '502' }), "Condition 'Broken' created.");
    assert.equal(await post('AddCondition', { name: 'Loan only', location: '' }), "Condition 'Loan only' created.");
    assert.equal(await post('AddCondition', { name: 'Test device' }), "Condition 'Test device' created.");
    for (const location of ['999', 'x', '0']) assert.equal(await post('AddCondition', { name: 'New', location }), GONE, location);
    assert.deepEqual(stands(), [['Broken', 502], ['Loan only', null], ['Test device', null]]);
    const text = await page(), id = Number(rows(s.file, "SELECT Id FROM Conditions WHERE Name = 'Broken'")[0]!['Id']);
    assert.equal(text.match(/<option value="501">Shelf &lt;b&gt;<\/option>/g)?.length, 2, 'in both windows, without markup from the name');
    assert.equal(text.match(/<option value="502">Bench \(Check place\)<\/option>/g)?.length, 2);
    assert.match(text, /data-name="Broken" data-color="" data-place="502" title="Edit"/);
    assert.match(text, /data-name="Loan only" data-color="" data-place="" title="Edit"/);
    assert.match(text, /<small>Standard location: Bench \(Check place\)<\/small>/);
    assert.equal(text.match(/<small>Standard location:/g)?.length, 1, 'only where there is one');
    assert.match(await page('conditions', 'de'), /<small>Standard-Lagerort: Bench \(Prüfplatz\)<\/small>/);
    // Without the field it stays, as with a page that was open before the update; an empty choice is none
    assert.equal(await post('EditCondition', { conditionId: String(id), name: 'Defective' }), 'Condition updated.');
    assert.deepEqual(stands()[0], ['Defective', 502]);
    for (const location of ['999', 'x']) assert.equal(await post('EditCondition', { conditionId: String(id), name: 'Other', location }), GONE, location);
    assert.equal(await post('EditCondition', { conditionId: String(id), name: 'Defective', location: '501' }), 'Condition updated.');
    // The tab of the locations asks with the names, and the form says how many it knows
    assert.match(await page('locations'), /data-conditions="&#39;Defective&#39;"[^]*?name="conditions" value="1"/);
    assert.match((await post('DeleteLocation', { id: '501', items: '0' }))!, /^Location 'Shelf <b>' was not removed\. The conditions/);
    assert.match((await post('DeleteLocation', { id: '501', items: '0', conditions: '1' }))!, /removed|deleted/);
    assert.deepEqual(stands()[0], ['Defective', null]);
    assert.doesNotMatch(await page('locations'), /data-conditions|name="conditions"/, 'and none is asked about then');
});
