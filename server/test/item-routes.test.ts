// The routes that change an item (src/modules/stock/item-routes.ts, #65 step 10i): the roles, who books, the bodies, what each
// answers and refuses, and that a request sent on too long ago or left by its client, or a database that stays busy, changes nothing. The
// rules themselves: stock-item-write, -delete, -convert and stock-names.test.ts.
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { holdWrites, releaseWrites } from '../src/lib/db-access.ts';
import { MAX_BYTES } from '../src/modules/stock/item-routes.ts';
import { KIT } from '../src/stock/items.ts';
import { SENT_HEADER, USER_HEADER } from '../src/visitor.ts';
import { CONSUMABLE, items, REUSABLE, rows } from './item-helpers.ts';
import { addItem, answer, JSON_TYPE, sentAgo, setting, stepApp, type Call } from './step7-helpers.ts';
import { sql } from './stock-helpers.ts';

const KIM = Buffer.from(JSON.stringify({ id: 2, username: 'kim-ü', account: '2:2026' })).toString('base64url');
const TEXT = 'text/plain', INVALID = [400, JSON_TYPE, '{"error":"The request is not valid."}'];
const WHOLE = 'Enter the quantity as a whole number.';
const ACTIONS = ['create', 'edit', 'delete', 'convert', 'categories', 'quick-add'];

function fixture(t: { after(fn: () => void): void }) {
    const s = items(t);
    const drill = s.reusable('Drill', 5, 'DR-1'), screws = s.consumable('Screws', 20);
    const lines: unknown[] = [];
    const { call } = stepApp(s.file, undefined, undefined, { log: (level, msg) => lines.push([level, msg]) });
    const post = (action: string, body: unknown, more: Call & { user?: string | null } = {}) => call(`/api/inventory/${action}`, {
        method: 'POST', body, ...more, headers: { ...more.headers, ...(more.user === null ? {} : { [USER_HEADER]: more.user ?? KIM }) },
    }).then(answer);
    const created = async (body: unknown) => {
        const [status, , text] = await post('create', body);
        assert.equal(status, 200, text);
        return JSON.parse(text) as { id: number; ownNumber: string | null };
    };
    /** The body of the edit window for an item as it is. */
    const form = (id: number, more: Record<string, unknown> = {}) => {
        const r = s.item(id);
        return {
            id, name: r['Name'], quantity: Number(r['Quantity']), openingQuantity: Number(r['Quantity']), minimumQuantity: Number(r['MinimumQuantity']),
            sku: r['SKU'] ?? '', location: r['Location'] ?? '', openingLocation: r['Location'] ?? '', locationRequired: false, categoryId: null,
            expiryDate: '', scanWarning: '', description: '', selectedMetadataId: null, tags: '', allowPartial: false, numberTemplateId: null, ...more,
        };
    };
    return { ...s, drill, screws, post, lines, created, form };
}

test('the six change as the visitor, each with its answer', async (t) => {
    const f = fixture(t);
    const template = f.template('IT-', 7, 3);
    assert.deepEqual(await f.post('categories', { name: ' Tools ', color: '#123456' }), [200, JSON_TYPE, '{"id":1,"name":"Tools","color":"#123456"}']);
    assert.deepEqual(await f.post('create', {
        name: ' Saw ', quantity: 3, minimumQuantity: 1, itemType: 'Reusable', sku: ' ', location: 'Shelf A', locationRequired: true, categoryId: 1,
        expiryDate: '2027-01-31', scanWarning: 'Sharp', description: 'Big', tags: 'a, b,,a', allowPartial: true, numberTemplateId: template,
    }), [200, JSON_TYPE, '{"id":3,"ownNumber":"IT-007"}']);
    const saw = f.item(3);
    assert.deepEqual([saw['Name'], saw['Quantity'], saw['MinimumQuantity'], saw['ItemType'], saw['SKU'], saw['Location'], saw['LocationRequired'], saw['CategoryId'],
        saw['ExpiryDate'], saw['ScanWarning'], saw['Description'], saw['AllowPartial'], saw['CheckedOutCount'], saw['CreatedByUserId']],
    ['Saw', 3, 1, REUSABLE, 'IT-007', 'Shelf A', 1, 1, '2027-01-31', 'Sharp', 'Big', null, 0, 2]);
    assert.deepEqual(f.tagsOf(3), ['a', 'b']);
    assert.deepEqual(await f.post('edit', f.form(3, { quantity: 4, tags: 'b, c,', numberTemplateId: template, sku: '' })),
        [200, JSON_TYPE, '{"ownNumber":null,"keptNumber":"IT-007"}']);
    assert.deepEqual([f.item(3)['Quantity'], f.tagsOf(3)], [4, ['b', 'c']]);
    assert.deepEqual(await f.post('edit', f.form(f.screws, { numberTemplateId: template })), [200, JSON_TYPE, '{"ownNumber":"IT-008","keptNumber":null}']);
    assert.deepEqual(await f.post('convert', { id: 3 }), [200, JSON_TYPE, '{"newType":"Consumable"}']);
    assert.deepEqual(await f.post('convert', { id: 3 }), [200, JSON_TYPE, '{"newType":"Reusable"}']);
    assert.deepEqual(await f.post('delete', { id: 3 }), [200, null, '']);
    assert.equal(rows(f.file, 'SELECT 1 FROM InventoryItems WHERE Id = 3').length, 0);
    const [status, type, text] = await f.post('quick-add', { name: 'Pen', quantity: 2, itemType: 1, location: 'Van', sku: 'P-1' });
    const pen = JSON.parse(text) as Record<string, unknown>;
    assert.deepEqual([status, type, pen['id'], pen['name'], pen['itemType'], pen['availableQuantity'], pen['location'], pen['sku']],
        [200, JSON_TYPE, 4, 'Pen', REUSABLE, 2, 'Van', 'P-1']);
    assert.deepEqual([...new Set(f.logs().map((l) => `${String(l['UserId'])} ${String(l['Username'])}`))], ['2 kim-ü'], 'the login name, never the display name');
    assert.deepEqual(f.logs().map((l) => l['Action']), ['Created', 'Updated', 'Updated', 'TypeConverted', 'TypeConverted', 'Deleted', 'Created'], 'one row for each, none for the category');
    assert.deepEqual(f.messages().map((m) => m[1]), ['item.created', 'item.updated', 'item.updated', 'item.updated', 'item.updated', 'item.deleted', 'item.created']);
    f.sound();
});

test('a product chosen in the add window is linked as in the edit window, and the item has its details', async (t) => {
    const f = fixture(t), product = f.product();
    const linked = (id: number) => [f.item(id)['SelectedMetadataId'], f.item(id)['IsMetadataMatched']];
    const { id } = await f.created({ name: 'Glue', quantity: 1, selectedMetadataId: product });
    assert.equal((await f.post('edit', f.form(f.drill, { selectedMetadataId: product })))[0], 200);
    assert.deepEqual([linked(id), linked(f.drill)], [[product, 1], [product, 1]]);
    const { id: plain } = await f.created({ name: 'Tape', quantity: 1, selectedMetadataId: null });
    assert.deepEqual(linked(plain), [null, 0]);
    f.sound();
});

test('what is left out: no tags, no kit options, no quantity of a kit; a kind that is none is a consumable', async (t) => {
    const f = fixture(t);
    setting(f.file, 'module.kits.enabled', 'true');
    const plain = await f.created({ name: 'Glue', quantity: 1, tags: null });
    const kit = await f.created({ name: 'Set', itemType: 'Kit', allowPartial: true });
    const odd = await f.created({ name: 'Odd', quantity: '3', itemType: 'reusable' });
    const kinds = [plain, kit, odd].map(({ id }) => f.item(id)).map((r) => [r['ItemType'], r['Quantity'], r['MinimumQuantity'], r['AllowPartial'], r['LocationRequired'], r['SKU']]);
    assert.deepEqual(kinds, [[CONSUMABLE, 1, 0, null, 0, null], [KIT, 0, 0, 1, 0, null], [CONSUMABLE, 3, 0, null, 0, null]]);
    assert.deepEqual(f.tagsOf(plain.id), []);
    // An edit without the box keeps it, and the tags are always replaced
    await f.post('edit', f.form(plain.id, { locationRequired: true, location: 'Shelf A', tags: 'x' }));
    await f.post('edit', f.form(plain.id, { locationRequired: null, tags: null }));
    assert.deepEqual([f.item(plain.id)['LocationRequired'], f.tagsOf(plain.id)], [1, []]);
    // Quick-add: 0 is a consumable, any other number a reusable item
    for (const [itemType, kind] of [[0, CONSUMABLE], [2, REUSABLE], [9, REUSABLE]])
        assert.equal((JSON.parse((await f.post('quick-add', { name: 'Q', quantity: 1, itemType }))[2]) as Record<string, unknown>)['itemType'], kind);
    f.sound();
});

test('a refusal: 400 with its text, in the language of the visitor, and nothing is written', async (t) => {
    const f = fixture(t);
    f.category('Tools');
    const kitOut = addItem(f.file, 'Set', { type: KIT });
    sql(f.file, `INSERT INTO KitCheckouts (KitItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, NeedsReconciliation) VALUES (?, 'Sam', 1, '2026-01-01 00:00:00', 0, 0)`, kitOut);
    const before = f.whole();
    const gone = 'This category no longer exists. Choose another one.', product = 'This product data no longer exists. Look it up again.';
    const cases: [string, unknown, string][] = [
        ['create', {}, 'Name is required.'], ['create', { name: ' ', itemType: 'Kit' }, 'Name is required.'],
        ['create', { name: 'Set', itemType: 'Kit', quantity: 1 }, 'The Kits module is not enabled.'],
        ['create', { name: 'Glue' }, WHOLE], ['create', { name: 'Glue', quantity: null }, WHOLE], ['create', { name: 'Glue', quantity: -1 }, 'Quantity cannot be negative.'],
        ['create', { name: 'Glue', quantity: 1, categoryId: 99, tags: 'new', location: 'New' }, gone],
        ['create', { name: 'Glue', quantity: 1, locationRequired: true }, 'Location is required for this item.'],
        ['create', { name: 'Glue', quantity: 1, selectedMetadataId: 99, tags: 'new', location: 'New' }, product],
        ['edit', { id: 999, name: 'x', quantity: 1 }, 'Item not found.'], ['edit', f.form(f.screws, { name: ' ' }), 'Name is required.'],
        ['edit', f.form(f.screws, { quantity: null }), WHOLE], ['edit', f.form(f.screws, { quantity: -1 }), 'Quantity cannot be negative.'],
        ['edit', f.form(f.screws, { categoryId: 99, tags: 'new', location: 'New' }), gone], ['edit', f.form(f.screws, { selectedMetadataId: 99 }), product],
        ['delete', {}, 'Item not found.'], ['delete', { id: kitOut }, 'This kit is currently checked out. Check it in before deleting.'],
        ['convert', { id: 999 }, 'Item not found.'], ['convert', { id: kitOut }, 'Kits cannot be converted to another item type.'],
        ['categories', {}, 'Category name is required.'], ['categories', { name: ' tOOLS ' }, "A category named 'tOOLS' already exists."],
        ['quick-add', {}, 'Name is required.'], ['quick-add', { name: 'Pen', quantity: -2 }, 'Quantity cannot be negative.'],
        ['quick-add', { name: 'Pen', quantity: 1, metadataId: 99, location: 'New' }, product],
    ];
    for (const [action, body, text] of cases) {
        assert.deepEqual(await f.post(action, body), [400, TEXT, text], `${action} ${JSON.stringify(body)}`);
        assert.equal(f.whole(), before, text);
    }
    assert.deepEqual(await f.post('edit', f.form(f.screws, { quantity: null }), { culture: 'de' }), [400, TEXT, 'Die Menge als ganze Zahl eingeben.']);
    assert.deepEqual(await f.post('create', { name: 'Glue', quantity: 1, categoryId: 99 }, { culture: 'de' }), [400, TEXT, 'Diese Kategorie gibt es nicht mehr. Eine andere wählen.']);
});

test('an edit after the stock changed answers 409 with the stock, and saving again with it works; one of the name keeps it', async (t) => {
    const f = fixture(t);
    const opened = f.form(f.screws);
    await f.post('consume', { itemId: f.screws, quantity: 3 });
    const before = f.whole();
    const text = 'The quantity has changed to 17 in the meantime, so nothing was saved. Check the quantity and save again.';
    assert.deepEqual(await f.post('edit', { ...opened, quantity: 25 }), [409, JSON_TYPE, `{"error":"${text}","currentQuantity":17}`]);
    assert.equal(f.whole(), before);
    assert.equal((await f.post('edit', { ...opened, name: 'Long screws' }))[0], 200);
    assert.deepEqual([f.item(f.screws)['Name'], f.item(f.screws)['Quantity']], ['Long screws', 17]);
    assert.equal((await f.post('edit', { ...opened, quantity: 25, openingQuantity: 17 }))[0], 200);
    assert.equal(f.item(f.screws)['Quantity'], 25);
});

test('an item opened without a location: the empty text says it was not touched, so a move made meanwhile stays', async (t) => {
    const f = fixture(t);
    const opened = f.form(f.screws);
    assert.equal(opened.openingLocation, '');
    sql(f.file, `UPDATE InventoryItems SET Location = 'Van' WHERE Id = ?`, f.screws);
    assert.equal((await f.post('edit', opened))[0], 200);
    assert.equal(f.item(f.screws)['Location'], 'Van');
    // A caller that does not know what it was opened with says what it is now
    assert.equal((await f.post('edit', { ...opened, openingLocation: null }))[0], 200);
    assert.equal(f.item(f.screws)['Location'], null);
});

test('only managers and admins; without a readable user or a database 503', async (t) => {
    const f = fixture(t);
    const before = f.whole();
    for (const action of ACTIONS) {
        for (const [roles, allowed] of [[null, false], ['Viewer', false], ['Staff', false], ['Manager', true], ['Admin', true]] as const)
            assert.deepEqual((await f.post(action, {}, { roles })).slice(0, 2), allowed ? [400, TEXT] : [403, null], `${action} ${roles}`);
        for (const user of [null, '', '{"id":1}', Buffer.from('{"id":0,"username":"x","account":"0"}').toString('base64url')])
            assert.deepEqual(await f.post(action, { id: f.drill, name: 'Pen', quantity: 1 }, { user }), [503, null, ''], `${action} ${user}`);
        assert.equal((await stepApp(null).call(`/api/inventory/${action}`, { method: 'POST', body: {} })).status, 503, 'no database');
    }
    assert.equal(f.whole(), before);
    assert.deepEqual(f.lines[0], ['error', 'a change of an item without a readable user was not made']);
});

test('bodies: null is 400 empty, one that cannot be read or has a wrong type 400 with the text, one that is too large 413', async (t) => {
    const f = fixture(t);
    const before = f.whole();
    for (const action of ACTIONS) {
        assert.deepEqual(await f.post(action, ' null\n'), [400, null, ''], action);
        for (const bad of ['', '{', '[]', '"x"', '{"id":"x","name":5}']) assert.deepEqual(await f.post(action, bad), INVALID, `${action} ${bad}`);
        assert.deepEqual(await f.post(action, '{}', { type: 'application/x-www-form-urlencoded' }), INVALID, action);
        assert.deepEqual(await f.post(action, { name: 'x'.repeat(MAX_BYTES) }), [413, ...INVALID.slice(1)], action);
    }
    for (const body of [{ quantity: 1.5 }, { quantity: '' }, { quantity: 'two' }, { quantity: 1, categoryId: '' }, { quantity: 1, tags: ['a'] }, { quantity: 2_147_483_648 }])
        assert.deepEqual(await f.post('create', { name: 'Glue', ...body }), INVALID, JSON.stringify(body));
    assert.equal(f.whole(), before);
    // Just as long as it may be
    const text = JSON.stringify({ name: 'Glue', quantity: 1, description: '' }), long = 'x'.repeat(MAX_BYTES - text.length);
    const { id } = await f.created({ name: 'Glue', quantity: 1, description: long });
    assert.equal(String(f.item(id)['Description']).length, long.length);
});

test('a database that stays busy: 503 with the text, nothing changed; any other error is a 500', async (t) => {
    const f = fixture(t);
    const before = f.whole();
    const failing = (error: Error) => stepApp(f.file, undefined, (db) => ({ ...db, write: () => Promise.reject(error) }));
    const busy = failing(Object.assign(new Error('database is locked'), { errcode: 5 })), broken = failing(new Error('disk'));
    for (const action of ACTIONS) {
        const send = (app: ReturnType<typeof stepApp>) =>
            app.call(`/api/inventory/${action}`, { method: 'POST', body: { id: f.drill, name: 'Pen', quantity: 1 }, headers: { [USER_HEADER]: KIM } }).then(answer);
        assert.deepEqual(await send(busy), [503, JSON_TYPE, '{"error":"The data is in use right now. Nothing was booked. Try again."}'], action);
        assert.deepEqual(await send(broken), [500, null, ''], action);
    }
    assert.equal(f.whole(), before);
});

test('a request sent on too long ago or left by its client changes nothing, also when it was waiting for the lock; the same one sent again is made once', async (t) => {
    t.after(releaseWrites);
    const f = fixture(t);
    const before = f.whole();
    const bodies: Record<string, unknown> = {
        create: { name: 'Glue', quantity: 1 }, edit: f.form(f.drill, { name: 'Big drill' }), convert: { id: f.screws }, categories: { name: 'Tools' },
        'quick-add': { name: 'Pen', quantity: 1 }, delete: { id: f.drill },
    };
    assert.deepEqual(Object.keys(bodies).sort(), [...ACTIONS].sort());
    for (const [action, body] of Object.entries(bodies)) {
        assert.equal((await f.post(action, body, { signal: AbortSignal.abort() }))[0], 503, action);
        for (const headers of [sentAgo(12_000), sentAgo(60_000), { [SENT_HEADER]: '' }]) assert.equal((await f.post(action, body, { headers }))[0], 503, action);
        const request = new AbortController();
        holdWrites();
        const waiting = f.post(action, body, { signal: request.signal });
        await sleep(20);
        request.abort();
        releaseWrites();
        assert.equal((await waiting)[0], 503, `${action}, waiting`);
        assert.equal(f.whole(), before, action);
    }
    for (const [action, body] of Object.entries(bodies)) assert.equal((await f.post(action, body, { signal: new AbortController().signal }))[0], 200, action);
    assert.deepEqual(rows(f.file, 'SELECT Name FROM InventoryItems ORDER BY Id').map((r) => r['Name']), ['Screws', 'Glue', 'Pen']);
    assert.equal(f.logs().length, 5);
    f.sound();
});
