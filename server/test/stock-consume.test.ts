// Use and restock of consumables (src/stock/consume.ts, #65 step 10a), with the consume parts of the .NET app's
// StockTransactionTests and JobNumberRecordingTests: the quantity, the line of the ledger, the log and the messages, the
// low stock notice, and the refusals.
// Runs on both databases: only a column of SQLite could hold 7.0 for a whole number
import assert from 'node:assert/strict';
import test from 'node:test';
import { whoKey } from '../src/audit/who.ts';
import { NotEnough, type StockChange } from '../src/stock/change.ts';
import { consume, restock } from '../src/stock/consume.ts';
import { POSTGRES } from './any-db.ts';
import { NOW_TEXT, refusal, rows, stock } from './stock-helpers.ts';

type Stock = ReturnType<typeof stock>;
const use = (s: Stock, itemId: number, quantity: number, more: Partial<Parameters<typeof consume>[1]> = {}) =>
    s.book((c) => consume(c, { itemId, quantity, notes: null, ...more }));
const add = (s: Stock, itemId: number, quantity: number, notes: string | null = null) => s.book((c) => restock(c, { itemId, quantity, notes }));

test('consume: the quantity, the ledger with client and job, the log and the event', async (t) => {
    const s = stock(t);
    const screws = s.consumable('Screws', 100);
    s.client(4, 'K-10', 'Ada', 'Lovelace');
    assert.equal((await use(s, screws, 4, { notes: 'for the door', jobNumber: ' J-8 ', clientId: 4 })).quantity, 96);
    assert.deepEqual([s.item(screws)['Quantity'], s.item(screws)['UpdatedAt']], [96, NOW_TEXT]);
    const { Id: _, ...movement } = s.movements()[0]!;
    assert.deepEqual(movement, {
        InventoryItemId: screws, ChangeType: 'Consume', Quantity: 4, Timestamp: NOW_TEXT, UserId: 1, Username: 'alex', Notes: 'for the door',
        JobNumber: 'J-8', ClientId: 4, UsedBy: 'Ada Lovelace', KitCheckoutId: null,
    });
    assert.equal(s.logs()[0]!['Details'], "Consumed 4x 'Screws' for 'Ada Lovelace' (job J-8): for the door");
    assert.deepEqual(rows(s.file, 'SELECT Kind, Name, Payload FROM Notifications'), [{
        Kind: 'event', Name: 'item.consumed',
        Payload: `{"item":{"id":${screws},"name":"Screws","sku":null,"quantity":96},"actor":"alex","quantity":4,"notes":"for the door"}`,
    }]);
    await use(s, screws, 1, { usedBy: 'Sam' });
    assert.deepEqual([s.movements()[1]!['ClientId'], s.movements()[1]!['UsedBy'], s.logs()[1]!['Details']], [null, 'Sam', "Consumed 1x 'Screws'"]);
});

test('consume: at or below the minimum the notice and the event of low stock follow', async (t) => {
    const s = stock(t);
    const screws = s.consumable('Screws', 6, 4), none = s.consumable('Nails', 3, 0);
    await use(s, screws, 1);
    assert.deepEqual(s.messages().map((m) => m[1]), ['item.consumed']);
    await use(s, screws, 1);
    assert.deepEqual(s.messages().slice(2), [
        ['notice', 'lowstock', { itemId: screws, item: 'Screws', available: 4, minimum: 4 }],
        ['event', 'item.lowstock', { item: { id: screws, name: 'Screws', sku: null, quantity: 4 }, available: 4, minimum: 4 }],
    ]);
    await use(s, none, 3);
    assert.equal(s.messages().at(-1)![1], 'item.consumed', 'a minimum of 0 never warns');
});

test('restock: the quantity, the ledger, the log and the event', async (t) => {
    const s = stock(t);
    const screws = s.consumable('Screws', 5, 10);
    assert.equal((await add(s, screws, 3, 'delivery')).quantity, 8);
    await s.book((c) => restock(c, { itemId: screws, quantity: 1, notes: null }), { actor: whoKey({ id: 1, name: 'shop' }) });
    assert.equal(s.item(screws)['Quantity'], 9);
    assert.deepEqual(s.movements().map((m) => [m['ChangeType'], m['Quantity'], m['UserId'], m['Username'], m['Notes'], m['JobNumber'], m['ClientId'], m['UsedBy']]),
        [['Restock', 3, 1, 'alex', 'delivery', null, null, null], ['Restock', 1, null, 'api:shop', null, null, null, null]]);
    assert.deepEqual(s.logs().map((l) => [l['Details'], l['UserId']]), [["Restocked 3x 'Screws': delivery", 1], ["Restocked 1x 'Screws'", null]]);
    assert.deepEqual(s.messages()[0], ['event', 'item.restocked',
        { item: { id: screws, name: 'Screws', sku: null, quantity: 8 }, actor: 'alex', quantity: 3, notes: 'delivery' }]);
    assert.equal(s.messages().length, 2, 'no low stock notice');
});

test('the refusals in their order, and nothing is written', async (t) => {
    const s = stock(t);
    const screws = s.consumable('Screws', 5), drill = s.reusable('Drill', 5);
    const before = s.everything();
    for (const quantity of [0, -3]) {
        assert.equal(await refusal(use(s, 999, quantity)), 'Quantity must be at least 1.');
        assert.equal(await refusal(add(s, 999, quantity)), 'Quantity must be at least 1.');
    }
    assert.equal(await refusal(use(s, 999, 1)), 'Item not found.');
    assert.equal(await refusal(add(s, 999, 1)), 'Item not found.');
    assert.equal(await refusal(use(s, drill, 9)), 'Use checkout/checkin for reusable items.');
    assert.equal(await refusal(add(s, drill, 1)), 'Restock is only for consumable items. Edit quantity directly for reusable items.');
    await assert.rejects(use(s, screws, 6, { clientId: 99 }), (error: NotEnough) => error instanceof NotEnough
        && error.message === 'Only 5 in stock. Cannot consume 6.' && error.requested === 6 && error.available === 5);
    assert.equal(await refusal(use(s, screws, 5, { clientId: 99 })), 'Client not found.');
    assert.equal(s.everything(), before);
});

test('a restock above the largest int is refused; up to it, it is booked', async (t) => {
    const s = stock(t);
    const screws = s.consumable('Screws', 2_147_483_640);
    assert.equal(await refusal(add(s, screws, 8)), 'Quantity must be at most 2147483647.');
    assert.equal(s.item(screws)['Quantity'], 2_147_483_640);
    await add(s, screws, 7);
    assert.equal(s.item(screws)['Quantity'], 2_147_483_647);
    // A column of PostgreSQL holds nothing but whole numbers
    if (!POSTGRES) assert.equal(rows(s.file, 'SELECT typeof(Quantity) AS t FROM InventoryItems')[0]!['t'], 'integer');
});

test('a throw after the last write leaves no row and no message', async (t) => {
    const s = stock(t);
    const screws = s.consumable('Screws', 5, 5);
    const before = s.everything();
    const book = (body: (c: StockChange) => unknown) => refusal(s.book((c) => {
        body(c);
        throw new Error('broken');
    }));
    assert.equal(await book((c) => consume(c, { itemId: screws, quantity: 1, notes: null })), 'broken');
    assert.equal(await book((c) => restock(c, { itemId: screws, quantity: 1, notes: null })), 'broken');
    assert.equal(s.everything(), before);
});

test('uses and deliveries at the same time add up, in the quantity and in the ledger', async (t) => {
    const s = stock(t);
    const screws = s.consumable('Screws', 10);
    const results = await Promise.allSettled(Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? use(s, screws, 3) : add(s, screws, 1))));
    assert.ok(results.some((r) => r.status === 'rejected'), 'some were refused');
    const sum = Number(rows(s.file, "SELECT sum(CASE ChangeType WHEN 'Restock' THEN Quantity ELSE -Quantity END) AS n FROM StockMovements")[0]!['n']);
    assert.equal(s.item(screws)['Quantity'], 10 + sum);
    assert.ok(Number(s.item(screws)['Quantity']) >= 0);
});
