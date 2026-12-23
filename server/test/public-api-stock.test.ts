// The two stock changes of the Public API (src/modules/public-api/v1-stock.ts, #65 step 10a): the answer and the rows, the
// order of the refusals with their exact bodies, the odd bodies as .NET read them, and that they add up when many arrive at
// once.
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { holdWrites, releaseWrites } from '../src/lib/db-access.ts';
import { addConsumable, addKey, rows, sql, stepApp, stepDb } from './public-api-helpers.ts';
import { SENT_HEADER } from '../src/visitor.ts';
import { addItem, answer, JSON_TYPE, sentAgo } from './step7-helpers.ts';

function fixture(t: { after(fn: () => void): void }) {
    const file = stepDb(t, 'api');
    const item = addConsumable(file, 'Glue "strong"', { sku: 'G-1', quantity: 9, minimum: 5 });
    const { key } = addKey(file, 'shop');
    const { call } = stepApp(file);
    const post = (action: string, body: unknown, more: { id?: number | string; type?: string | null; culture?: string } = {}) =>
        call(`/api/v1/consumables/${more.id ?? item}/${action}`, { method: 'POST', body, type: more.type, culture: more.culture, headers: { 'X-Api-Key': key } }).then(answer);
    return { file, item, post, call, quantity: () => Number(rows(file, 'SELECT Quantity FROM InventoryItems WHERE Id = ?', item)[0]!['Quantity']) };
}
const error = (status: number, code: string, message: string, more = {}) => [status, JSON_TYPE, JSON.stringify({ error: { code, message, ...more } })];

test('consume and restock: the answer, the rows with the key as the actor, the messages', async (t) => {
    const { file, item, post } = fixture(t);
    assert.deepEqual(await post('consume', { quantity: 4, notes: ' Paint job ' }), [200, JSON_TYPE,
        `{"id":${item},"name":"Glue \\"strong\\"","sku":"G-1","change":"consume","amount":4,"previousQuantity":9,"quantity":5,"isLowStock":true}`]);
    assert.deepEqual(await post('restock', { quantity: 6, notes: '  ' }), [200, JSON_TYPE,
        `{"id":${item},"name":"Glue \\"strong\\"","sku":"G-1","change":"restock","amount":6,"previousQuantity":5,"quantity":11,"isLowStock":false}`]);
    assert.deepEqual(rows(file, 'SELECT ChangeType, Quantity, UserId, Username, Notes FROM StockMovements ORDER BY Id'), [
        { ChangeType: 'Consume', Quantity: 4, UserId: null, Username: 'api:shop', Notes: 'Paint job' },
        { ChangeType: 'Restock', Quantity: 6, UserId: null, Username: 'api:shop', Notes: null }]);
    assert.deepEqual(rows(file, 'SELECT UserId, Username, Details FROM ActivityLogs ORDER BY Id'), [
        { UserId: null, Username: 'api:shop', Details: `Consumed 4x 'Glue "strong"': Paint job` }, { UserId: null, Username: 'api:shop', Details: `Restocked 6x 'Glue "strong"'` }]);
    assert.deepEqual(rows(file, 'SELECT Name FROM Notifications ORDER BY Id').map((r) => r['Name']), ['item.consumed', 'lowstock', 'item.lowstock', 'item.restocked']);
});

test('the refusals in their order, English for every visitor, and nothing is written', async (t) => {
    const { file, item, post, quantity } = fixture(t);
    const drill = addItem(file, 'Drill', { type: 1, quantity: 3 });
    sql(file, 'UPDATE InventoryItems SET CheckedOutCount = 0, LostCount = 0, OutForMaintenanceCount = 0 WHERE Id = ?', drill);
    const kit = addItem(file, 'Set', { type: 2, quantity: 0 });
    const notJson = error(400, 'INVALID_REQUEST', 'The request body is not valid JSON. Expected {"quantity": 1, "notes": "optional"}.');
    const type = error(400, 'INVALID_REQUEST', 'Content-Type must be application/json.');
    for (const action of ['consume', 'restock']) {
        assert.deepEqual(await post(action, 'null'), error(400, 'INVALID_REQUEST', 'A JSON request body is required.'));
        for (const bad of ['', '{', '[]', '{"quantity":1.5}', '{"quantity":"x"}', '{"quantity":null}', '{"quantity":1,"notes":5}', '{"quantity":2147483648}'])
            assert.deepEqual(await post(action, bad), notJson, bad);
        for (const wrong of [null, 'text/plain', 'application/x-www-form-urlencoded', 'application/json; charset=nonsense'])
            assert.deepEqual(await post(action, '{"quantity":1}', { type: wrong }), type, String(wrong));
        for (const none of ['{}', '{"quantity":0}', '{"quantity":-2}'])
            assert.deepEqual(await post(action, none, { id: 999 }), error(400, 'INVALID_QUANTITY', 'quantity must be a whole number greater than zero.'), none);
        assert.deepEqual(await post(action, { quantity: 1, notes: 'x'.repeat(501) }, { id: 999 }), error(400, 'INVALID_REQUEST', 'notes must be 500 characters or fewer.'));
        assert.deepEqual(await post(action, { quantity: 1 }, { id: 999 }), error(404, 'ITEM_NOT_FOUND', 'No item with that id or SKU exists.'));
        assert.deepEqual(await post(action, { quantity: 1 }, { id: 'x' }), [404, null, '']);
        assert.deepEqual(await post(action, { quantity: 1 }, { id: drill }), error(409, 'NOT_CONSUMABLE', "'Drill' is a reusable item. The API only handles consumables."));
        assert.deepEqual(await post(action, { quantity: 1 }, { id: kit }), error(409, 'NOT_CONSUMABLE', "'Set' is a kit item. The API only handles consumables."));
    }
    assert.deepEqual(await post('consume', { quantity: 999 }, { culture: 'de' }),
        error(409, 'INSUFFICIENT_QUANTITY', 'Only 9 in stock. Cannot consume 999.', { requested: 999, available: 9 }));
    assert.deepEqual(await post('restock', { quantity: 2_147_483_640 }, { culture: 'de' }), error(409, 'CONFLICT', 'Quantity must be at most 2147483647.'));
    assert.equal(quantity(), 9);
    for (const table of ['StockMovements', 'ActivityLogs', 'Notifications']) assert.deepEqual(rows(file, `SELECT * FROM ${table}`), [], table);
    // As .NET read them: a quantity sent as text counts, and 500 characters are allowed
    assert.equal((await post('consume', { quantity: '4', notes: 'x'.repeat(500) }))[0], 200);
    assert.deepEqual([quantity(), item > 0], [5, true]);
});

test('not in time: 503 DATABASE_BUSY in the envelope and a warning, nothing booked; any other error stays a 500', async (t) => {
    const { file, item, quantity } = fixture(t);
    const { key } = addKey(file, 'busy');
    const lines: unknown[] = [];
    const failing = (error: Error) => stepApp(file, undefined, (db) => ({ ...db, write: () => Promise.reject(error) }), { log: (level, msg) => lines.push([level, msg]) });
    const send = (app: ReturnType<typeof stepApp>, action: string) =>
        app.call(`/api/v1/consumables/${item}/${action}`, { method: 'POST', body: { quantity: 1 }, headers: { 'X-Api-Key': key } }).then(answer);
    // Held back past the deadline, as during a long restore: the real write, with a shorter deadline
    t.after(releaseWrites);
    const short = stepApp(file, undefined, (db) => ({ ...db, write: (body, options) => db.write(body, { ...options, deadlineMs: 40 }) }));
    for (const action of ['consume', 'restock']) {
        const busy = failing(Object.assign(new Error('database is locked'), { errcode: 5 }));
        const wanted = error(503, 'DATABASE_BUSY', 'The data is in use right now. Nothing was booked. Try again.');
        lines.length = 0;
        assert.deepEqual(await send(busy, action), wanted);
        assert.deepEqual(lines.at(-1), ['warn', 'a booking was not made in time']);
        holdWrites(60_000);
        assert.deepEqual(await send(short, action), wanted, 'held back');
        releaseWrites();
        assert.equal((await send(failing(new Error('disk')), action))[0], 500);
    }
    assert.equal(quantity(), 9);
});

test('a request sent on too long ago or left by its client is not booked, also when it was waiting for the lock', async (t) => {
    t.after(releaseWrites);
    const { file, item, call, quantity } = fixture(t);
    const { key } = addKey(file, 'gone');
    const send = (action: string, signal?: AbortSignal, headers: Record<string, string> = {}) =>
        call(`/api/v1/consumables/${item}/${action}`, { method: 'POST', body: { quantity: 1 }, headers: { 'X-Api-Key': key, ...headers }, signal }).then((r) => r.status);
    for (const action of ['consume', 'restock']) {
        assert.equal(await send(action, AbortSignal.abort()), 503);
        // Sent on 12 s ago or more, with the connection still open, or without the time
        for (const headers of [sentAgo(12_000), { [SENT_HEADER]: '' }]) assert.equal(await send(action, undefined, headers), 503);
        const request = new AbortController();
        holdWrites(60_000);
        const waiting = send(action, request.signal);
        await sleep(300); // the key check gives its own write up after 200 ms
        request.abort();
        releaseWrites();
        assert.equal(await waiting, 503, `${action}, waiting`);
    }
    assert.equal(quantity(), 9);
    assert.equal(await send('consume', new AbortController().signal), 200);
});

test('many at once: every accepted change counts once, and previousQuantity is exact', async (t) => {
    const { file, post, quantity } = fixture(t);
    const answers = await Promise.all(Array.from({ length: 30 }, (_, i) => post(i % 3 === 0 ? 'restock' : 'consume', { quantity: 1 })));
    const changes = answers.filter(([status]) => status === 200).map(([, , text]) => JSON.parse(text) as { change: string; previousQuantity: number; quantity: number });
    for (const c of changes) assert.equal(c.quantity - c.previousQuantity, c.change === 'restock' ? 1 : -1);
    assert.equal(quantity(), 9 + changes.reduce((sum, c) => sum + c.quantity - c.previousQuantity, 0));
    assert.equal(rows(file, 'SELECT Id FROM StockMovements').length, changes.length);
});
