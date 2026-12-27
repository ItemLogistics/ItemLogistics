// GET /api/forecast in Node (src/modules/forecast, #65 step 7e; how the window is read: module-settings.test.ts): the
// consumes since the cutoff, consumables only, the order, the doubles as .NET writes them, and the two dates clamped
// where .NET threw (#65); the roles and the module switch.
import assert from 'node:assert/strict';
import test from 'node:test';
import { efDate } from '../src/db/db.ts';
import { MAX_MS, MIN_MS } from '../src/modules/forecast/routes.ts';
import type { At } from './any-db.ts';
import { addItem, answer, DAY, JSON_TYPE, NOW, setting, sql, stepApp, stepDb } from './step7-helpers.ts';

const consume = (file: At, item: number, quantity: number, at: number, type = 'Consume', kitCheckout: number | null = null) =>
    sql(file, 'INSERT INTO StockMovements (InventoryItemId, ChangeType, Quantity, Timestamp, KitCheckoutId) VALUES (?, ?, ?, ?, ?)', item, type, quantity, efDate(new Date(at)), kitCheckout);

interface Row { id: number; name: string; quantity: number; avgDailyUse: number; daysRemaining: number; runOutDate: string }

test('the roles, the module switch, no database', async (t) => {
    const file = stepDb(t, 'forecast');
    const { call } = stepApp(file);
    for (const roles of ['Admin', 'Manager', 'Staff,Manager']) assert.deepEqual(await answer(await call('/api/forecast', { roles })), [200, JSON_TYPE, '[]']);
    for (const roles of ['', 'Staff', 'Viewer', 'admin', null]) assert.deepEqual(await answer(await call('/api/forecast', { roles })), [403, null, '']);
    assert.equal((await call('/api/forecast', { key: null })).status, 401);
    assert.equal((await stepApp(null).call('/api/forecast')).status, 503);
    setting(file, 'module.forecast.enabled', 'True');
    assert.deepEqual(await answer(await call('/api/forecast')), [404, null, '']);
});

test('the consumes since the cutoff (inclusive) of consumables, by days left, ties in id order', async (t) => {
    const file = stepDb(t, 'forecast');
    setting(file, 'module.forecast.windowdays', '10');
    const paper = addItem(file, 'Paper', { quantity: 30 });
    const tieB = addItem(file, 'Tie B', { quantity: 7 });
    const tieA = addItem(file, 'Tie A', { quantity: 7 });
    const tool = addItem(file, 'Tool', { quantity: 1, type: 1 });
    const unused = addItem(file, 'Unused', { quantity: 1 });
    const empty = addItem(file, 'Empty', { quantity: 0 });
    consume(file, paper, 3, NOW - 10 * DAY); // at the cutoff: counted
    consume(file, paper, 50, NOW - 10 * DAY - 1); // before it: not counted
    consume(file, tieB, 1, NOW - DAY);
    consume(file, tieA, 1, NOW - DAY);
    consume(file, tool, 5, NOW - DAY); // a reusable: left out
    consume(file, unused, 5, NOW - DAY, 'consume'); // not exactly 'Consume'
    consume(file, unused, 5, NOW - DAY, 'Restock');
    consume(file, empty, 2, NOW - DAY);
    const { call } = stepApp(file);
    const res = await call('/api/forecast', { roles: 'Manager' });
    const text = await res.text();
    const rows = JSON.parse(text) as Row[];
    assert.deepEqual(rows.map((r) => [r.name, r.avgDailyUse, r.daysRemaining]), [['Empty', 0.2, 0], ['Paper', 0.3, 100], ['Tie B', 0.1, 70], ['Tie A', 0.1, 70]]
        .sort((a, b) => (a[2] as number) - (b[2] as number)));
    assert.match(text, /"avgDailyUse":0.3,"daysRemaining":100,"runOutDate":"2027-03-25T12:00:00.000Z"/);
    assert.deepEqual(rows.map((r) => r.id), [empty, tieB, tieA, paper]);
});

test('what came back unused with a kit was not used', async (t) => {
    const file = stepDb(t, 'forecast');
    const screws = addItem(file, 'Screws', { quantity: 100 }), glue = addItem(file, 'Glue', { quantity: 8 }), tape = addItem(file, 'Tape', { quantity: 5 });
    consume(file, screws, 100, NOW - 3 * DAY, 'Consume', 1);
    consume(file, screws, 90, NOW - DAY, 'Restock', 1);
    // One that went out before the window: what came back of it is not taken off what others used since
    consume(file, glue, 50, NOW - 31 * DAY, 'Consume', 2);
    consume(file, glue, 40, NOW - DAY, 'Restock', 2);
    consume(file, glue, 6, NOW - DAY);
    // Everything came back, and the delivery of new ones is no return
    consume(file, tape, 5, NOW - 2 * DAY, 'Consume', 3);
    consume(file, tape, 5, NOW - DAY, 'Restock', 3);
    consume(file, screws, 7, NOW - DAY, 'Restock');
    const rows = await (await stepApp(file).call('/api/forecast')).json() as Row[];
    assert.deepEqual(rows.map((r) => [r.name, r.avgDailyUse, Math.round(r.daysRemaining)]), [['Glue', 0.2, 40], ['Screws', 10 / 30, 300]]);
});

test('doubles as .NET writes them, and the run-out date cut to the millisecond', async (t) => {
    const file = stepDb(t, 'forecast');
    const item = addItem(file, 'Paper', { quantity: 1 });
    consume(file, item, 3, NOW - DAY); // 3 / 30 = 0.1; 1 / 0.1 = 10
    const other = addItem(file, 'Glue', { quantity: 2 });
    consume(file, other, 7, NOW - DAY); // 7 / 30 = 0.23333333333333334; 2 / that = 8.571428571428571
    const { call } = stepApp(file);
    const text = await (await call('/api/forecast')).text();
    assert.match(text, /"avgDailyUse":0.23333333333333334,"daysRemaining":8.571428571428571,"runOutDate":"2026-12-24T01:42:51.428Z"/);
    assert.match(text, /"avgDailyUse":0.1,"daysRemaining":10,"runOutDate":"2026-12-25T12:00:00.000Z"/);
});

test('the dates .NET could not hold are clamped (#65); a use past 32 bits answers 500', async (t) => {
    const file = stepDb(t, 'forecast');
    setting(file, 'module.forecast.windowdays', '2147483647'); // the cutoff would be before the year 1
    const far = addItem(file, 'Far', { quantity: 2147483647 });
    const down = addItem(file, 'Down', { quantity: -2147483648 });
    consume(file, far, 1, NOW - DAY);
    consume(file, down, 1, NOW - DAY);
    consume(file, down, 1, MIN_MS); // at the clamped cutoff, 0001-01-01 00:00:00: counted
    const { call } = stepApp(file);
    const rows = await (await call('/api/forecast')).json() as Row[];
    assert.deepEqual(rows.map((r) => [r.name, r.runOutDate]), [['Down', new Date(MIN_MS).toISOString()], ['Far', new Date(MAX_MS).toISOString()]]);
    consume(file, far, 2147483647, NOW - DAY);
    assert.equal((await call('/api/forecast')).status, 500);
});
