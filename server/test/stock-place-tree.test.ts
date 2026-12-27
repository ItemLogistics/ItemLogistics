// Which location is in which (src/stock/place-tree.ts, #23): what is above and in each one, also in a file somebody changed by
// hand, and how many items a location holds with everything in it.
// Runs on both databases: the plan of the query is asked of SQLite
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { all, type Db } from '../src/db/db.ts';
import type { Json } from '../src/lib/dotnet-json.ts';
import { scanned } from '../src/stock/list.ts';
import { locationLabel } from '../src/stock/location-label.ts';
import { locationRows, setCheckPlace } from '../src/stock/locations.ts';
import { boxCounts, boxesIn, itemsWithin, locationIn, namesInside, placesAbove, placeText, within } from '../src/stock/place-tree.ts';
import { onlySqlite, openDb } from './any-db.ts';
import { list, row, scans } from './scan-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';
import { NOW_TEXT, rows, sql, watched } from './stock-helpers.ts';
import { addUnit } from './stock-read-helpers.ts';

function tree(t: TestContext) {
    const s = scans(t);
    sql(s.file, 'DELETE FROM InventoryItems');
    sql(s.file, 'DELETE FROM Locations');
    const read = <T>(body: (db: Db) => T): T => {
        const db = openDb(s.file, { readOnly: true });
        try {
            return body(db);
        } finally {
            db.close();
        }
    };
    return {
        ...s, read,
        put: (id: number, parent: number | null): void => sql(s.file, 'UPDATE Locations SET ParentId = ? WHERE Id = ?', parent, id),
        above: (): Record<string, string[]> => read((db) => Object.fromEntries([...placesAbove(db)].map(([name, places]) => [name, places.map((p) => p.name)]))),
        inside: (id: number): number[] => read((db) => [...within(db, id)]).sort((a, b) => a - b),
        boxes: (id: number): string[] => read((db) => boxesIn(db, id).map((p) => p.name)),
        items: (id: number): number => read((db) => itemsWithin(db, id)),
        /** How many items the card of a location lists. */
        card: (id: number): number => read((db) => (scanned(db, locationLabel(id), true) as { location: { contents: Json[] } }).location.contents.length),
    };
}

test('no location in another one: nothing is above, and it costs one small query', (t) => {
    const s = tree(t), shelf = s.shelf('Shelf A');
    s.read((db) => {
        const w = watched(db);
        assert.equal(placesAbove(w.db).size, 0);
        assert.equal(w.statements.length, 1);
    });
    assert.deepEqual([s.inside(shelf), s.boxes(shelf), s.items(shelf)], [[shelf], [], 0]);
    assert.equal(s.read(boxCounts).size, 0);
    assert.deepEqual(s.read((db) => locationRows(db, 'en').map((l) => [l.name, l.above, l.boxes])), [['Shelf A', [], 0]]);
});

test('three levels: the nearest place first, everything below, the boxes by name', (t) => {
    const s = tree(t), [shelf, box, small, other] = ['Shelf A', 'Box 7', 'box 3', 'Shelf B'].map(s.shelf) as [number, number, number, number];
    s.put(box, shelf);
    s.put(small, box);
    assert.deepEqual(s.above(), { 'Box 7': ['Shelf A'], 'box 3': ['Box 7', 'Shelf A'] });
    assert.deepEqual([shelf, box, small, other].map(s.inside), [[shelf, box, small], [box, small], [small], [other]]);
    assert.deepEqual([shelf, box, small].map(s.boxes), [['Box 7'], ['box 3'], []]);
    s.put(small, shelf);
    assert.deepEqual(s.boxes(shelf), ['box 3', 'Box 7'], 'whatever the case: in the order of the bytes Box 7 is first');
    assert.deepEqual(s.read((db) => locationRows(db, 'en').map((l) => [l.name, l.above.map((p) => p.id), l.boxes])),
        [['box 3', [shelf], 0], ['Box 7', [shelf], 0], ['Shelf A', [], 2], ['Shelf B', [], 0]]);
});

test('the text of a place: every level, the outermost last, a name as it is', () => {
    const [en, de] = [repositoryTexts().translator('en'), repositoryTexts().translator('de')], place = (name: string, id = 1) => ({ id, name });
    assert.equal(placeText(en, 'Shelf A', []), 'Shelf A');
    assert.equal(placeText(en, 'Box 7', [place('Shelf A')]), 'Box 7, on Shelf A');
    assert.equal(placeText(en, 'Box 3', [place('Box 7'), place('Shelf A')]), 'Box 3, on Box 7, on Shelf A');
    assert.equal(placeText(de, 'Kiste 3', [place('Kiste 7'), place('Regal A')]), 'Kiste 3, in Kiste 7, in Regal A');
    assert.equal(placeText(en, '{1}', [place('{0} <b>')]), '{1}, on {0} <b>');
    const above = new Map([['Box 7', [place('Shelf A')]]]);
    assert.deepEqual([locationIn(above, 'Box 7'), locationIn(above, 'Shelf A'), locationIn(above, null)], [{ locationIn: ['Shelf A'] }, {}, {}]);
});

test('a place that is gone counts as none, for the location and for what is in it', (t) => {
    const s = tree(t), box = s.shelf('Box 7'), small = s.shelf('Box 3');
    sql(s.file, 'UPDATE Locations SET ParentId = 999 WHERE Id = ?', box);
    s.put(small, box);
    assert.deepEqual(s.above(), { 'Box 3': ['Box 7'] });
    assert.deepEqual([s.inside(box), s.inside(small)], [[box, small], [small]]);
});

test('a circle written by hand ends: over one, two and three locations', (t) => {
    const s = tree(t), [a, b, c] = ['A', 'B', 'C'].map(s.shelf) as [number, number, number];
    s.drill('Drill', 1, 'A');
    s.put(a, a);
    assert.deepEqual([s.above(), s.inside(a), s.boxes(a), s.items(a), s.read(boxCounts).size], [{}, [a], [], 1, 0]);
    s.put(a, b);
    s.put(b, a);
    assert.deepEqual([s.above(), s.inside(a), s.items(b)], [{ A: ['B'], B: ['A'] }, [a, b], 1]);
    s.put(b, c);
    s.put(c, a);
    assert.deepEqual([s.above(), s.inside(c), s.items(c)], [{ A: ['B', 'C'], B: ['C', 'A'], C: ['A', 'B'] }, [a, b, c], 1]);
    // One that leads into a circle
    const d = s.shelf('D');
    s.put(d, a);
    assert.deepEqual(s.above()['D'], ['A', 'B', 'C']);
});

test('the items a location holds: by their place, by the shelf of a piece and in check, each once, at any depth', async (t) => {
    const s = tree(t), [shelf, box, returns, bench] = ['Shelf A', 'Box 7', 'Returns', 'Bench'].map(s.shelf) as [number, number, number, number];
    await s.book((c) => setCheckPlace(c, returns, true, null));
    const both = s.drill('Drill', 5, 'Box 7'), piece = s.drill('Saw', 3, 'Bench'), held = s.drill('Lamp', 4, 'Bench');
    addUnit(s.file, both, 'D1', { LocationId: shelf });
    addUnit(s.file, piece, 'S1', { LocationId: box });
    addUnit(s.file, piece, 'S2', { LocationId: box });
    // Neither a removed piece nor the piece of an item that is a consumable now
    addUnit(s.file, held, 'L1', { LocationId: box, RetiredAt: NOW_TEXT });
    addUnit(s.file, s.consumable('Screws', 9), 'X', { LocationId: box });
    await s.move(list([row(held, 2), row(both, 1)], { locationId: returns }));
    const all = [shelf, box, returns, bench];
    assert.deepEqual(all.map(s.items), [1, 2, 2, 2]);
    assert.deepEqual(all.map(s.card), [1, 2, 2, 2], 'the card of a location without others in it lists as many');
    s.put(box, shelf);
    s.put(returns, box);
    assert.deepEqual(all.map(s.items), [3, 3, 2, 2]);
    // What has come back is in check no more
    sql(s.file, 'UPDATE CheckoutRecords SET CheckedInAt = ?', NOW_TEXT);
    assert.deepEqual([s.items(returns), s.card(returns), s.items(shelf)], [0, 0, 2]);
});

test('the items a location holds are counted from the few locations: neither every piece nor every record is read', onlySqlite('it reads the plan SQLite makes'), (t) => {
    const s = tree(t), shelf = s.shelf('Shelf A');
    s.read((db) => {
        const w = watched(db);
        itemsWithin(w.db, shelf);
        assert.equal(w.statements.length, 1);
        const plan = all(db, `EXPLAIN QUERY PLAN ${w.statements[0]}`, shelf).map((r) => String(r['detail']));
        for (const table of ['l', 'u', 'm', 'r'])
            assert.ok(plan.some((step) => step.startsWith(`SEARCH ${table} USING `)) && !plan.some((step) => step.startsWith(`SCAN ${table}`) || step.startsWith(`SEARCH ${table} USING AUTOMATIC`)), `${table}: ${plan.join('; ')}`);
    });
});

test('a check place that is still the usual place of an item, as an older release can have left it: neither the card nor the number has it', (t) => {
    const s = tree(t), returns = s.shelf('Returns');
    addUnit(s.file, s.drill('Drill', 2, 'Returns'), 'D1');
    addUnit(s.file, s.drill('Saw', 2, null), 'S1', { LocationId: returns });
    assert.deepEqual([s.items(returns), s.card(returns)], [2, 2]);
    sql(s.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (?)', returns);
    assert.deepEqual([s.items(returns), s.card(returns)], [0, 0]);
    assert.equal(rows(s.file, 'SELECT * FROM CheckRecords').length, 0);
});

test('the names of the places inside one that fits: at any depth, not the one itself, each once', (t) => {
    const s = tree(t), [shelf, box, small, other] = [s.shelf('Shelf A'), s.shelf('Box 7'), s.shelf('Box 3'), s.shelf('Shelf B')];
    const inside = (part: string): string[] => s.read((db) => namesInside(placesAbove(db), (name) => name.includes(part))).sort();
    assert.deepEqual(inside('Shelf A'), []);
    s.put(small, box); s.put(box, shelf);
    assert.deepEqual([inside('Shelf A'), inside('Box 7'), inside('Box 3'), inside('Shelf B'), inside('')], [['Box 3', 'Box 7'], ['Box 3'], [], [], ['Box 3', 'Box 7']]);
    s.put(box, other);
    assert.deepEqual([inside('Shelf A'), inside('Shelf B')], [[], ['Box 3', 'Box 7']]);
});
