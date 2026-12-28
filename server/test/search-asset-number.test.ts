// A scan and the search find a piece by its additional number (#457) while that module is on: beside everything the code stands for
// otherwise, each piece once, and only as it was scanned; with the module off every answer is as without the number. The full-text index
// follows each change of the number and the switch of the module, and is each time what a new one would be.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SERVER } from '../src/audit/who.ts';
import { all } from '../src/db/db.ts';
import { resetSearch } from '../src/db/search-index.ts';
import { rowIdOf } from '../src/db/search-names.ts';
import { serialNumbers } from '../src/stock/units.ts';
import { setAssetNumber } from '../src/stock/asset-number.ts';
import { locationLabel } from '../src/stock/location-label.ts';
import { bookStock, type StockChange } from '../src/stock/change.ts';
import { deleteItem } from '../src/stock/item-delete.ts';
import { firstItems, matchingIds, scanned, searchItems } from '../src/stock/list.ts';
import { addSerial, removeSerial, renameSerial } from '../src/stock/unit-edit.ts';
import { openDb, type At } from './any-db.ts';
import { indexState } from './db-helpers.ts';
import { PLACES, ready, searchDb } from './search-helpers.ts';
import { setting } from './step7-helpers.ts';
import { ALEX, english, rows, sql } from './stock-helpers.ts';
import { books, type Pieces } from './unit-helpers.ts';

const KEY = 'module.asset-number.enabled';
const turn = (s: Pieces, on: boolean): void => {
    sql(s.file, 'DELETE FROM AppSettings WHERE Key = ?', KEY);
    setting(s.file, KEY, String(on));
};
interface Answer { readonly items: readonly { readonly id: number; readonly unit?: { readonly serialNumber: string; readonly assetNumber?: string | null } }[]; readonly machines?: readonly unknown[]; readonly client: unknown; readonly location: unknown }
/** What a scan finds: the item, or the item with the piece. */
const hits = (s: Pieces, code: string): unknown[] => (s.read((db) => scanned(db, code, true)) as unknown as Answer).items.map(({ id, unit }) => (unit === undefined ? id : [id, unit.serialNumber]));

books('a scan finds the piece, whatever the case; the module off: every answer as if there were no numbers', async (s) => {
    const drill = s.reusable('Drill', 3), a = s.add(drill, 'SN-A', { AssetNumber: 'Inv-1', AssetKey: 'INV-1' });
    s.add(drill, 'SN-B');
    const codes = ['inv-1', ' INV-1 ', 'SN-A', 'SN-B'], answers = (): string => JSON.stringify(s.read((db) => [...codes, 'Inv'].map((code) => [scanned(db, code, true), searchItems(db, code), firstItems(db, code, 5)])));
    const off = answers();
    assert.deepEqual(codes.map((code) => hits(s, code)), [[], [], [[drill, 'SN-A']], [[drill, 'SN-B']]]);
    assert.doesNotMatch(off, /asset|inv-1/i);
    turn(s, true);
    assert.deepEqual(codes.map((code) => hits(s, code)), [[[drill, 'SN-A']], [[drill, 'SN-A']], [[drill, 'SN-A']], [[drill, 'SN-B']]]);
    const numbers = (code: string): unknown => (s.read((db) => scanned(db, code, false)) as unknown as Answer).items[0]!.unit;
    assert.deepEqual([numbers('SN-A'), numbers('SN-B')], [{ id: a, serialNumber: 'SN-A', assetNumber: 'Inv-1' }, { id: a + 1, serialNumber: 'SN-B', assetNumber: null }]);
    turn(s, false);
    assert.equal(answers(), off);
    s.fresh();
    sql(s.file, 'UPDATE ItemUnits SET AssetNumber = NULL, AssetKey = NULL');
    assert.equal(answers(), off, 'and as in a database without a number');
});

books('a code with several hits: SKU, serial number and additional number, each there and each piece once', async (s) => {
    turn(s, true);
    const item = (name: string, sku: string | null = null): number => { const id = s.reusable(name, 5); sql(s.file, 'UPDATE InventoryItems SET SKU = ? WHERE Id = ?', sku, id); return id; };
    const bySku = item('By SKU', 'CODE'), bySerial = item('By serial'), byAsset = item('By asset');
    s.add(bySerial, 'CODE');
    s.add(byAsset, 'SN-1', { AssetNumber: 'code', AssetKey: 'CODE' });
    assert.deepEqual(hits(s, 'Code'), [bySku, [bySerial, 'CODE'], [byAsset, 'SN-1']]);
    // The same item in all three ways: itself, and the piece the code is the number of
    const twice = item('Twice', 'TWO');
    s.add(twice, 'SN-2', { AssetNumber: 'TWO', AssetKey: 'TWO' });
    assert.deepEqual(hits(s, 'TWO'), [twice, [twice, 'SN-2']]);
    // Both numbers of one piece are the same, and two pieces of one item
    const same = item('Same');
    s.add(same, 'ONE', { AssetNumber: 'one', AssetKey: 'ONE' });
    s.add(same, 'SN-3', { AssetNumber: 'SN-4', AssetKey: 'SN-4' });
    s.add(same, 'SN-4');
    assert.deepEqual([hits(s, 'ONE'), hits(s, 'SN-4')], [[[same, 'ONE']], [[same, 'SN-4'], [same, 'SN-3']]]);
    // The label of a location and the number of a client stay what they are
    const shelf = s.shelf('Shelf'), label = locationLabel(shelf);
    sql(s.file, "INSERT INTO Clients (Id, Number, FirstName, CreatedAt, UpdatedAt) VALUES (90, 'C-90', 'Ada', 'x', 'x')");
    for (const code of [label, 'C-90']) {
        const before = s.read((db) => scanned(db, code, true)) as unknown as Answer;
        assert.ok(before.location !== null || before.client !== null);
        s.add(same, `for ${code}`, { AssetNumber: code, AssetKey: code });
        const { items, ...rest } = s.read((db) => scanned(db, code, true)) as unknown as Answer, { items: none, ...was } = before;
        assert.deepEqual([rest, none, items.map((i) => i.unit?.serialNumber)], [was, [], [`for ${code}`]]);
    }
});

books('a product number is found in its other form as a SKU and a serial number, but not as an additional number, which hides none of them', async (s) => {
    turn(s, true);
    const upc = '036000291452', ean = `0${upc}`, drill = s.reusable('Drill', 3), other = s.reusable('Other', 3);
    s.add(drill, 'SN-1', { AssetNumber: upc, AssetKey: upc });
    assert.deepEqual([hits(s, upc), hits(s, ean)], [[[drill, 'SN-1']], []]);
    sql(s.file, 'UPDATE InventoryItems SET SKU = ? WHERE Id = ?', ean, other);
    assert.deepEqual([hits(s, upc), hits(s, ean)], [[other, [drill, 'SN-1']], [other]]);
    turn(s, false);
    assert.deepEqual([hits(s, upc), hits(s, ean)], [[other], [other]]);
});

books('a removed piece is found as by its serial number: only when the code stands for nothing else', async (s) => {
    turn(s, true);
    const drill = s.reusable('Drill', 3), saw = s.reusable('Saw', 3), a = s.add(drill, 'SN-A', { AssetNumber: 'INV-1', AssetKey: 'INV-1' });
    for (const gone of [false, true]) {
        await s.book((c) => removeSerial(c, a, gone));
        assert.deepEqual([hits(s, 'INV-1'), hits(s, 'SN-A')], [[[drill, 'SN-A']], [[drill, 'SN-A']]]);
        s.add(saw, `INV-1`);
        assert.deepEqual(hits(s, 'INV-1'), [[saw, 'INV-1']]);
        // One that is there hides a removed serial number in the same way
        const c = s.add(saw, 'SN-C', { AssetNumber: 'SN-A', AssetKey: 'SN-A' });
        assert.deepEqual(hits(s, 'SN-A'), [[saw, 'SN-C']]);
        sql(s.file, 'DELETE FROM ItemUnits WHERE Id IN (?, ?)', c, c - 1);
        await s.book((k) => addSerial(k, { itemId: drill, serialNumber: 'SN-A', raise: true }));
    }
    assert.deepEqual(hits(s, 'INV-1'), [[drill, 'SN-A']]);
});

books('a removed piece with the code as its number stands beside those that had it as their serial number, each once', async (s) => {
    turn(s, true);
    const drill = s.reusable('Drill', 3), saw = s.reusable('Saw', 3), gone = { RetiredAt: '2026-01-01 00:00:00' };
    s.add(saw, 'INV-1', gone);
    s.add(drill, 'SN-A', { AssetNumber: 'INV-1', AssetKey: 'INV-1', LeftStock: 1, ...gone });
    assert.deepEqual(hits(s, 'inv-1'), [[saw, 'INV-1'], [drill, 'SN-A']]);
    s.add(saw, 'SAME', { AssetNumber: 'same', AssetKey: 'SAME', ...gone });
    assert.deepEqual(hits(s, 'SAME'), [[saw, 'SAME']]);
    // One that is there hides both, also when it has the other form of the code
    const upc = '036000291452';
    s.add(drill, 'SN-B', { AssetNumber: upc, AssetKey: upc, ...gone });
    assert.deepEqual(hits(s, upc), [[drill, 'SN-B']]);
    s.add(saw, `0${upc}`);
    assert.deepEqual(hits(s, upc), [[saw, `0${upc}`]]);
    turn(s, false);
    assert.deepEqual([hits(s, 'inv-1'), hits(s, 'SAME')], [[[saw, 'INV-1']], [[saw, 'SAME']]]);
});

books('the number of a client, the label of a location or the machine of a client: a removed piece with the same number is not shown', async (s) => {
    turn(s, true);
    const drill = s.reusable('Drill', 3), label = locationLabel(s.shelf('Shelf'));
    sql(s.file, "INSERT INTO Clients (Id, Number, FirstName, CreatedAt, UpdatedAt) VALUES (90, 'C-90', 'Ada', 'x', 'x')");
    sql(s.file, "INSERT INTO ClientMachines (Id, ClientId, Name, Number, NumberKey, CreatedAt) VALUES (91, 90, 'Laptop', 'M-91', 'M-91', 'x')");
    const answer = (code: string): string => JSON.stringify(s.read((db) => scanned(db, code, true)));
    for (const [code, what] of [['C-90', 'client'], [label, 'location'], ['M-91', 'machines']] as const) {
        const before = answer(code);
        assert.ok((JSON.parse(before) as Answer)[what], code);
        const id = s.add(drill, `for ${code}`, { AssetNumber: code, AssetKey: code, RetiredAt: '2026-01-01 00:00:00' });
        assert.equal(answer(code), before, code);
        // One that is there is shown beside it
        sql(s.file, 'UPDATE ItemUnits SET RetiredAt = NULL WHERE Id = ?', id);
        assert.deepEqual(hits(s, code), [[drill, `for ${code}`]]);
    }
});

/** What the index of the items holds. */
const holds = (file: At): unknown => {
    const db = openDb(file, { readOnly: true, timeoutMs: 10_000 });
    try { return all(db, `SELECT ${rowIdOf(db)} AS "Id", * FROM SearchItems ORDER BY 1`); } finally { db.close(); }
};

test('the full-text search follows every change of the number and the switch of the module, and the index is what a new one is', async (t) => {
    const { file, db, found, best, set } = await searchDb(t);
    const book = <T>(body: (c: StockChange) => T): Promise<T> => bookStock(db, ALEX, english, Date.now, body, { request: null, batch: false });
    const right = async (what: string, wanted: readonly number[], text = 'quagga'): Promise<void> => {
        assert.equal(indexState(file).queue, 0, what);
        assert.deepEqual([found(text), best(text)], [wanted, wanted], what);
        const kept = holds(file);
        await db.write(SERVER, resetSearch);
        await ready(file);
        assert.deepEqual(kept, holds(file), what);
    };
    const id = Number(rows(file, "SELECT Id FROM ItemUnits WHERE SerialNumber = 'ZEBRASERIAL-1'")[0]!['Id']), item = PLACES.serial;
    await set('asset-number.enabled', true);
    await ready(file);
    await right('no number yet', []);
    await book((c) => setAssetNumber(c, { id, number: 'QUAGGA-77' }));
    await right('entered', [item]);
    await book((c) => setAssetNumber(c, { id, number: 'OKAPI-77' }));
    await right('changed: the old one', []);
    await right('changed: the new one', [item], 'okapi-77');
    await right('and the serial number still', [item], 'zebraserial');
    await book((c) => renameSerial(c, { id, serialNumber: 'RENAMED-1' }));
    await right('with another serial number', [item], 'okapi');
    await set('asset-number.enabled', false);
    await ready(file);
    await right('the module off', [], 'okapi');
    await right('the module off: the serial number', [item], 'renamed');
    await set('asset-number.enabled', true);
    await ready(file);
    await right('on again: it was kept', [item], 'okapi');
    await book((c) => removeSerial(c, id, false));
    await right('the serial number removed', [], 'okapi');
    await book((c) => addSerial(c, { itemId: item, serialNumber: 'RENAMED-1' }));
    await right('and entered again', [item], 'okapi');
    await book((c) => setAssetNumber(c, { id, number: '' }));
    await right('cleared', [], 'okapi');
    await book((c) => setAssetNumber(c, { id, number: 'QUAGGA-77' }));
    await book((c) => deleteItem(c, item));
    await right('the item deleted', []);
});

books('without the full-text search: the fields that look for an item find it by a part of the number, only while the module is on', async (s) => {
    const drill = s.reusable('Drill', 3), saw = s.reusable('Saw', 3), a = s.add(drill, 'SN-A', { AssetNumber: 'Ünit_7%', AssetKey: 'ÜNIT_7%' });
    s.add(saw, 'SN-B');
    const find = async (text: string): Promise<unknown[]> => [
        s.read((db) => searchItems(db, text)).map((r) => (r as unknown as { id: number }).id), s.read((db) => firstItems(db, text, 5)).map((r) => (r as unknown as { id: number }).id),
        [...(await matching(text)).ids], ...[...(await numbers()).values()],
    ];
    const reading = async <T>(body: (db: Parameters<typeof matchingIds>[0]) => Promise<T>): Promise<T> => { const db = openDb(s.file, { readOnly: true }); try { return await body(db); } finally { db.close(); } };
    const matching = (text: string) => reading((db) => matchingIds(db, text)), numbers = (assets = false) => reading((db) => serialNumbers(db, assets));
    assert.deepEqual(await find('t_7%'), [[], [], [], ['SN-A'], ['SN-B']]);
    turn(s, true);
    assert.deepEqual((await find('t_7%')).slice(0, 3), [[drill], [drill], [drill]]);
    assert.deepEqual((await find('tx7')).slice(0, 3), [[], [], []], 'a sign is no wildcard');
    assert.deepEqual([...await numbers(true)], [[drill, ['SN-A', 'Ünit_7%']], [saw, ['SN-B']]]);
    await s.book((c) => removeSerial(c, a, true));
    assert.deepEqual((await find('t_7%')).slice(0, 3), [[], [], []], 'a piece that is gone, as by its serial number');
});
