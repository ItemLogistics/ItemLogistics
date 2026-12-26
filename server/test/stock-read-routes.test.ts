// The routes of the stock reads (#65 step 10b, modules/stock/read-routes.ts): key, roles and modules, the answers without
// a result, bad values in the address, and that an answer is read in one state of the file.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { numberKind } from '../src/modules/stock/read-routes.ts';
import type { At } from './any-db.ts';
import { write } from './signin-helpers.ts';
import { add, addClient, addItem, addPart, addRecord, addUnit, KIT, REUSABLE } from './stock-read-helpers.ts';
import { answer, JSON_TYPE, setting, stepApp, stepDb } from './step7-helpers.ts';

const ROUTES: [string, boolean][] = [
    ['/api/inventory/status/1', false], ['/api/inventory/status?sku=a', false], ['/api/inventory/item/1', false], ['/api/inventory/kit/status/1', false],
    ['/api/inventory/search?q=a', false], ['/api/inventory/available', false], ['/api/scan?code=a', false], ['/api/jobs/item/1', false],
    ['/api/number-templates', true], ['/api/clients/search?q=a', false], ['/api/clients/1', false], ['/api/inventory/units/1', false],
];
const EMPTY = (status: number) => [status, null, ''];
const everyModule = (t: Parameters<typeof stepDb>[0]): At => {
    const file = stepDb(t, 'kits');
    for (const m of ['jobs', 'numbers']) setting(file, `module.${m}.enabled`, 'true');
    return file;
};

test('every route needs the key and a signed-in visitor, the number templates Admin or Manager; without a database 503', async (t) => {
    const file = everyModule(t);
    addItem(file, 1, REUSABLE);
    addClient(file, 1, 'Ada', null);
    const { call } = stepApp(file);
    for (const [path, writers] of ROUTES) {
        assert.equal((await call(path, { key: null })).status, 401, path);
        assert.deepEqual(await answer(await call(path, { roles: null })), EMPTY(403), path);
        for (const roles of ['Admin', 'Manager']) assert.equal((await call(path, { roles })).status, 200, `${path} ${roles}`);
        for (const roles of ['Staff', 'Viewer', '', 'admin']) assert.equal((await call(path, { roles })).status, writers ? 403 : 200, `${path} ${roles}`);
        assert.equal((await stepApp(null).call(path)).status, 503, path);
    }
});

test('an unknown item: an empty 200 for the scripts that ask by SKU or Id, 404 with a text for the item window', async (t) => {
    const { call } = stepApp(everyModule(t));
    for (const path of ['/api/inventory/status/9', '/api/inventory/status?sku=nope', '/api/inventory/kit/status/9', '/api/inventory/units/9', '/api/inventory/status/9?unit=1'])
        assert.deepEqual(await answer(await call(path)), EMPTY(200), path);
    assert.deepEqual(await answer(await call('/api/inventory/item/9')), [404, JSON_TYPE, '{"error":"Item not found."}']);
    assert.deepEqual(await (await call('/api/inventory/item/9', { culture: 'de' })).json(), { error: 'Artikel nicht gefunden.' });
    assert.deepEqual(await answer(await call('/api/jobs/item/9')), [200, JSON_TYPE, '[]']);
    for (const path of ['/api/inventory/status/x', '/api/inventory/item/1.0', '/api/inventory/kit/status/2147483648', '/api/jobs/item/x', '/api/inventory/units/x', '/api/inventory/units/link'])
        assert.deepEqual(await answer(await call(path)), EMPTY(404), path);
});

test('the item window gets the type of the item and of a kit\'s members as text, the other scripts as a number', async (t) => {
    const file = everyModule(t);
    addItem(file, 1, KIT, { SKU: 'K' });
    addItem(file, 2, REUSABLE, { Name: 'süß' });
    addPart(file, 1, 2, 1);
    const { call } = stepApp(file);
    const types = async (path: string) => {
        const s = await (await call(path)).json() as { itemType: unknown; components: { itemType: unknown }[] };
        return [s.itemType, s.components[0]!.itemType];
    };
    assert.deepEqual(await types('/api/inventory/item/1'), ['Kit', 'Reusable']);
    for (const path of ['/api/inventory/status/1', '/api/inventory/status?sku=k', '/api/inventory/kit/status/1']) assert.deepEqual(await types(path), [2, 1], path);
    assert.match(await (await call('/api/inventory/item/1')).text(), /"süß"/);
});

test('a piece with a serial number: the status asked for it with ?unit=, the pieces of its item, and the scan of its number', async (t) => {
    const file = everyModule(t);
    addItem(file, 1, REUSABLE, { Quantity: 2, SKU: 'D' });
    addItem(file, 2, REUSABLE);
    const id = addUnit(file, 1, 'FXC'), other = addUnit(file, 2, 'FXC');
    const { call } = stepApp(file);
    const read = async (path: string) => (await call(path)).json() as Promise<any>;
    assert.deepEqual([(await read(`/api/inventory/status/1?unit=${id}`)).unit.serialNumber, 'unit' in await read('/api/inventory/status/1')], ['FXC', false]);
    assert.equal((await read(`/api/inventory/status/1?Unit=%20${id}`)).unit.id, id);
    for (const unit of [other, 0, 999]) assert.deepEqual(await answer(await call(`/api/inventory/status/1?unit=${unit}`)), EMPTY(200), `${unit}`);
    for (const unit of ['', 'x', '1.0', '2147483648', `${id}&unit=${id}`]) assert.deepEqual(await answer(await call(`/api/inventory/status/1?unit=${unit}`)), EMPTY(400), unit);
    assert.deepEqual(await read('/api/inventory/units/1'), {
        quantity: 2, withoutNumber: 1, outWithout: 0, pieces: [{ id, serialNumber: 'FXC', state: 'free', location: null, own: false, record: null }],
    });
    assert.deepEqual((await read('/api/scan?code=fxc')).items.map((r: any) => [r.id, r.unit.id]), [[1, id], [2, other]]);
    // The item window and the status by SKU have the counts as well
    for (const path of ['/api/inventory/item/1', '/api/inventory/status?sku=d']) assert.deepEqual((await read(path)).serials, { active: 1, withoutNumber: 1, outWithout: 0 }, path);
});

test('a module that is off: 404 without a body, before the database is asked for anything else', async (t) => {
    const file = stepDb(t, 'kits', false);
    addItem(file, 1, KIT);
    const { call } = stepApp(file);
    for (const path of ['/api/inventory/kit/status/1', '/api/jobs/item/1', '/api/number-templates', '/api/number-templates?kind=Item', '/api/number-templates?kind=x'])
        assert.deepEqual(await answer(await call(path)), EMPTY(404), path);
    assert.equal((await call('/api/inventory/status/1')).status, 200, 'the plain status is no part of the module');
});

test('blank and missing texts', async (t) => {
    const { call } = stepApp(everyModule(t));
    for (const path of ['/api/inventory/search', '/api/inventory/search?q=', '/api/inventory/search?q=%20'])
        assert.deepEqual(await answer(await call(path)), [200, JSON_TYPE, '[]'], path);
    for (const path of ['/api/scan', '/api/scan?code=', '/api/scan?code=%20', '/api/inventory/status']) assert.deepEqual(await answer(await call(path)), EMPTY(400), path);
    assert.deepEqual(await answer(await call('/api/inventory/status?sku=')), EMPTY(200));
});

test('only who may book sees the button that moves items to a scanned location', async (t) => {
    const file = everyModule(t);
    add(file, 'Locations', { Id: 1, Name: 'Shelf A' });
    const { call } = stepApp(file);
    for (const [roles, canMove] of [['Admin', true], ['Manager', true], ['Staff', true], ['Viewer', false], ['Viewer,Staff', true], ['', false]] as const) {
        const found = await (await call('/api/scan?code=LOC00001', { roles })).json() as { location: { canMove: boolean } };
        assert.equal(found.location.canMove, canMove, roles);
    }
});

test('the number templates offer the next free number of each, all or of one kind', async (t) => {
    const file = everyModule(t);
    for (const [Kind, Prefix] of [[1, 'I-'], [0, 'C-']] as const) add(file, 'NumberTemplates', { Kind, Prefix, NextNumber: 1, Digits: 3 });
    addClient(file, 1, 'Ada', null, { Number: 'c-001' });
    const { call } = stepApp(file);
    const offers = async (query: string) => (await call(`/api/number-templates${query}`)).text();
    assert.equal(await offers(''), '[{"id":2,"next":"C-002"},{"id":1,"next":"I-001"}]');
    assert.equal(await offers('?kind=Item'), '[{"id":1,"next":"I-001"}]');
    assert.equal(await offers('?kind=Client'), '[{"id":2,"next":"C-002"}]');
    assert.equal(await offers('?kind=7'), '[]');
});

test('a kind is a name in its own case or a number', () => {
    for (const [text, kind] of [['Client', 0], ['Item', 1], [' Item ', 1], ['Client,Item', 1], ['0', 0], [' 1 ', 1], ['+1', 1], ['-1', -1], ['5', 5],
        ['', null], [' ', null], ['item', null], ['ITEM', null], ['x', null], ['1.0', null], ['Item,', null], ['Item,x', null], ['2147483648', null]] as const)
        assert.equal(numberKind(text), kind, `"${text}"`);
});

test('an answer is read in one state of the file, also when a booking commits between two of its reads', async (t) => {
    const file = everyModule(t);
    addItem(file, 1, REUSABLE, { Quantity: 5, CheckedOutCount: 1 });
    addRecord(file, 1, 1);
    let booked = 0;
    const { call } = stepApp(file, undefined, (access) => ({
        ...access,
        read: (body) => access.read((db) => {
            const prepare = db.prepare.bind(db);
            // Before the records are read, after the item was: another connection books a second piece
            db.prepare = ((sql: string) => {
                if (sql.includes('"CheckoutRecords"') && booked++ === 0) {
                    addRecord(file, 2, 1);
                    write(file, ['UPDATE InventoryItems SET CheckedOutCount = 2 WHERE Id = 1']);
                }
                return prepare(sql);
            }) as typeof db.prepare;
            return body(db);
        }),
    }));
    const counts = async () => {
        const s = await (await call('/api/inventory/status/1')).json() as { checkedOutCount: number; activeCheckouts: unknown[] };
        return [s.checkedOutCount, s.activeCheckouts.length];
    };
    assert.deepEqual(await counts(), [1, 1]);
    assert.ok(booked > 0);
    assert.deepEqual(await counts(), [2, 2]);
});
