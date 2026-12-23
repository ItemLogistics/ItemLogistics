// The changes of the clients (src/modules/clients/routes.ts and store.ts, #65 step 10f): the roles, the bodies, one number for
// one client, numbers from a template, the quick create, the delete, and a database that is busy or a request whose
// time is over. The cases of ClientNumberTests and NumberTemplateTests of the .NET app are here since they left it.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { holdWrites, releaseWrites, type DbAccess } from '../src/lib/db-access.ts';
import { CLIENT_NUMBER, ITEM_NUMBER } from '../src/stock/numbers.ts';
import { SENT_HEADER, USER_HEADER } from '../src/visitor.ts';
import { answer, JSON_TYPE, rows, sentAgo, setting, stepApp, type Call } from './step7-helpers.ts';
import { stock } from './stock-helpers.ts';
import { add, addRecord } from './stock-read-helpers.ts';

type Method = 'POST' | 'PUT' | 'DELETE';
type Body = Record<string, unknown>;
const KIM = { [USER_HEADER]: Buffer.from(JSON.stringify({ id: 7, username: 'kim', account: '7:2026' })).toString('base64url') };
const INVALID = [400, JSON_TYPE, '{"error":"The request is not valid."}'];
const AT = '2026-12-15T12:00:00.000Z';

function fixture(t: TestContext, wrap?: (db: DbAccess) => DbAccess) {
    const s = stock(t);
    const { call } = stepApp(s.file, undefined, wrap);
    const send = async (method: Method, path: string, body?: unknown, more: Call = {}) =>
        answer(await call(`/api/clients${path}`, { method, body, ...more, headers: { ...KIM, ...more.headers } }));
    const made = async (path: string, body: Body): Promise<Body> => {
        const [status, , text] = await send('POST', path, body);
        assert.equal(status, 200, text);
        return JSON.parse(text) as Body;
    };
    return {
        ...s, send, clients: () => rows(s.file, 'SELECT * FROM Clients ORDER BY Id'),
        create: (body: Body) => made('', body), quick: (name: string) => made('/quick-create', { name }),
        template: (id: number, kind: number, prefix: string, digits = 1) => add(s.file, 'NumberTemplates', { Id: id, Kind: kind, Prefix: prefix, NextNumber: 1, Digits: digits }),
        next: (id: number) => rows(s.file, 'SELECT NextNumber FROM NumberTemplates WHERE Id = ?', id)[0]!['NextNumber'],
    };
}
const WRITES: readonly [Method, string, Body][] = [
    ['POST', '', { firstName: 'New' }], ['PUT', '/1', { firstName: 'Changed' }], ['DELETE', '/1', {}], ['POST', '/quick-create', { name: 'Quick' }],
];

test('create: every field, trimmed, and the whole client in the answer', async (t) => {
    const f = fixture(t);
    const [status, type, text] = await f.send('POST', '', {
        firstName: ' Ada ', lastName: ' Example', phone: ' 1 ', email: 'a@b.test ', dateOfBirth: '1990-02-03', address: ' Straße 1', notes: ' n ', number: ' C-1 ',
    });
    assert.deepEqual([status, type, text], [200, JSON_TYPE, JSON.stringify({
        id: 1, firstName: 'Ada', lastName: 'Example', phone: '1', email: 'a@b.test', dateOfBirth: '1990-02-03', address: 'Straße 1', notes: 'n',
        createdAt: AT, updatedAt: AT, displayName: 'Ada Example', number: 'C-1',
    })]);
    const plain = await f.create({ firstName: 'Bo', number: '  ' });
    assert.deepEqual([plain['lastName'], plain['number'], plain['dateOfBirth']], [null, null, null]);
    assert.equal(f.clients()[0]!['CreatedAt'], '2026-12-15 12:00:00');
});

test('edit: every field, the time it was made stays; an unknown client is 404 without a body', async (t) => {
    const f = fixture(t);
    f.client(1, 'C-1', 'Ada', 'Example');
    assert.deepEqual(await f.send('PUT', '/1', { firstName: ' Ida ', phone: '2', dateOfBirth: '2000-02-29' }), [200, null, '']);
    const row = f.clients()[0]!;
    assert.deepEqual([row['FirstName'], row['LastName'], row['Phone'], row['DateOfBirth'], row['Number'], row['CreatedAt'], row['UpdatedAt']],
        ['Ida', null, '2', '2000-02-29', null, '2026-01-01 00:00:00', '2026-12-15 12:00:00']);
    for (const id of ['2', '0', '-1', 'x', '2147483648']) assert.deepEqual(await f.send('PUT', `/${id}`, { firstName: 'No' }), [404, null, ''], id);
});

test('the roles: a viewer changes nothing, staff only make a quick client; without a readable user 503', async (t) => {
    const f = fixture(t);
    f.client(1, 'C-1', 'Ada', 'Example');
    const before = JSON.stringify(f.clients());
    for (const [method, path, body] of WRITES) {
        for (const roles of [null, 'Viewer', ...(path === '/quick-create' ? [] : ['Staff'])])
            assert.equal((await f.send(method, path, body, { roles }))[0], 403, `${method} ${path} ${roles}`);
        assert.deepEqual(await f.send(method, path, body, { headers: { [USER_HEADER]: '' } }), [503, null, ''], `${method} ${path}`);
        assert.equal((await stepApp(null).call(`/api/clients${path}`, { method, body, headers: KIM })).status, 503, 'no database');
    }
    assert.equal(JSON.stringify(f.clients()), before);
    for (const roles of ['Staff', 'Manager', 'Admin']) assert.equal((await f.send('POST', '/quick-create', { name: roles }, { roles }))[0], 200, roles);
    assert.equal((await f.send('DELETE', '/1', undefined, { roles: 'Manager' }))[0], 200);
});

test('a body that cannot be read, or a field of the wrong type, is 400 with a text (#80); a name is needed', async (t) => {
    const f = fixture(t);
    f.client(1, null, 'Ada', null);
    const before = JSON.stringify(f.clients());
    for (const [method, path] of [['POST', ''], ['PUT', '/1']] as const) {
        for (const bad of ['', '{', '[]', '"x"', '{"firstName":5}', '{"firstName":"A","number":7}', '{"firstName":"A","dateOfBirth":"03.02.1990"}',
            '{"firstName":"A","dateOfBirth":"2026-02-30"}', '{"firstName":"A","dateOfBirth":""}']) assert.deepEqual(await f.send(method, path, bad), INVALID, `${method} ${bad}`);
        for (const none of ['null', '{}', '{"firstName":null}', '{"firstName":" "}'])
            assert.deepEqual(await f.send(method, path, none), [400, JSON_TYPE, '{"error":"FirstName is required."}'], `${method} ${none}`);
    }
    assert.deepEqual(await f.send('POST', '', { firstName: 'A', numberTemplateId: 'x' }), INVALID);
    for (const bad of ['', '{', '{"name":5}']) assert.deepEqual(await f.send('POST', '/quick-create', bad), INVALID, bad);
    for (const none of ['null', '{}', '{"name":"  "}']) assert.deepEqual(await f.send('POST', '/quick-create', none), [400, JSON_TYPE, '{"error":"Name is required."}'], none);
    assert.deepEqual(await f.send('POST', '', '{', { culture: 'de' }), [400, JSON_TYPE, '{"error":"Die Anfrage ist ungültig."}']);
    assert.equal(JSON.stringify(f.clients()), before);
});

test('a number belongs to one client only, ignoring the case of every letter and the spaces around it', async (t) => {
    const f = fixture(t);
    await f.create({ firstName: 'Müller', number: 'Ä-100' });
    await f.create({ firstName: 'Acme' });
    for (const number of ['Ä-100', ' ä-100 ']) {
        const taken = [400, JSON_TYPE, JSON.stringify({ error: `The customer number ${number.trim()} already belongs to Müller.` })];
        assert.deepEqual(await f.send('POST', '', { firstName: 'Other', number }), taken);
        assert.deepEqual(await f.send('PUT', '/2', { firstName: 'Acme', number }), taken);
    }
    // Its own number, in another spelling, stays with it; given up, it is free again
    assert.equal((await f.send('PUT', '/1', { firstName: 'Müller', number: 'ä-100' }))[0], 200);
    assert.equal(f.clients()[0]!['Number'], 'ä-100');
    assert.equal((await f.send('PUT', '/1', { firstName: 'Müller', number: ' ' }))[0], 200);
    assert.equal((await f.send('PUT', '/2', { firstName: 'Acme', number: 'Ä-100' }))[0], 200);
    assert.deepEqual(f.clients().map((c) => c['Number']), [null, 'Ä-100']);
});

test('numbers from a template: one after the other, a typed one first, those of items and clients left out', async (t) => {
    const f = fixture(t);
    setting(f.file, 'module.numbers.enabled', 'true');
    f.template(1, CLIENT_NUMBER, 'X-');
    f.template(2, CLIENT_NUMBER, 'Ü-', 3);
    f.reusable('Drill', 1, 'x-4');
    const take = async (body: Body) => (await f.create({ firstName: 'Sam', numberTemplateId: 1, ...body }))['number'];
    assert.deepEqual([await take({}), await take({ number: 'x-3' }), await take({}), await take({}), await take({ numberTemplateId: 2 })], ['X-1', 'x-3', 'X-2', 'X-5', 'Ü-001']);
    assert.deepEqual([f.next(1), f.next(2)], [6, 2]);
    // Two at the same time get two numbers
    assert.deepEqual((await Promise.all([take({}), take({}), take({})])).sort(), ['X-6', 'X-7', 'X-8']);
});

test('a template that is gone or numbers items is refused; with the module off no number is given', async (t) => {
    const f = fixture(t);
    setting(f.file, 'module.numbers.enabled', 'true');
    f.template(1, CLIENT_NUMBER, 'X-');
    f.template(2, ITEM_NUMBER, 'I-');
    for (const numberTemplateId of [2, 99])
        assert.deepEqual(await f.send('POST', '', { firstName: 'Sam', numberTemplateId }),
            [400, JSON_TYPE, '{"error":"This number template no longer exists. Choose another one or type a number."}']);
    assert.equal(f.clients().length, 0);
    setting(f.file, 'module.numbers.enabled', 'false');
    assert.equal((await f.create({ firstName: 'Sam', numberTemplateId: 1 }))['number'], null);
    assert.equal((await f.quick('Quick'))['number'], null);
    assert.equal(f.next(1), 1);
});

test('quick create: a known name gives no second client, wherever it is cut and in any case', async (t) => {
    const f = fixture(t);
    f.client(1, 'K-1', 'Özgür', 'Ärger');
    f.client(2, null, 'Hans Peter', 'Müller');
    f.client(3, null, 'Muster GmbH', null);
    f.client(4, null, 'Muster', 'GmbH');
    for (const [name, id] of [['özgür ärger', 1], [' Hans Peter Müller ', 2], ['muster gmbh', 3]] as const) assert.equal((await f.quick(name))['id'], id, name);
    assert.equal(f.clients().length, 4);
    const made = await f.quick('  Eva  Maria Neu ');
    assert.deepEqual([made['firstName'], made['lastName'], made['displayName']], ['Eva', 'Maria Neu', 'Eva Maria Neu']);
});

test('quick create gives a number only when there is exactly one template to take it from', async (t) => {
    const f = fixture(t);
    setting(f.file, 'module.numbers.enabled', 'true');
    assert.equal((await f.quick('Nobody'))['number'], null);
    f.template(1, ITEM_NUMBER, 'I-');
    f.template(2, CLIENT_NUMBER, 'X-');
    assert.equal((await f.quick('Anna'))['number'], 'X-1');
    assert.equal((await f.quick('anna'))['number'], 'X-1');
    f.template(3, CLIENT_NUMBER, 'Y-');
    assert.equal((await f.quick('Ben'))['number'], null);
    assert.deepEqual([1, 2, 3].map(f.next), [1, 2, 1]);
});

test('delete: its checkouts keep the name and lose the link (#87), nobody else\'s do; a client that is gone is 200 too', async (t) => {
    const f = fixture(t);
    f.client(1, 'C-1', 'Ada', null);
    f.client(2, 'C-2', 'Bo', null);
    const drill = f.reusable('Drill', 5);
    for (const [id, client] of [[1, 1], [2, 1], [3, 2]] as const) addRecord(f.file, id, drill, { ClientId: client, CheckedOutBy: `Name ${client}` });
    assert.deepEqual(await f.send('DELETE', '/1'), [200, null, '']);
    assert.deepEqual(f.clients().map((c) => c['Id']), [2]);
    assert.deepEqual(f.records().map((r) => [r['ClientId'], r['CheckedOutBy']]), [[null, 'Name 1'], [null, 'Name 1'], [2, 'Name 2']]);
    assert.deepEqual(await f.send('DELETE', '/1'), [200, null, '']);
    for (const id of ['x', '2147483648']) assert.deepEqual(await f.send('DELETE', `/${id}`), [404, null, ''], id);
});

test('a database that stays busy: 503 with a text and nothing saved; any other error is a 500', async (t) => {
    const failing = (error: Error) => fixture(t, (db) => ({ ...db, write: () => Promise.reject(error) }));
    const busy = failing(Object.assign(new Error('database is locked'), { errcode: 5 })), broken = failing(new Error('disk'));
    for (const [method, path, body] of WRITES) {
        assert.deepEqual(await busy.send(method, path, body), [503, JSON_TYPE, '{"error":"The data is in use right now. Try again."}'], `${method} ${path}`);
        assert.deepEqual(await broken.send(method, path, body), [500, null, ''], `${method} ${path}`);
    }
    assert.deepEqual(await busy.send('POST', '', { firstName: 'A' }, { culture: 'de' }), [503, JSON_TYPE, '{"error":"Die Daten werden gerade verwendet. Bitte erneut versuchen."}']);
});

test('a request sent on too long ago or left by its client changes nothing, also when it was waiting for the lock', async (t) => {
    t.after(releaseWrites);
    const f = fixture(t);
    f.client(1, 'C-1', 'Ada', null);
    const before = JSON.stringify(f.clients());
    for (const [method, path, body] of WRITES) {
        for (const headers of [sentAgo(12_000), { [SENT_HEADER]: '' }]) assert.equal((await f.send(method, path, body, { headers }))[0], 503, `${method} ${path}`);
        const request = new AbortController();
        holdWrites(60_000);
        const waiting = f.send(method, path, body, { signal: request.signal });
        await sleep(20);
        request.abort();
        releaseWrites();
        assert.equal((await waiting)[0], 503, `${method} ${path}, waiting`);
    }
    assert.equal(JSON.stringify(f.clients()), before);
});
