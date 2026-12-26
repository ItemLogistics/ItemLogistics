// The vendors API in Node (src/modules/maintenance/vendors, #65 step 7e): the roles the front hands on, the module switch, the
// body rules (the JSON null, a broken body, a field of the wrong type), the trims, the update and delete answers, the
// delete that unlinks the visits, the search and the quick create, as the .NET handlers answered them (the records of
// tests/contract/expected hold the answers .NET gave).
import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { Worker } from 'node:worker_threads';
import { placeAt } from '../src/db/place.ts';
import { THREAD_OPEN, type At } from './any-db.ts';
import { write } from './signin-helpers.ts';
import { addItem, answer, DAY, JSON_TYPE, NOW, rows, sql, stepApp, stepDb } from './step7-helpers.ts';

const vendors = (file: At) => rows(file, 'SELECT * FROM Vendors ORDER BY Id');
const AT = new Date(NOW).toISOString();
const INVALID = JSON.stringify({ error: 'The request is not valid.' });
const NAME_REQUIRED = JSON.stringify({ error: 'Name is required.' });

const ANY = ['Admin', 'Manager', 'Staff', 'Viewer', '', 'admin'];
const ROUTES: [string, 'GET' | 'POST' | 'PUT' | 'DELETE', string[]][] = [
    ['/api/vendors', 'GET', ANY],
    ['/api/vendors/search?q=a', 'GET', ANY],
    ['/api/vendors/1', 'GET', ANY],
    ['/api/vendors', 'POST', ['Admin', 'Manager']],
    ['/api/vendors/1', 'PUT', ['Admin', 'Manager']],
    ['/api/vendors/1', 'DELETE', ['Admin', 'Manager']],
    ['/api/vendors/quick-create', 'POST', ['Admin', 'Manager']],
];

// The front sends the roles header for a visitor who is signed in (a signed-in route takes any, also none); without it: 403
test('every route needs the key and one of its roles; without a database 503', async (t) => {
    const file = stepDb(t, 'maintenance');
    const { call } = stepApp(file);
    sql(file, "INSERT INTO Vendors (Id, Name, CreatedAt, UpdatedAt) VALUES (1, 'Acme', '2026-01-01 00:00:00', '2026-01-01 00:00:00')");
    for (const [path, method, allowed] of ROUTES) {
        const body = { name: 'B' };
        assert.equal((await call(path, { method, body, key: null })).status, 401, path);
        for (const roles of allowed === ANY ? [] : ['', 'Admin1', 'admin', 'Staff', 'Viewer'].filter((r) => !allowed.includes(r)))
            assert.deepEqual(await answer(await call(path, { method, body, roles })), [403, null, ''], `${method} ${path} ${roles}`);
        for (const roles of allowed) assert.ok((await call(path, { method, body, roles: `X,${roles}` })).status < 300, `${method} ${path} ${roles}`);
        assert.deepEqual(await answer(await call(path, { method, body, roles: null })), [403, null, ''], `${method} ${path} no header`);
        assert.equal((await stepApp(null).call(path, { method, body })).status, 503, path);
    }
});

test('module off: 404 without a body, before the body is read; nothing written', async (t) => {
    const file = stepDb(t, 'maintenance', false);
    const { call } = stepApp(file);
    for (const [path, method] of ROUTES)
        for (const body of [{ name: 'B' }, '{', { name: 1 }])
            assert.deepEqual(await answer(await call(path, { method, body })), [404, null, ''], `${method} ${path}`);
    assert.deepEqual(vendors(file), []);
});

test('create trims every field, keeps an empty one as empty, and answers the vendor', async (t) => {
    const file = stepDb(t, 'maintenance');
    const { call } = stepApp(file);
    const res = await call('/api/vendors', { method: 'POST', body: { name: '  Acme\t', phone: ' 030 ', email: '', notes: null } });
    assert.deepEqual([res.status, res.headers.get('content-type')], [200, JSON_TYPE]);
    assert.deepEqual(await res.json(), { id: 1, name: 'Acme', phone: '030', email: '', address: null, notes: null, createdAt: AT, updatedAt: AT });
    assert.deepEqual(vendors(file), [{ Id: 1, Name: 'Acme', Phone: '030', Email: '', Address: null, Notes: null,
        CreatedAt: '2026-12-15 12:00:00', UpdatedAt: '2026-12-15 12:00:00' }]);
});

test('a missing or blank name and the JSON null: "Name is required."; no body, a broken body or a wrong type: 400', async (t) => {
    const file = stepDb(t, 'maintenance');
    const { call } = stepApp(file);
    for (const [path, method] of [['/api/vendors', 'POST'], ['/api/vendors/1', 'PUT'], ['/api/vendors/quick-create', 'POST']] as const) {
        for (const body of [{}, { name: ' ' }, { name: null }, 'null', ' null ', '\t\r\nnull\n', '\uFEFFnull'])
            assert.deepEqual(await answer(await call(path, { method, body })), [400, JSON_TYPE, NAME_REQUIRED], `${path} ${JSON.stringify(body)}`);
        // Around the JSON null only JSON's whitespace and one BOM: a no-break space, a vertical tab, a form feed or a second
        // BOM fail .NET's read. An empty body failed it too (#80: was 500).
        for (const body of ['', ' \r\n', '{', '[]', '"x"', { name: 1 }, { name: ['A'] }, '\u00A0null', '\u000Bnull', 'null\f', '\u2028null', '\uFEFF\uFEFFnull',
            ...(path.endsWith('quick-create') ? [] : [{ name: 'A', phone: 5 }])])
            assert.deepEqual(await answer(await call(path, { method, body })), [400, JSON_TYPE, INVALID], `${path} ${JSON.stringify(body)}`);
        const de = await call(path, { method, body: { name: '' }, culture: 'de' });
        assert.deepEqual(await de.json(), { error: 'Ein Name ist erforderlich.' });
        const deInvalid = await call(path, { method, body: '{', culture: 'de' });
        assert.deepEqual(await deInvalid.json(), { error: 'Die Anfrage ist ungültig.' });
    }
    assert.deepEqual(vendors(file), []);
});

test('update writes every field and UpdatedAt, keeps CreatedAt; a vendor that is not there: 404 without a body', async (t) => {
    const file = stepDb(t, 'maintenance');
    const { call, time } = stepApp(file);
    await call('/api/vendors', { method: 'POST', body: { name: 'Acme', phone: '1', email: 'a@b.test', address: 'Street', notes: 'n' } });
    time.add(DAY);
    assert.deepEqual(await answer(await call('/api/vendors/1', { method: 'PUT', body: { name: ' Beta ', notes: ' m ' } })), [200, null, '']);
    assert.deepEqual(vendors(file), [{ Id: 1, Name: 'Beta', Phone: null, Email: null, Address: null, Notes: 'm',
        CreatedAt: '2026-12-15 12:00:00', UpdatedAt: '2026-12-16 12:00:00' }]);
    assert.deepEqual(await answer(await call('/api/vendors/2', { method: 'PUT', body: { name: 'X' } })), [404, null, '']);
    assert.deepEqual(await answer(await call('/api/vendors/2', { method: 'PUT', body: { name: '' } })), [400, JSON_TYPE, NAME_REQUIRED]);
    const got = await call('/api/vendors/1');
    assert.deepEqual((await got.json() as { updatedAt: string }).updatedAt, new Date(NOW + DAY).toISOString());
    assert.deepEqual(await answer(await call('/api/vendors/2')), [404, null, '']);
});

test('delete answers 200 without a body, also for no vendor, and unlinks only that vendor\'s visits', async (t) => {
    const file = stepDb(t, 'maintenance');
    const { call } = stepApp(file);
    const item = addItem(file, 'Drill', { type: 1 });
    for (const name of ['Acme', 'Beta']) await call('/api/vendors', { method: 'POST', body: { name } });
    // Foreign keys off for the orphan, as the app's connections run
    write(file, ...[1, 2, 7].map((vendor): [string, number, number] =>
        ["INSERT INTO MaintenanceVisits (InventoryItemId, Quantity, VendorId, OutForMaintenanceAt) VALUES (?, 1, ?, '2026-01-01 00:00:00')", item, vendor]));
    assert.deepEqual(await answer(await call('/api/vendors/1', { method: 'DELETE' })), [200, null, '']);
    // 7 is an orphan already: deleting no vendor 7 leaves it, as the database's ON DELETE SET NULL did
    assert.deepEqual(await answer(await call('/api/vendors/7', { method: 'DELETE' })), [200, null, '']);
    assert.deepEqual(rows(file, 'SELECT VendorId FROM MaintenanceVisits ORDER BY Id').map((r) => r['VendorId']), [null, 2, 7]);
    assert.deepEqual(vendors(file).map((v) => v['Name']), ['Beta']);
});

test('the list and the search order by name (binary); the search lowers ASCII only, and the phone not at all', async (t) => {
    const file = stepDb(t, 'maintenance');
    const { call } = stepApp(file);
    const add = (name: string, phone: string | null, email: string | null) =>
        sql(file, "INSERT INTO Vendors (Name, Phone, Email, CreatedAt, UpdatedAt) VALUES (?, ?, ?, '2026-01-01 00:00:00', '2026-01-01 00:00:00')", name, phone, email);
    add('beta', '+49 30 1', null);
    add('Alpha', null, 'SALES@Alpha.test');
    add('Ärger', 'Ab-1', null);
    add('Zeta', null, null);
    const names = async (path: string) => ((await (await call(path)).json()) as { name: string }[]).map((v) => v.name);
    assert.deepEqual(await names('/api/vendors'), ['Alpha', 'Zeta', 'beta', 'Ärger']);
    assert.deepEqual(await names('/api/vendors/search?q=A'), ['Alpha', 'Zeta', 'beta']);
    assert.deepEqual(await names('/api/vendors/search?q=sales'), ['Alpha']);
    assert.deepEqual(await names('/api/vendors/search?q=%2B49'), ['beta']);
    // "Ärger" lowered by SQLite stays "Ärger"; the query lowered by .NET is "ä": no match, as before
    assert.deepEqual(await names('/api/vendors/search?q=%C3%84'), []);
    // The phone is not lowered: "ab" is not in "Ab-1"
    assert.deepEqual(await names('/api/vendors/search?q=AB-'), []);
    for (const q of ['', '?q=', '?q=%20', '?q=%09'])
        assert.deepEqual(await answer(await call(`/api/vendors/search${q}`)), [200, JSON_TYPE, '[]'], q);
    const one = await call('/api/vendors/search?q=zeta');
    assert.deepEqual(await one.json(), [{ id: 4, name: 'Zeta', phone: null, email: null }]);
});

test('quick create reuses a vendor of the same name in other ASCII letter case, else creates one', async (t) => {
    const file = stepDb(t, 'maintenance');
    const { call } = stepApp(file);
    const quick = async (name: string, roles = 'Manager') => (await (await call('/api/vendors/quick-create', { method: 'POST', body: { name }, roles })).json()) as { id: number; name: string };
    assert.deepEqual(await quick(' Acme '), { id: 1, name: 'Acme', phone: null, email: null, address: null, notes: null, createdAt: AT, updatedAt: AT });
    assert.equal((await quick('ACME')).id, 1);
    assert.equal((await quick('Äpfel')).id, 2);
    // SQLite's lower() leaves Ä: "äpfel" is a new vendor, and "Äpfel" (lowered "äpfel") now finds that one, as with EF
    assert.equal((await quick('äpfel')).id, 3);
    assert.equal((await quick('Äpfel')).id, 3);
    assert.equal(vendors(file).length, 3);
});

// Another connection (a worker thread, as another process would) holds the write lock with an uncommitted "Same". The
// quick create must wait for it and then find it: its read and its insert are under one BEGIN IMMEDIATE. A read before
// the lock would not see the uncommitted row and make a second vendor once the lock is free.
test('quick create reads and inserts under one lock: a vendor another connection is writing is found, not made twice', async (t) => {
    const file = stepDb(t, 'maintenance');
    const { call } = stepApp(file);
    const holder = new Worker(`
        const { parentPort, workerData } = require('node:worker_threads');
        ${THREAD_OPEN}
        open(workerData.place).then((db) => {
            db.prepare('BEGIN IMMEDIATE').run();
            db.prepare("INSERT INTO Vendors (Name, CreatedAt, UpdatedAt) VALUES ('Same', '2026-01-01 00:00:00', '2026-01-01 00:00:00')").run();
            parentPort.postMessage('held');
            parentPort.once('message', () => { db.prepare('COMMIT').run(); db.close(); parentPort.postMessage('done'); });
        });`,
    { eval: true, workerData: { place: placeAt(file) } });
    t.after(() => holder.terminate());
    assert.equal(await once(holder, 'message').then(([m]) => m), 'held');
    let answered = false;
    const pending = call('/api/vendors/quick-create', { method: 'POST', body: { name: 'same' }, roles: 'Manager' }).then((res) => {
        answered = true;
        return res;
    });
    await sleep(150);
    assert.equal(answered, false, 'the quick create waits for the lock');
    holder.postMessage('commit');
    await once(holder, 'message');
    const res = await pending;
    assert.equal(res.status, 200);
    assert.equal((await res.json() as { id: number; name: string }).name, 'Same');
    assert.deepEqual(vendors(file).map((v) => v['Name']), ['Same']);
});
