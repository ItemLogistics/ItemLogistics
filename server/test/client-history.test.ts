// What one client had (#65 step 9, modules/clients/history.ts): the used consumables in its window (the cases of the .NET
// app's client tests), the JSON with every member, the file of each state, its name, the roles and the database gone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { At } from './any-db.ts';
import { CONSUMABLE, KIT, REUSABLE, add, addClient, addItem, addRecord, addUnit } from './stock-read-helpers.ts';
import { signinDb } from './signin-helpers.ts';
import { answer, JSON_TYPE, setting, stepApp } from './step7-helpers.ts';

// 23:30 UTC: already the next day in Berlin
const LATE = Date.UTC(2026, 2, 2, 23, 30);
const [MUELLER, ACME] = [1, 2], [SCREWS, CASE, DRILL] = [1, 2, 3];
interface Row { id: number; quantity: number; itemName: string; standing: string; kitName: string | null }
type Moves = readonly (readonly [type: 'Consume' | 'Restock', quantity: number, client: number | null, kit?: number])[];

function seeded(t: { after(fn: () => void): void }, moves: Moves = []): At {
    const file = signinDb(t);
    addClient(file, MUELLER, 'Müller', 'GmbH', { Number: 'K-100' });
    addClient(file, ACME, 'Acme', null);
    addItem(file, SCREWS, CONSUMABLE, { Name: 'Screws', Quantity: 500 });
    addItem(file, CASE, KIT, { Name: 'Case' });
    addItem(file, DRILL, REUSABLE, { Name: 'Drill', SKU: 'DR-1', Location: 'Shelf 1', Quantity: 9 });
    for (const Id of [1, 2]) add(file, 'KitCheckouts', { Id, KitItemId: CASE, CheckedOutBy: 'Müller', Quantity: 1, CheckedOutAt: '2026-03-01 08:00:00', IsLost: 0, NeedsReconciliation: 0 });
    moves.forEach(([ChangeType, Quantity, ClientId, KitCheckoutId = null], i) => add(file, 'StockMovements',
        { InventoryItemId: SCREWS, ChangeType, Quantity, Timestamp: `2026-03-01 08:00:0${i}`, ClientId, KitCheckoutId }));
    return file;
}
const windowOf = async (file: At, client: number, roles = 'Viewer'): Promise<string[]> =>
    (await (await stepApp(file, LATE).call(`/api/clients/${client}/history`, { roles })).json() as Row[])
        .map((r) => `${r.quantity} ${r.itemName} ${r.standing} ${r.kitName ?? ''}`.trim());

/** One checkout in each state, the last that ended first in the list but the one still out. */
function states(file: At): void {
    const shared = { ClientId: MUELLER, CheckedOutAt: '2026-02-20 10:00:00' };
    addRecord(file, 1, DRILL, { ...shared, CheckedInAt: '2026-02-21 10:00:00' });
    addRecord(file, 2, DRILL, { ...shared, IsLost: 1, CheckedInAt: '2026-02-22 10:00:00' });
    addRecord(file, 3, DRILL, { ...shared, IsLost: 1, CheckedInAt: '2026-02-23 10:00:00', WrittenOffAt: '2026-02-24 10:00:00.1234567', WrittenOffBy: 'kim' });
    addRecord(file, 4, DRILL, { ...shared, Quantity: 2, JobNumber: 'J-1', Notes: '\nline' });
    addRecord(file, 5, DRILL, { ...shared, CheckedInAt: '2026-02-25 10:00:00' });
    addRecord(file, 6, DRILL, { ...shared, ClientId: ACME });
}

test('used items are in the window of their client only, for every role', async (t) => {
    const file = seeded(t, [['Consume', 3, MUELLER], ['Consume', 5, null]]);
    for (const roles of ['Admin', 'Manager', 'Staff', 'Viewer']) assert.deepEqual(await windowOf(file, MUELLER, roles), ['3 Screws Used'], roles);
    for (const client of [ACME, 99, 0, -1]) assert.deepEqual(await windowOf(file, client), [], String(client));
});

test('what comes back unused with a kit is not counted', async (t) => {
    assert.deepEqual(await windowOf(seeded(t, [['Consume', 10, MUELLER, 1]]), MUELLER), ['10 Screws Used Case']);
    assert.deepEqual(await windowOf(seeded(t, [['Consume', 20, MUELLER, 1]]), MUELLER), ['20 Screws Used Case']);
    assert.deepEqual(await windowOf(seeded(t, [['Consume', 20, MUELLER, 1], ['Restock', 16, MUELLER, 1], ['Consume', 10, MUELLER, 2]]), MUELLER),
        ['10 Screws Used Case', '4 Screws Used Case']);
    assert.deepEqual(await windowOf(seeded(t, [['Consume', 20, MUELLER, 1], ['Restock', 20, MUELLER, 1]]), MUELLER), []);
});

test('sums beyond an int are exact, so one odd booking does not close the window', async (t) => {
    const most = 2_147_483_647;
    const file = seeded(t, [['Consume', most, MUELLER, 1], ['Consume', most, MUELLER, 1], ['Consume', most, MUELLER, 2], ['Consume', 9, MUELLER, 2], ['Restock', most, MUELLER, 2]]);
    assert.deepEqual(await windowOf(file, MUELLER), ['9 Screws Used Case', `${2 * most} Screws Used Case`]);
    const csv = await (await stepApp(file).call(`/api/clients/${MUELLER}/history.csv?show=Used`)).text();
    assert.ok(csv.includes(`,Screws,,${2 * most},Used,`));
});

test('a row has every member in its order, the times as the API writes them', async (t) => {
    const file = seeded(t);
    states(file);
    const { call } = stepApp(file, LATE);
    const res = await call(`/api/clients/${MUELLER}/history`, { culture: 'de' });
    assert.equal(res.headers.get('content-type'), JSON_TYPE);
    const body = await res.text(), rows = JSON.parse(body) as Row[];
    assert.deepEqual(rows.map((r) => r.id), [4, 5, 3, 2, 1]);
    const shared = { inventoryItemId: DRILL, itemName: 'Drill', itemLocation: 'Shelf 1', sku: 'DR-1', kitName: null, checkedOutBy: 'Sam', clientId: MUELLER, clientName: 'Müller GmbH' };
    assert.equal(JSON.stringify(rows[0]), JSON.stringify({
        id: 4, ...shared, quantity: 2, checkedOutAt: '2026-02-20T10:00:00.000Z', checkedInAt: null, writtenOffAt: null, writtenOffBy: null,
        jobNumber: 'J-1', notes: '\nline', standing: 'Checked out', daysOut: 10, endedAt: null, isOverdue: true,
    }));
    assert.equal(JSON.stringify(rows[2]), JSON.stringify({
        id: 3, ...shared, quantity: 1, checkedOutAt: '2026-02-20T10:00:00.000Z', checkedInAt: '2026-02-23T10:00:00.000Z', writtenOffAt: '2026-02-24T10:00:00.123Z',
        writtenOffBy: 'kim', jobNumber: null, notes: null, standing: 'Written off', daysOut: 3, endedAt: '2026-02-24T10:00:00.123Z', isOverdue: false,
    }));
    // Only the row of a numbered piece has one member more, at the end (#10)
    const piece = addUnit(file, DRILL, 'FXC');
    addRecord(file, 8, DRILL, { ClientId: MUELLER, UnitId: piece, CheckedOutAt: '2026-03-02 10:00:00' });
    const [numbered] = await (await call(`/api/clients/${MUELLER}/history`)).json() as Record<string, unknown>[];
    assert.deepEqual([numbered!['id'], Object.keys(numbered!), numbered!['serialNumber']], [8, [...Object.keys(rows[0]!), 'serialNumber'], 'FXC']);
    // An item that is gone has the request's word for it
    addRecord(file, 9, 77, { ClientId: ACME });
    const gone = await (await call(`/api/clients/${ACME}/history`, { culture: 'de' })).json() as Row[];
    assert.deepEqual(gone.map((r) => r.itemName), ['Drill', 'Unbekannt']);
});

test('the file: the rows of the asked state in the order of the window; every other show is refused', async (t) => {
    const file = seeded(t, [['Consume', 3, MUELLER]]);
    states(file);
    const { call } = stepApp(file, LATE);
    const get = (query: string, culture = 'en') => call(`/api/clients/${MUELLER}/history.csv${query}`, { roles: 'Staff', culture });
    const all = (await (await get('')).text()).trimEnd().split('\n').slice(1);
    // A cell that starts with a line feed is guarded: it stands in quotes and goes over two lines
    assert.deepEqual(all, [',Sam,Drill,DR-1,2,Checked out,2026-02-20 10:00,,J-1,"\'', 'line",,,'].concat([
        'Müller GmbH,Müller GmbH,Screws,,3,Used,2026-03-01 08:00,2026-03-01 08:00,,,,,', 'Müller GmbH,Sam,Drill,DR-1,1,Returned,2026-02-20 10:00,2026-02-25 10:00,,,,,',
        'Müller GmbH,Sam,Drill,DR-1,1,Written off,2026-02-20 10:00,2026-02-24 10:00,,,,,', 'Müller GmbH,Sam,Drill,DR-1,1,Lost,2026-02-20 10:00,2026-02-22 10:00,,,,,',
        'Müller GmbH,Sam,Drill,DR-1,1,Returned,2026-02-20 10:00,2026-02-21 10:00,,,,,']).map((l, i) => (i === 0 ? `Müller GmbH${l}` : l)));
    const lines = async (query: string): Promise<string[]> => {
        const text = await (await get(query)).text();
        return all.filter((line) => text.includes(`${line}\n`));
    };
    for (const [show, expected] of [['Returned', [all[3], all[6]]], ['1', [all[3], all[6]]], ['%20Returned%20', [all[3], all[6]]], ['Lost', [all[5]]], ['WrittenOff', [all[4]]],
        ['Used', [all[2]]], ['Out', all.slice(0, 2)], ['All', all], ['5', all]] as const)
        assert.deepEqual(await lines(`?show=${show}`), expected, show);
    assert.deepEqual(await lines('?SHOW=Lost'), [all[5]]);
    for (const query of ['?show=', '?show', '?show=returned', '?show=foo', '?show=7', '?show=-1', '?show=1.0', '?show=Returned,Lost', '?show=Out,Lost', '?show=1,2',
        '?show=Out&show=Lost', '?show=Lost&show=Lost'])
        assert.deepEqual(await answer(await get(query)), [400, null, ''], query);
    assert.match(await (await get('?show=Lost', 'de')).text(), /^Client;Person;Item;SKU;Quantity;Status;/);
});

test('a part in a machine of the client is not what the client borrowed: the window and the file are as without it (#11)', async (t) => {
    const file = seeded(t, [['Consume', 3, MUELLER]]);
    states(file);
    const { call } = stepApp(file, LATE);
    const all = async (): Promise<string[]> => Promise.all(['', '.csv', '.csv?show=Out', '.csv?show=Lost'].map(async (path) => (await call(`/api/clients/${MUELLER}/history${path}`)).text()));
    const before = await all(), laptop = addUnit(file, DRILL, 'L-1');
    add(file, 'ClientMachines', { Id: 1, ClientId: MUELLER, Name: 'PC', Number: 'P-1', NumberKey: 'P-1', CreatedAt: '2026-02-01 10:00:00' });
    const part = { CheckedOutBy: 'PC (S/N P-1)', CheckedOutAt: '2026-02-20 10:00:00', InstalledInClientMachineId: 1 };
    addRecord(file, 20, DRILL, part);
    addRecord(file, 21, DRILL, { ...part, IsLost: 1, CheckedInAt: '2026-02-21 10:00:00' });
    assert.deepEqual(await all(), before);
    // A laptop that is lent is listed, what is in it is not
    addRecord(file, 22, DRILL, { ClientId: MUELLER, UnitId: laptop, CheckedOutAt: '2026-03-01 10:00:00' });
    addRecord(file, 23, DRILL, { ...part, InstalledInClientMachineId: null, InstalledInUnitId: laptop });
    assert.deepEqual((JSON.parse((await all())[0]!) as Row[]).map((r) => r.id).filter((id) => id >= 20), [22]);
    for (const show of ['Installed', 'People', 'InCheck', '6', '7', '8'])
        assert.deepEqual(await answer(await call(`/api/clients/${MUELLER}/history.csv?show=${show}`)), [400, null, ''], show);
});

test('the file is named after the client and the day in the time zone of the site', async (t) => {
    const file = seeded(t);
    for (const [zone, day] of [['Europe/Berlin', '2026-03-03'], ['UTC', '2026-03-02']] as const) {
        setting(file, 'general.timezone', zone);
        const res = await stepApp(file, LATE).call('/api/clients/99/history.csv');
        assert.deepEqual([res.status, res.headers.get('content-type'), res.headers.get('content-disposition')],
            [200, 'text/csv', `attachment; filename=client-99-${day}.csv; filename*=UTF-8''client-99-${day}.csv`]);
        // Nobody with this Id: only the head line
        const bytes = Buffer.from(await res.arrayBuffer());
        assert.equal(bytes.toString('utf8'), '\ufeffClient,Person,Item,SKU,Quantity,Status,CheckedOut (UTC),Ended (UTC),Job,Notes,Kit,SerialNumber,Machine\n');
        assert.equal(Number(res.headers.get('content-length')), bytes.length);
    }
});

test('403 without a sign-in, 503 without the database, 404 for an Id that is no int; the Reports module does not count', async (t) => {
    const file = seeded(t);
    setting(file, 'module.reports.enabled', 'false');
    const { call } = stepApp(file);
    for (const path of ['history', 'history.csv']) {
        assert.deepEqual(await answer(await call(`/api/clients/1/${path}`, { roles: null })), [403, null, ''], path);
        assert.deepEqual(await answer(await stepApp(null).call(`/api/clients/1/${path}`)), [503, null, ''], path);
        for (const id of ['x', '1.0', '2147483648']) assert.deepEqual(await answer(await call(`/api/clients/${id}/${path}`)), [404, null, ''], `${id} ${path}`);
        assert.equal((await call(`/api/clients/1/${path}`)).status, 200, path);
    }
});
