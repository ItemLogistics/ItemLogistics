// The cost module in Node (src/modules/cost, #65 step 7e): the item's cost read and saved as the .NET handlers did it
// (EF's decimal text, only the changed columns written), the body bound before the module check, the 404 for an item
// that is not there (#65 decision 31), and the valuation with System.Decimal's digits; the roles the .NET app forwards.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Db } from '../src/db/sqlite.ts';
import type { DbAccess } from '../src/lib/db-access.ts';
import { costOf, Valuation, type Cost, type Item } from '../src/modules/cost/valuation.ts';
import { parseDecimal } from '../src/lib/decimal.ts';
import { write } from './signin-helpers.ts';
import { addItem, answer, DAY, JSON_TYPE, NOW, rows, setting, sql, stepApp, stepDb } from './step7-helpers.ts';

const costs = (file: string) => rows(file, 'SELECT InventoryItemId, UnitCost, PurchaseDate, UsefulLifeMonths, UpdatedAt FROM ItemCosts ORDER BY Id');
const INVALID = JSON.stringify({ error: 'The request is not valid.' });
const REUSABLE = 1;

/** The valuation of items (in Id order) and their costs, written in one slice. */
async function valuationText(items: readonly Item[], costs: ReadonlyMap<number, Cost>, uncategorized: string): Promise<string> {
    const v = new Valuation(new Date(NOW), '$', uncategorized);
    for (const item of items) {
        const cost = costs.get(item.id);
        if (cost !== undefined) v.add(item, cost);
    }
    return v.text(Number.MAX_SAFE_INTEGER);
}

test('the roles: the item\'s cost for any signed-in visitor, the save and the valuation for Admin and Manager', async (t) => {
    const file = stepDb(t, 'cost');
    const item = addItem(file, 'Drill');
    const { call } = stepApp(file);
    const routes: [string, 'GET' | 'POST', string[]][] = [[`/api/cost/item/${item}`, 'GET', ['', 'Viewer', 'Staff']],
        [`/api/cost/item/${item}`, 'POST', ['Admin', 'Manager']], ['/api/cost/valuation', 'GET', ['Admin', 'Manager']]];
    for (const [path, method, allowed] of routes) {
        const body = { unitCost: 1 };
        for (const roles of ['', 'Staff', 'Viewer', 'admin'].filter((r) => !allowed.includes(r) && allowed.length === 2))
            assert.deepEqual(await answer(await call(path, { method, body, roles })), [403, null, ''], `${method} ${path} ${roles}`);
        for (const roles of allowed) assert.equal((await call(path, { method, body, roles })).status, 200, `${method} ${path} ${roles}`);
        assert.deepEqual(await answer(await call(path, { method, body, roles: null })), [403, null, '']);
        assert.equal((await call(path, { method, body, key: null })).status, 401);
        assert.equal((await stepApp(null).call(path, { method, body })).status, 503);
    }
});

test('module off: 404 without a body; the save binds its body first, so a body that does not bind answers 400', async (t) => {
    const file = stepDb(t, 'cost', false);
    const item = addItem(file, 'Drill');
    const { call } = stepApp(file);
    assert.deepEqual(await answer(await call(`/api/cost/item/${item}`)), [404, null, '']);
    assert.deepEqual(await answer(await call('/api/cost/valuation')), [404, null, '']);
    assert.deepEqual(await answer(await call(`/api/cost/item/${item}`, { method: 'POST', body: { unitCost: 1 } })), [404, null, '']);
    for (const body of ['{', { unitCost: 'abc' }, { usefulLifeMonths: 1.5 }, { purchaseDate: 3 }])
        assert.deepEqual(await answer(await call(`/api/cost/item/${item}`, { method: 'POST', body })), [400, JSON_TYPE, INVALID], JSON.stringify(body));
    assert.deepEqual(costs(file), []);
});

test('module on: a body that does not bind answers 400 "The request is not valid." in the visitor\'s language (#80)', async (t) => {
    const file = stepDb(t, 'cost');
    const item = addItem(file, 'Drill');
    const { call } = stepApp(file);
    for (const body of ['{', '[]', { unitCost: 'cheap' }, { unitCost: 1, usefulLifeMonths: 1.5 }, { unitCost: 1, purchaseDate: 3 }]) {
        assert.deepEqual(await answer(await call(`/api/cost/item/${item}`, { method: 'POST', body })), [400, JSON_TYPE, INVALID], JSON.stringify(body));
        const de = await call(`/api/cost/item/${item}`, { method: 'POST', body, culture: 'de' });
        // As .NET writes JSON: ü escaped
        assert.deepEqual(await answer(de), [400, JSON_TYPE, '{"error":"Die Anfrage ist ungültig."}'], JSON.stringify(body));
    }
    assert.deepEqual(costs(file), []);
});

test('the save: EF\'s decimal text, the date as DateInput reads it, 0 for no unit cost; a negative one or no item: refused', async (t) => {
    const file = stepDb(t, 'cost');
    const [a, b, c] = ['A', 'B', 'C'].map((name) => addItem(file, name));
    const { call } = stepApp(file);
    const save = (item: number, body: unknown, culture = 'en') => call(`/api/cost/item/${item}`, { method: 'POST', body, culture });
    assert.deepEqual(await answer(await save(a!, { unitCost: 2.50, purchaseDate: '2026-03-05', usefulLifeMonths: 24 })), [200, JSON_TYPE, '{"success":true}']);
    assert.deepEqual(await answer(await save(b!, '{"unitCost":3.000,"purchaseDate":"soon"}')), [200, JSON_TYPE, '{"success":true}']);
    assert.deepEqual(await answer(await save(c!, {})), [200, JSON_TYPE, '{"success":true}']);
    assert.deepEqual(costs(file), [
        { InventoryItemId: a, UnitCost: '2.5', PurchaseDate: '2026-03-05', UsefulLifeMonths: 24, UpdatedAt: '2026-12-15 12:00:00' },
        { InventoryItemId: b, UnitCost: '3.0', PurchaseDate: null, UsefulLifeMonths: null, UpdatedAt: '2026-12-15 12:00:00' },
        { InventoryItemId: c, UnitCost: '0.0', PurchaseDate: null, UsefulLifeMonths: null, UpdatedAt: '2026-12-15 12:00:00' },
    ]);
    assert.deepEqual(await answer(await save(a!, { unitCost: -0.01 })), [400, JSON_TYPE, '{"error":"Unit cost cannot be negative."}']);
    assert.deepEqual(await (await save(a!, { unitCost: -1 }, 'de')).json(), { error: 'Der Stückpreis darf nicht negativ sein.' });
    assert.deepEqual(await answer(await save(99, { unitCost: 1 })), [404, JSON_TYPE, '{"error":"Item not found."}']);
    assert.deepEqual(await (await save(99, { unitCost: 1 }, 'de')).json(), { error: 'Artikel nicht gefunden.' });
    assert.equal(costs(file).length, 3);
});

test('an update writes the columns that changed, with UpdatedAt; a unit cost equal in value keeps its text', async (t) => {
    const file = stepDb(t, 'cost');
    const item = addItem(file, 'Drill');
    sql(file, "INSERT INTO ItemCosts (InventoryItemId, UnitCost, PurchaseDate, UsefulLifeMonths, UpdatedAt) VALUES (?, '2.50', '2026-01-01', 12, '2026-01-01 00:00:00')", item);
    const { call, time } = stepApp(file);
    const read = async () => answer(await call(`/api/cost/item/${item}`, { roles: 'Viewer' }));
    assert.deepEqual(await read(), [200, JSON_TYPE, `{"inventoryItemId":${item},"unitCost":2.50,"purchaseDate":"2026-01-01","usefulLifeMonths":12}`]);
    time.add(DAY);
    await call(`/api/cost/item/${item}`, { method: 'POST', body: '{"unitCost":2.5,"purchaseDate":"2026-01-01","usefulLifeMonths":12}' });
    assert.deepEqual(costs(file), [{ InventoryItemId: item, UnitCost: '2.50', PurchaseDate: '2026-01-01', UsefulLifeMonths: 12, UpdatedAt: '2026-12-16 12:00:00' }]);
    await call(`/api/cost/item/${item}`, { method: 'POST', body: '{"unitCost":3.750}' });
    assert.deepEqual(costs(file), [{ InventoryItemId: item, UnitCost: '3.75', PurchaseDate: null, UsefulLifeMonths: null, UpdatedAt: '2026-12-16 12:00:00' }]);
    assert.deepEqual(await read(), [200, JSON_TYPE, `{"inventoryItemId":${item},"unitCost":3.75,"purchaseDate":null,"usefulLifeMonths":null}`]);
    // No cost row: 200 without a body; the item is not looked at
    assert.deepEqual(await answer(await call('/api/cost/item/77')), [200, null, '']);
});

test('the valuation: straight-line book values of reusables, categories added up, both lists by value, stable', async (t) => {
    const file = stepDb(t, 'cost');
    sql(file, "INSERT INTO Categories (Id, Name, LocationRequired) VALUES (1, 'Tools', 0)");
    setting(file, 'module.cost.currency', '€');
    const drill = addItem(file, 'Drill', { type: REUSABLE, quantity: 2, category: 1 });
    const tape = addItem(file, 'Tape', { quantity: 3 });
    const saw = addItem(file, 'Saw', { type: REUSABLE, quantity: 1, category: 1 });
    const tie = addItem(file, 'Tie', { quantity: 1 });
    addItem(file, 'No cost', { quantity: 5 });
    const add = (item: number, cost: string, date: string | null, life: number | null) =>
        sql(file, "INSERT INTO ItemCosts (InventoryItemId, UnitCost, PurchaseDate, UsefulLifeMonths, UpdatedAt) VALUES (?, ?, ?, ?, '2026-01-01 00:00:00')", item, cost, date, life);
    add(drill, '100.00', '2026-06-30', 12); // 6 months of 12 at 2026-12-15: half left
    add(tape, '2.0', '2020-01-01', 1); // a consumable: no write-down
    add(saw, '7', '2027-03-01', 12); // bought ahead: clamped to all left
    add(tie, '6.00', null, null);
    const { call } = stepApp(file);
    const res = await call('/api/cost/valuation', { culture: 'de', roles: 'Manager' });
    // Decimal digits as .NET wrote them: 200.00 * 0.5 = 100.000; the share of the saw is clamped to 1 (scale 0); € escaped
    const line = (id: number, name: string, quantity: number, unit: string, value: string, book: string, date: string | null,
        life: number | null, category: string) => `{"id":${id},"name":"${name}","quantity":${quantity},"unitCost":${unit},"lineValue":${value},`
        + `"bookValue":${book},"purchaseDate":${JSON.stringify(date)},"usefulLifeMonths":${life},"category":"${category}"}`;
    assert.deepEqual(await answer(res), [200, JSON_TYPE, '{"currency":"€","totalValue":219.00,"totalBookValue":119.000,"itemsCosted":4,'
        + '"byCategory":[{"category":"Tools","value":207.00},{"category":"Ohne Kategorie","value":12.00}],"items":['
        + [line(drill, 'Drill', 2, '100.00', '200.00', '100.000', '2026-06-30', 12, 'Tools'), line(saw, 'Saw', 1, '7', '7', '7', '2027-03-01', 12, 'Tools'),
            line(tape, 'Tape', 3, '2.0', '6.0', '6.0', '2020-01-01', 1, 'Ohne Kategorie'),
            line(tie, 'Tie', 1, '6.00', '6.00', '6.00', null, null, 'Ohne Kategorie')].join(',') + ']}']);
});

test('the valuation writes names and categories with the relaxed encoder of .NET: ü and < as they are', async (t) => {
    const file = stepDb(t, 'cost');
    sql(file, "INSERT INTO Categories (Id, Name, LocationRequired) VALUES (1, 'Größe <A>', 0)");
    const key = addItem(file, 'Schlüssel <M8>', { quantity: 2, category: 1 });
    sql(file, "INSERT INTO ItemCosts (InventoryItemId, UnitCost, PurchaseDate, UsefulLifeMonths, UpdatedAt) VALUES (?, '1.50', NULL, NULL, '2026-01-01 00:00:00')", key);
    const { call } = stepApp(file);
    assert.deepEqual(await answer(await call('/api/cost/valuation')), [200, JSON_TYPE, '{"currency":"$","totalValue":3.00,'
        + '"totalBookValue":3.00,"itemsCosted":1,"byCategory":[{"category":"Größe <A>","value":3.00}],"items":[{"id":' + key
        + ',"name":"Schlüssel <M8>","quantity":2,"unitCost":1.50,"lineValue":3.00,"bookValue":3.00,"purchaseDate":null,'
        + '"usefulLifeMonths":null,"category":"Größe <A>"}]}']);
});

test('Valuation: ties keep the order of the items, a clamped share is the bound itself', async () => {
    const cost = (text: string, date: string | null = null, life: number | null = null): Cost =>
        ({ unitCost: parseDecimal(text)!, purchaseDate: date, usefulLifeMonths: life });
    const items = [1, 2, 3].map((id) => ({ id, name: `I${id}`, quantity: 1, itemType: REUSABLE, category: id === 2 ? 'B' : 'A' }));
    const costsById = new Map([[1, cost('1.50', '2020-01-01', 12)], [2, cost('1.5')], [3, cost('1.500', '2030-01-01', 12)]]);
    const result = await valuationText(items, costsById, 'none');
    assert.equal(result, '{"currency":"$","totalValue":4.500,"totalBookValue":3.000,"itemsCosted":3,"byCategory":[{"category":"A","value":3.000},'
        + '{"category":"B","value":1.5}],"items":[{"id":1,"name":"I1","quantity":1,"unitCost":1.50,"lineValue":1.50,"bookValue":0.00,'
        + '"purchaseDate":"2020-01-01","usefulLifeMonths":12,"category":"A"},{"id":2,"name":"I2","quantity":1,"unitCost":1.5,"lineValue":1.5,'
        + '"bookValue":1.5,"purchaseDate":null,"usefulLifeMonths":null,"category":"B"},{"id":3,"name":"I3","quantity":1,"unitCost":1.500,'
        + '"lineValue":1.500,"bookValue":1.500,"purchaseDate":"2030-01-01","usefulLifeMonths":12,"category":"A"}]}');
});

test('a valuation over several pages and slices is the one read at once', async (t) => {
    const file = stepDb(t, 'cost');
    sql(file, "INSERT INTO Categories (Id, Name, LocationRequired) VALUES (1, 'Tools', 0)");
    // One transaction: a commit per row would cost a disk sync each on a temp folder that is not in memory
    const statements: [string, ...(string | number | null)[]][] = [['BEGIN']];
    for (let i = 1; i <= 2_100; i++) {
        statements.push([`INSERT INTO InventoryItems (Id, Name, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt,
            UpdatedAt, CreatedByUserId, ItemType, CategoryId) VALUES (?, ?, ?, 0, 0, 0, 0, '2026-01-01', '2026-01-01', 1, ?, ?)`,
        i, `I${i}`, i % 13, i % 2, i % 3 === 0 ? null : 1]);
        // 1,050 cost rows, written in another order than the items, and one for an item that is not there
        if (i % 2 === 0) statements.push(['INSERT INTO ItemCosts (InventoryItemId, UnitCost, PurchaseDate, UsefulLifeMonths, UpdatedAt) VALUES (?, ?, ?, ?, ?)',
            2_101 - i, `${i % 50}.${i % 7}0`, i % 5 === 0 ? null : '2026-01-01', i % 24, '2026-01-01']);
    }
    statements.push(["INSERT INTO ItemCosts (InventoryItemId, UnitCost, UpdatedAt) VALUES (9999, '1', '2026-01-01')"], ['COMMIT']);
    write(file, ...statements);
    const items: Item[] = rows(file, 'SELECT i.Id, i.Name, i.Quantity, i.ItemType, c.Name AS Category FROM InventoryItems i LEFT JOIN Categories c ON c.Id = i.CategoryId ORDER BY i.Id')
        .map((r) => ({ id: Number(r['Id']), name: String(r['Name']), quantity: Number(r['Quantity']), itemType: Number(r['ItemType']),
            category: r['Category'] === null ? null : String(r['Category']) }));
    const costs = new Map(rows(file, 'SELECT * FROM ItemCosts').map((r) => [Number(r['InventoryItemId']), costOf(r)] as const));
    const atOnce = await valuationText(items, costs, 'Uncategorized');
    const { call } = stepApp(file);
    assert.deepEqual(await answer(await call('/api/cost/valuation')), [200, JSON_TYPE, atOnce]);
    const v = new Valuation(new Date(NOW), '$', 'none');
    for (const item of items.slice(0, 5)) v.add(item, costs.get(item.id) ?? costs.get(1)!);
    const whole = await v.text(Number.MAX_SAFE_INTEGER);
    assert.equal(JSON.parse(whole).items.length, 5);
    for (const slice of [1, 2, 5, 500]) assert.equal(await v.text(slice), whole, String(slice));
});

// SQLite keeps an Id of 0 or below when one is written explicitly (an imported or hand-repaired file); EF read every row
test('the valuation counts items and cost rows with an Id of 0 or below', async (t) => {
    const file = stepDb(t, 'cost');
    for (const [id, name, quantity] of [[0, 'Zero', 2], [-3, 'Minus', 1], [1, 'One', 1]] as const)
        sql(file, `INSERT INTO InventoryItems (Id, Name, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt,
            UpdatedAt, CreatedByUserId, ItemType) VALUES (?, ?, ?, 0, 0, 0, 0, '2026-01-01', '2026-01-01', 1, 0)`, id, name, quantity);
    for (const [id, item, cost] of [[0, 0, '5.0'], [-1, -3, '4'], [2, 1, '1']] as const)
        sql(file, "INSERT INTO ItemCosts (Id, InventoryItemId, UnitCost, UpdatedAt) VALUES (?, ?, ?, '2026-01-01')", id, item, cost);
    const res = await answer(await stepApp(file).call('/api/cost/valuation'));
    assert.deepEqual(res.slice(0, 2), [200, JSON_TYPE]);
    const body = JSON.parse(res[2]) as { totalValue: number; itemsCosted: number; items: { id: number }[] };
    assert.deepEqual([body.totalValue, body.itemsCosted, body.items.map((i) => i.id)], [15, 3, [0, -3, 1]]);
});

// The valuation reads in pages with the event loop free in between (readPaged). Before its second page of items is
// read, another connection doubles every quantity: the answer is still the one of the state it started on.
test('a valuation reads one state: a write between its pages is not seen', async (t) => {
    const file = stepDb(t, 'cost');
    // One transaction: a commit per row would cost a disk sync each on a temp folder that is not in memory
    const statements: [string, ...(string | number | null)[]][] = [['BEGIN']];
    for (let i = 1; i <= 2_100; i++) {
        statements.push([`INSERT INTO InventoryItems (Id, Name, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt,
            UpdatedAt, CreatedByUserId, ItemType) VALUES (?, ?, 1, 0, 0, 0, 0, '2026-01-01', '2026-01-01', 1, 0)`, i, `I${i}`]);
        statements.push(["INSERT INTO ItemCosts (InventoryItemId, UnitCost, UpdatedAt) VALUES (?, '1', '2026-01-01')", i]);
    }
    statements.push(['COMMIT']);
    write(file, ...statements);
    const before = await answer(await stepApp(file).call('/api/cost/valuation'));
    let pages = 0;
    const stepIn = (d: Db): Db => new Proxy(d, {
        get(target, key) {
            const value: unknown = Reflect.get(target, key, target);
            if (key !== 'prepare') return typeof value === 'function' ? value.bind(target) : value;
            return (text: string) => {
                if (text.includes('FROM "InventoryItems"') && ++pages === 2) write(file, ['UPDATE InventoryItems SET Quantity = Quantity * 2']);
                return target.prepare(text);
            };
        },
    });
    const wrap = (db: DbAccess): DbAccess => ({ ...db, readPaged: (body) => db.readPaged((d) => body(stepIn(d))) });
    const { call } = stepApp(file, NOW, wrap);
    assert.deepEqual(await answer(await call('/api/cost/valuation')), before);
    assert.equal(pages, 3);
    assert.match(before[2], /"totalValue":2100,/);
    // The next valuation sees the write
    assert.match((await answer(await call('/api/cost/valuation')))[2], /"totalValue":4200,/);
});
