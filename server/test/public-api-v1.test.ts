// The reads of the Public API in Node (src/modules/public-api/v1.ts, #65 step 7h): the names of the fixture (NAMES), which
// the list gives in .NET's order and the search finds as .NET did (each expected value from a record of tests/contract/expected/writes-reads.json), the
// filters, the item answer, the by-SKU quirk (the first search match decides), the binding of lowStock before the key,
// a failing route in the envelope, and a long list that yields to the event loop and waits for its turn.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { DbAccess } from '../src/lib/db-access.ts';
import { Slots, sortInSlices } from '../src/modules/public-api/v1.ts';
import { addConsumable, addKey, sql, stepApp, stepDb } from './public-api-helpers.ts';
import { JSON_TYPE } from './step7-helpers.ts';

const NAMES = ['apple', 'Apple', 'Äpfel', 'Zebra', 'zebra-2', 'straße', 'STRASSE', 'ılık', 'İzmir', 'Kelvin', '10 bolts', '9 bolts',
    '(spare)', '_tmp'];
// .NET's order of NAMES (v1-list-names)
const DOTNET_ORDER = ['_tmp', '(spare)', '10 bolts', '9 bolts', 'Äpfel', 'apple', 'Apple', 'İzmir', 'ılık', 'Kelvin', 'STRASSE', 'straße',
    'Zebra', 'zebra-2'];
const LOW: Record<string, [number, number]> = { apple: [2, 5], Zebra: [0, 4], '9 bolts': [9, 9], '10 bolts': [10, 9] };

function fixture(t: { after(fn: () => void): void }, wrap?: (db: DbAccess) => DbAccess) {
    const file = stepDb(t, 'api');
    sql(file, "INSERT INTO Categories (Id, Name, LocationRequired) VALUES (1, 'Tools', 0)");
    for (const name of NAMES) {
        const [quantity, minimum] = LOW[name] ?? [4, 0];
        addConsumable(file, name, { location: 'Sort Bin', quantity, minimum, category: 1 });
    }
    const { key } = addKey(file, 'reader');
    const { call } = stepApp(file, undefined, wrap);
    const get = async (path: string, signal?: AbortSignal) => {
        const res = await call(path, { headers: { 'X-Api-Key': key }, signal });
        return { status: res.status, type: res.headers.get('content-type'), text: await res.text() };
    };
    const names = async (query: string) => {
        const res = await get(`/api/v1/consumables${query}`);
        const body = JSON.parse(res.text) as { count: number; items: { name: string }[] };
        assert.equal(body.count, body.items.length);
        return body.items.map((i) => i.name);
    };
    return { file, get, names, call, key };
}

test('the fixture names in .NET order; q with OrdinalIgnoreCase; lowStock', async (t) => {
    const { file, names } = fixture(t);
    assert.deepEqual(await names('?q=Sort%20Bin'), DOTNET_ORDER);
    assert.deepEqual(await names(''), DOTNET_ORDER);
    assert.deepEqual(await names('?q=%20%20sort%20bin%20%20'), DOTNET_ORDER, 'trimmed');
    assert.deepEqual(await names('?q=%20%20'), DOTNET_ORDER, 'blank is none');
    assert.deepEqual(await names('?q=APPLE'), ['apple', 'Apple']);
    assert.deepEqual(await names('?q=strasse'), ['STRASSE']);
    assert.deepEqual(await names('?q=ILIK'), []);
    assert.deepEqual(await names('?q=izmir'), []);
    assert.deepEqual(await names('?q=kelvin'), []);
    assert.deepEqual(await names('?q=bolts'), ['10 bolts', '9 bolts']);
    assert.deepEqual(await names('?q=Sort%20Bin&lowStock=true'), ['9 bolts', 'apple', 'Zebra']);
    assert.deepEqual(await names('?lowStock=TRUE'), ['9 bolts', 'apple', 'Zebra']);
    assert.deepEqual(await names('?lowStock=false'), DOTNET_ORDER);
    // A term longer than every text matches none; one with astral letters as .NET matches it (the upper case of 𐐨 is 𐐀)
    assert.deepEqual(await names(`?q=${'x'.repeat(8_000)}`), []);
    addConsumable(file, 'Deseret \u{10428}\u{10429}', { location: 'Shelf' });
    assert.deepEqual(await names('?q=\u{10400}\u{10401}'), ['Deseret \u{10428}\u{10429}']);
});

test('names the collation finds equal keep SQLite\'s binary order, equal names their Id order', async (t) => {
    const { file, names, get } = fixture(t);
    const composed = addConsumable(file, '\u00e1', { location: 'Twin' });
    const twin = addConsumable(file, '\u00e1', { location: 'Twin' });
    addConsumable(file, 'a\u0301', { location: 'Twin' });
    assert.deepEqual(await names('?q=Twin'), ['a\u0301', '\u00e1', '\u00e1']);
    const ids = (JSON.parse((await get('/api/v1/consumables?q=Twin')).text) as { items: { id: number }[] }).items.map((i) => i.id);
    assert.deepEqual(ids.slice(1), [composed, twin]);
});

test('the list skips other types; an item: its fields, 404 and 409; dates', async (t) => {
    const { file, get } = fixture(t);
    const tool = addConsumable(file, 'Anvil', { type: 1, sku: 'T-1' });
    const kit = addConsumable(file, "Kit 'A'", { type: 2 });
    const glue = addConsumable(file, 'Glue <b>', { sku: 'G-1', location: null, category: null, quantity: 3, minimum: 3, expiry: '2027-02-03 00:00:00' });
    sql(file, "UPDATE InventoryItems SET UpdatedAt = '2026-05-06 07:08:09.1234567' WHERE Id = ?", glue);
    const one = await get(`/api/v1/consumables/${glue}`);
    assert.deepEqual([one.status, one.type], [200, JSON_TYPE]);
    assert.equal(one.text, `{"id":${glue},"name":"Glue <b>","sku":"G-1","quantity":3,"minimumQuantity":3,"isLowStock":true,`
        + '"location":null,"category":null,"expiryDate":"2027-02-03","updatedAt":"2026-05-06T07:08:09.123Z"}');
    assert.deepEqual(await get('/api/v1/consumables/99999'), { status: 404, type: JSON_TYPE,
        text: '{"error":{"code":"ITEM_NOT_FOUND","message":"No item with that id or SKU exists."}}' });
    assert.deepEqual(await get(`/api/v1/consumables/${tool}`), { status: 409, type: JSON_TYPE,
        text: `{"error":{"code":"NOT_CONSUMABLE","message":"'Anvil' is a reusable item. The API only handles consumables."}}` });
    assert.equal((await get(`/api/v1/consumables/${kit}`)).text,
        `{"error":{"code":"NOT_CONSUMABLE","message":"'Kit 'A'' is a kit item. The API only handles consumables."}}`);
    // Not an int route: no body, before the key
    for (const path of ['/api/v1/consumables/abc', '/api/v1/consumables/2147483648'])
        assert.deepEqual(await get(path), { status: 404, type: null, text: '' }, path);
    const list = JSON.parse((await get('/api/v1/consumables')).text) as { items: { name: string }[] };
    assert.ok(!list.items.some((i) => i.name === 'Anvil' || i.name.startsWith('Kit')));
});

test('the list writes its items as ok() does, with the relaxed encoder of .NET: ü and < as they are', async (t) => {
    const { file, get } = fixture(t);
    sql(file, "INSERT INTO Categories (Id, Name, LocationRequired) VALUES (2, 'Größe <A>', 0)");
    const key = addConsumable(file, 'Schlüssel <M8>', { sku: 'S-8', location: 'Fach Ü', category: 2, quantity: 1 });
    const one = await get(`/api/v1/consumables/${key}`);
    assert.ok(one.text.includes('"name":"Schlüssel <M8>"') && one.text.includes('"category":"Größe <A>"'), one.text);
    // The list bypasses ok(): its text, not only its parsed value, is the item's
    const list = await get('/api/v1/consumables?q=Schl%C3%BCssel');
    assert.deepEqual([list.status, list.type], [200, JSON_TYPE]);
    assert.equal(list.text, `{"count":1,"items":[${one.text}]}`);
});

test('a location inside another one (#23): the API names it alone', async (t) => {
    const { file, get } = fixture(t);
    const id = addConsumable(file, 'Glue', { sku: 'G-1', location: 'Box 7' });
    sql(file, "INSERT INTO Locations (Id, Name) VALUES (1, 'Shelf A'), (2, 'Box 7')");
    const paths = [`/api/v1/consumables/${id}`, '/api/v1/consumables/by-sku/G-1', '/api/v1/consumables?q=Box%207'];
    const all = () => Promise.all(paths.map(async (path) => (await get(path)).text)), before = await all();
    sql(file, 'UPDATE Locations SET ParentId = 1 WHERE Id = 2');
    assert.deepEqual(await all(), before);
    assert.ok(before.every((text) => text.includes('"location":"Box 7"')));
});

test('by SKU: trimmed; the first search match by name decides, also when it is no consumable; lower() is ASCII only', async (t) => {
    const { file, get } = fixture(t);
    addConsumable(file, 'A Shared Anvil', { type: 1, sku: 'A-SHARED' });
    const bucket = addConsumable(file, 'B Shared Bucket', { sku: 'A-SHARED' });
    const umlaut = addConsumable(file, 'A Umlaut Stock', { sku: 'A-Ä-1' });
    const ascii = addConsumable(file, 'Plain', { sku: 'P-1' });
    const notFound = { status: 404, type: JSON_TYPE, text: '{"error":{"code":"ITEM_NOT_FOUND","message":"No item with that id or SKU exists."}}' };
    assert.deepEqual(await get('/api/v1/consumables/by-sku/A-SHARED'), notFound);
    assert.deepEqual(await get('/api/v1/consumables/by-sku/A-%C3%84-1'), notFound);
    assert.deepEqual(await get('/api/v1/consumables/by-sku/a-%C3%A4-1'), notFound);
    assert.equal(JSON.parse((await get('/api/v1/consumables/by-sku/%20p-1%20')).text).id, ascii);
    // Another search match first (by name) whose SKU is not it is skipped
    addConsumable(file, 'A P-1 note', { sku: 'X-9' });
    assert.equal(JSON.parse((await get('/api/v1/consumables/by-sku/P-1')).text).id, ascii);
    sql(file, 'DELETE FROM InventoryItems WHERE SKU = ? AND ItemType = 1', 'A-SHARED');
    assert.equal(JSON.parse((await get('/api/v1/consumables/by-sku/a-shared')).text).id, bucket);
    // A SKU with an umlaut is found when the case is the stored one only in the matched text: lower() leaves Ä
    sql(file, "UPDATE InventoryItems SET Description = 'see a-ä-1' WHERE Id = ?", umlaut);
    assert.equal(JSON.parse((await get('/api/v1/consumables/by-sku/a-%C3%A4-1')).text).id, umlaut);
    assert.deepEqual(await get('/api/v1/consumables/by-sku/nothing'), notFound);
    // Only SKUs as long as it are read; the length counts characters (an astral letter is one), equal ignoring case
    const astral = addConsumable(file, 'Deseret', { sku: '\u{10428}-1' });
    assert.equal(JSON.parse((await get('/api/v1/consumables/by-sku/%F0%90%90%80-1')).text).id, astral);
    assert.deepEqual(await get('/api/v1/consumables/by-sku/%F0%90%90%80-12'), notFound);
});

test('a route that fails: 500 INTERNAL_ERROR in the envelope, logged without the key', async (t) => {
    const file = stepDb(t, 'api');
    const broken = addConsumable(file, 'Broken', { sku: 'B-1' });
    sql(file, "UPDATE InventoryItems SET UpdatedAt = 'no date' WHERE Id = ?", broken);
    const { key } = addKey(file, 'reader');
    const lines: string[] = [];
    const { call } = stepApp(file, undefined, undefined, { log: (level, msg, fields) => lines.push(`${level} ${msg} ${JSON.stringify(fields)}`) });
    const failed = { status: 500, type: JSON_TYPE,
        text: '{"error":{"code":"INTERNAL_ERROR","message":"Something went wrong on the server. Check the server log."}}' };
    for (const path of ['/api/v1/consumables', `/api/v1/consumables/${broken}`, '/api/v1/consumables/by-sku/B-1']) {
        const res = await call(path, { headers: { 'X-Api-Key': key } });
        assert.deepEqual({ status: res.status, type: res.headers.get('content-type'), text: await res.text() }, failed, path);
    }
    assert.equal(lines.filter((l) => l.startsWith('error Public API request failed')).length, 3);
    assert.ok(lines.every((l) => !l.includes(key)));
    // The list's turn is given back after a failure: a later list runs
    sql(file, 'DELETE FROM InventoryItems WHERE Id = ?', broken);
    for (let i = 0; i < 3; i++) assert.equal((await call('/api/v1/consumables', { headers: { 'X-Api-Key': key } })).status, 200);
});

test('slots: at most the count at once, the others in order', async () => {
    const slots = new Slots(2);
    const order: number[] = [];
    let running = 0, most = 0;
    await Promise.all(Array.from({ length: 6 }, async (_, i) => {
        await slots.take();
        running += 1;
        most = Math.max(most, running);
        order.push(i);
        await new Promise((resolve) => setImmediate(resolve));
        running -= 1;
        slots.give();
    }));
    assert.deepEqual([most, order], [2, [0, 1, 2, 3, 4, 5]]);
});

test('lowStock that is no bool: 400 without a body, before the key check', async (t) => {
    const { call } = fixture(t);
    for (const value of ['yes', '1', '', 'true,false'])
        for (const headers of [{}, { 'X-Api-Key': 'inv_nope' }] as Record<string, string>[]) {
            const res = await call(`/api/v1/consumables?lowStock=${value}`, { headers });
            assert.deepEqual([res.status, res.headers.get('content-type'), await res.text()], [400, null, ''], value);
        }
    assert.equal((await call('/api/v1/consumables?lowStock=true&lowStock=false', {})).status, 400);
});

test('a stable sort in slices: equal names keep the SQL order', async () => {
    const items = Array.from({ length: 20_001 }, (_, i) => ({ name: ['b', 'a', 'B', 'A', 'ä'][i % 5]!, id: i }));
    const collator = new Intl.Collator('und');
    const sorted = await sortInSlices(items, (a, b) => collator.compare(a.name, b.name));
    assert.deepEqual(sorted, [...items].sort((a, b) => collator.compare(a.name, b.name)));
    assert.deepEqual(await sortInSlices([], () => 0), []);
});

test('20,000 consumables: the list and its filter yield to the event loop; at most 2 lists at once', async (t) => {
    // The turns of the event loop, counted for the whole test; the list's page reads, counted and timed in turns
    let turns = 0, ticking = true, reading = 0, most = 0, reads = 0, readDone = 0;
    const tick = () => {
        turns += 1;
        if (ticking) setImmediate(tick);
    };
    setImmediate(tick);
    t.after(() => { ticking = false; });
    const { file, get } = fixture(t, (db) => ({ ...db, async readPaged(body) {
        [reads, reading, most] = [reads + 1, reading + 1, Math.max(most, reading + 1)];
        try {
            return await db.readPaged(body);
        } finally {
            [reading, readDone] = [reading - 1, turns];
        }
    } }));
    sql(file, `WITH RECURSIVE "n" ("i") AS (SELECT 1 UNION ALL SELECT "i" + 1 FROM "n" WHERE "i" < 20000)
        INSERT INTO InventoryItems (Name, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, CreatedAt, UpdatedAt,
        CreatedByUserId, ItemType) SELECT 'Item ' || ("i" * 7919 % 20000), 3, 0, 0, 0, 0, '2026-01-01 00:00:00', '2026-01-01 00:00:00', 1, 0 FROM "n"`);
    // A list built in one piece would leave no turns (the time each slice takes is the bench's, tests/bench, not a unit
    // test's). The filter alone: a term that matches nothing leaves nothing to build, sort or write after the reads.
    const during = async (path: string) => {
        const from = turns;
        const res = await get(path);
        return { all: turns - from, afterReads: turns - readDone, body: JSON.parse(res.text) as { count: number } };
    };
    const all = await during('/api/v1/consumables');
    assert.equal(all.body.count, 20_000 + NAMES.length);
    assert.ok(all.all > 50, `${all.all} turns`);
    const none = await during('/api/v1/consumables?q=no%20such%20item');
    assert.equal(none.body.count, 0);
    assert.ok(none.afterReads >= 15, `${none.afterReads} turns while filtering`);
    assert.equal((await during('/api/v1/consumables?q=item%201')).body.count, 11_111);

    // Lists at once: all answer alike, at most 2 read at a time, and every turn is given back (a second round alike)
    for (let round = 0; round < 2; round++) {
        most = 0;
        const five = await Promise.all(Array.from({ length: 5 }, () => get('/api/v1/consumables?q=item%2019')));
        assert.deepEqual(new Set(five.map((r) => `${r.status} ${r.text.length}`)).size, 1);
        assert.equal(JSON.parse(five[0]!.text).count, 1_111);
        assert.equal(most, 2, `round ${round}`);
    }
    // A client that left while it waited for its turn: nothing read or built for it. It leaves while both slots are
    // held and its request is parked in take(), so a check made before its turn would not see it.
    const { take, give } = Slots.prototype;
    let [takes, gives] = [0, 0];
    Slots.prototype.take = function (this: Slots) { takes += 1; return take.call(this); };
    Slots.prototype.give = function (this: Slots) { gives += 1; give.call(this); };
    t.after(() => Object.assign(Slots.prototype, { take, give }));
    const before = reads;
    const two = [get('/api/v1/consumables'), get('/api/v1/consumables')];
    while (reads < before + 2) await new Promise((resolve) => setImmediate(resolve));
    const gone = new AbortController();
    const third = get('/api/v1/consumables', gone.signal);
    while (takes < 3) await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual([gives, reads], [0, before + 2], 'both slots still held when the client leaves');
    gone.abort();
    const left = await Promise.all([third, ...two]);
    assert.deepEqual(left[0], { status: 400, type: null, text: '' });
    assert.deepEqual([left[1]!.status, left[2]!.status, reads], [200, 200, before + 2]);
});
