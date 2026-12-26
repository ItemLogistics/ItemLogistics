// The history of one item in its window (#236, modules/audit/routes.ts): who may read it, only its own entries of this data, fifty at a
// time, what a Manager never gets to see, and the entries of the people who are gone.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { asSqlite } from '../src/db/sqlite.ts';
import type { Addition } from '../src/audit/chain.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { itemHistory } from '../src/modules/audit/routes.ts';
import { about, add, ALEX, changed, KEY, MINUTE, SAM, T0, take, within } from './audit-report-helpers.ts';
import { reportDb, reusable, textsOf, type Seed } from './report-helpers.ts';
import { answer, JSON_TYPE, stepApp } from './step7-helpers.ts';

interface Entry { id: number; at: string; user: string | null; origin: string; action: string; changes: string[] }
interface History { entries: Entry[]; more: number | null; newest: boolean }
const PATH = '/api/inventory/item/1/audit', EMPTY = (status: number) => [status, null, ''];

function site(t: TestContext, module = 'true'): { seed: Seed; call: ReturnType<typeof stepApp>['call']; read: (path?: string, options?: object) => Promise<History> } {
    const seed = reportDb(t);
    seed.run(`INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.audit.enabled', '${module}', '2026-01-01'), ('general.timezone', 'Europe/Berlin', '2026-01-01')`);
    for (const [Id, Name] of [[1, 'Drill'], [2, 'Saw']] as const) seed.add('InventoryItems', reusable(Name, { Id }));
    const { call } = stepApp(seed.file);
    return { seed, call, read: async (path = PATH, options = {}) => (await call(path, options)).json() as Promise<History> };
}

test('for Admin and Manager alone, with the key; not there while the module is off; without a database 503', async (t) => {
    const { seed, call } = site(t);
    add(seed, ALEX, T0, about('InventoryItem', 1));
    assert.equal((await call(PATH, { key: null })).status, 401);
    assert.deepEqual(await answer(await call(PATH, { roles: null })), EMPTY(403));
    for (const roles of ['Staff', 'Viewer', 'Staff,Viewer', '', 'admin']) assert.deepEqual(await answer(await call(PATH, { roles })), EMPTY(403), roles);
    const [admin, manager] = [await answer(await call(PATH)), await answer(await call(PATH, { roles: 'Manager' }))];
    assert.deepEqual([admin[0], admin[1], admin], [200, JSON_TYPE, manager]);
    assert.equal((await stepApp(null).call(PATH)).status, 503);
    const off = site(t, 'false');
    for (const roles of ['Admin', 'Manager']) assert.deepEqual(await answer(await off.call(PATH, { roles })), EMPTY(404), roles);
});

test('an unknown item and a deleted one: 404 with a text; a number that is none: 404, a bad place to go on: 400', async (t) => {
    const { seed, call } = site(t);
    add(seed, ALEX, T0, about('InventoryItem', 9, 'Deleted'));
    assert.deepEqual(await answer(await call('/api/inventory/item/9/audit')), [404, JSON_TYPE, '{"error":"Item not found."}']);
    assert.deepEqual(await (await call('/api/inventory/item/9/audit', { culture: 'de' })).json(), { error: 'Artikel nicht gefunden.' });
    for (const id of ['x', '1.0', '2147483648']) assert.deepEqual(await answer(await call(`/api/inventory/item/${id}/audit`)), EMPTY(404), id);
    for (const before of ['', 'x', '1.5', '2147483648']) assert.deepEqual(await answer(await call(`${PATH}?before=${before}`)), EMPTY(400), before);
    assert.deepEqual(await answer(await call(PATH)), [200, JSON_TYPE, '{"entries":[],"more":null,"newest":true}']);
});

test('who did what of this item and what changed, in the language of the visitor; nothing of anything else, and nothing taken over', async (t) => {
    const { seed, read } = site(t);
    seed.add('Clients', { Id: 7, FirstName: 'Nadia', LastName: 'Roth' });
    add(seed, ALEX, T0, changed('InventoryItem', 1, 'InventoryItems', { Name: 'Drill', Quantity: 5 }, { Name: 'Drill <b>', Quantity: 8 }));
    add(seed, SAM, T0 + MINUTE, changed('InventoryItem', 1, 'CheckoutRecords', undefined, { ClientId: 7, CheckedOutAt: '2026-06-01 12:01:30' }, {}, 'CheckOut'));
    add(seed, KEY, T0 + 2 * MINUTE, about('InventoryItem', 1, 'Consume', { name: 'Drill', rows: [] }));
    // The number of another thing, another item, the server, and the same number in the data before a restore
    add(seed, ALEX, T0 + 3 * MINUTE, changed('User', 1, 'Users', { Role: 3 }, { Role: 1 }), changed('AppSetting', 1, 'AppSettings', { Value: 'a' }, { Value: 'b' }),
        about('InventoryItem', 2), about('Client', 1), about('Server', null, 'Exported', { rows: [], values: { list: 'audit', item: 1 } }));
    take(seed, '2026-05-01 08:00:00', { user: 2, username: 'eve', type: 'InventoryItem', id: 1, data: { name: 'Other', rows: [] } });
    assert.deepEqual(await read(PATH, { roles: 'Manager' }), { entries: [
        { id: 3, at: '2026-06-01T12:02:00.000Z', user: 'shop', origin: 'Public API', action: 'Consume', changes: [] },
        { id: 2, at: '2026-06-01T12:01:00.000Z', user: 'sam', origin: 'Terminal', action: 'CheckOut', changes: ['Date Out: Jun 1, 2026 14:01', 'Client: Nadia Roth'] },
        { id: 1, at: '2026-06-01T12:00:00.000Z', user: 'alex', origin: 'Page', action: 'Updated', changes: ['Name: Drill → Drill <b>', 'Quantity: 5 → 8'] },
    ], more: null, newest: true });
    const german = await read(PATH, { culture: 'de' });
    assert.deepEqual(german.entries.map(({ origin, action }) => [origin, action]), [['Öffentliche API', 'Verbraucht'], ['Terminal', 'Ausgeliehen'], ['Seite', 'Geändert']]);
    assert.deepEqual(german.entries.at(-1)!.changes, ['Name: Drill → Drill <b>', 'Menge: 5 → 8']);
    assert.deepEqual((await read('/api/inventory/item/2/audit')).entries.map(({ id }) => id), [6]);
    // Without a zone of the site the page shows the time of the device: the line says which one it is in
    seed.run("DELETE FROM AppSettings WHERE Key = 'general.timezone'");
    assert.match((await read()).entries[1]!.changes[0]!, /^Date Out: Jun 1, 2026 \d\d:\d\d \(.+\)$/);
});

test('a deleted client keeps no name, and a hosted site names its provider to nobody', async (t) => {
    const { seed, read } = site(t);
    const first = within(seed, (db) => Number(db.prepare('SELECT min(Id) AS id FROM Users WHERE Role = 0').get()!['id']));
    add(seed, { ...ALEX, id: first }, T0, changed('InventoryItem', 1, 'CheckoutRecords', undefined, { ClientId: 7 }, {}, 'CheckOut'));
    assert.deepEqual((await read()).entries[0]!.changes, ['Client: Client 7 (deleted)']);
    const hosted = await seed.read((db) => itemHistory(db, 1, { texts: textsOf('en'), before: null, hosted: true })) as unknown as History;
    assert.equal(hosted.entries[0]!.user, 'Hosting provider');
});

test('fifty at a time, each entry once, also with the entries of other items between them', async (t) => {
    const { seed, read } = site(t);
    const all: Addition[] = Array.from({ length: 240 }, (_, i) => about('InventoryItem', i % 2 + 1));
    for (const entry of all.slice(0, 120)) add(seed, ALEX, T0, entry);
    add(seed, ALEX, T0 + MINUTE, ...all.slice(120));    // one change of many items is not folded here
    const found: number[] = [], sizes: number[] = [];
    for (let more: number | null = null, first = true; first || more !== null; first = false) {
        const page: History = await read(more === null ? PATH : `${PATH}?before=${more}`);
        assert.equal(page.newest, first);
        found.push(...page.entries.map(({ id }) => id));
        sizes.push(page.entries.length);
        more = page.more;
    }
    assert.deepEqual(sizes, [50, 50, 20]);
    assert.deepEqual(found, Array.from({ length: 120 }, (_, i) => 239 - 2 * i));
});

test('the entry to go on behind is gone, or its number is now that of something else: from the newest on, and the answer says so', async (t) => {
    const { seed, read } = site(t);
    add(seed, ALEX, T0, about('InventoryItem', 1), about('InventoryItem', 2), about('Client', 1), about('InventoryItem', 1));
    const said = async (before: number): Promise<unknown[]> => {
        const { entries, more, newest } = await read(`${PATH}?before=${before}`);
        return [entries.map(({ id }) => id), more, newest];
    };
    assert.deepEqual(await said(4), [[1], null, false]);
    assert.deepEqual(await said(1), [[], null, false], 'nothing behind the first one');
    for (const before of [99, 0, -1, 2, 3]) assert.deepEqual(await said(before), [[4, 1], null, true], String(before));
    // One of the other data about an item with the same number is not of this list either
    const taken = take(seed, '2026-06-01 12:00:00', { type: 'InventoryItem', id: 1 });
    assert.deepEqual(await said(taken), [[4, 1], null, true]);
});

test('a loan that gets its piece later, and a piece with another number since, change nothing in what an older entry says', async (t) => {
    const { seed, read } = site(t), db = dbAccess(seed.file);
    const change = (sql: string): Promise<void> => db.write(ALEX, (d) => asSqlite(d).exec(sql));
    for (const [Id, SerialNumber] of [[1, 'X-1'], [2, 'Y-2']] as const) seed.add('ItemUnits', { Id, InventoryItemId: 1, SerialNumber, SerialKey: SerialNumber, CreatedAt: '2026-01-01 00:00:00' });
    seed.add('CheckoutRecords', { Id: 5, InventoryItemId: 1, CheckedOutBy: 'Sam', Quantity: 2, CheckedOutAt: '2026-01-02 10:00:00', IsLost: 0 });
    await change('UPDATE CheckoutRecords SET Quantity = 1 WHERE Id = 5');
    await change('UPDATE CheckoutRecords SET UnitId = 1 WHERE Id = 5');
    await change('UPDATE CheckoutRecords SET IsLost = 1 WHERE Id = 5');
    const before = (await read()).entries.map(({ changes }) => changes);
    assert.deepEqual(before, [['S/N X-1, Lost: no → yes'], ['Serial number: set to X-1'], ['Quantity of the checkout: 2 → 1']]);
    await change("UPDATE ItemUnits SET SerialNumber = 'Z-9', SerialKey = 'Z-9' WHERE Id = 1");
    await change('UPDATE CheckoutRecords SET UnitId = 2 WHERE Id = 5');
    assert.deepEqual((await read()).entries.slice(2).map(({ changes }) => changes), before);
});

test('many long entries are put into words with the event loop free in between, and not to the end for someone who is gone', async (t) => {
    const { seed } = site(t), rows = Array.from({ length: 200 }, (_, i) => ({ table: 'CheckoutRecords', id: i + 1, old: { Quantity: 2, Notes: 'x'.repeat(100) }, new: { Quantity: 1, Notes: 'y'.repeat(100) } }));
    add(seed, ALEX, T0, ...Array.from({ length: 50 }, () => about('InventoryItem', 1, 'CheckOut', { name: 'Drill', rows })));
    const gone = new AbortController(), history = seed.read((db) => {
        setImmediate(() => gone.abort());
        return itemHistory(db, 1, { texts: textsOf('en'), before: null, hosted: false, signal: gone.signal });
    });
    await assert.rejects(history, { name: 'AbortError' });
});

test('an entry of very many lines says how many more there are', async (t) => {
    const { seed, read } = site(t);
    const rows = Array.from({ length: 250 }, (_, i) => ({ table: 'CheckoutRecords', id: i + 1, new: { Quantity: 1 } }));
    add(seed, ALEX, T0, about('InventoryItem', 1, 'CheckOut', { name: 'Drill', rows }));
    const { changes } = (await read()).entries[0]!;
    assert.deepEqual([changes.length, changes.at(-1)], [201, '... and 50 more']);
});
