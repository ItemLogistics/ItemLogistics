// The reads of the clients (#65 step 10b, modules/clients/read.ts): what the search finds (the cases of
// ClientNumberTests of the .NET app), its order, and one client with every member.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signinDb } from './signin-helpers.ts';
import { addClient, AT } from './stock-read-helpers.ts';
import { answer, JSON_TYPE, stepApp } from './step7-helpers.ts';

test('the search finds name, number and phone, ignoring case for every letter', async (t) => {
    const file = signinDb(t);
    addClient(file, 1, 'Özdemir', 'GmbH', { Number: 'K-100', Email: 'mail@example.test', Notes: 'secret' });
    addClient(file, 2, 'Acme', null, { Phone: '0555 1' });
    const { call } = stepApp(file);
    const search = async (q: string) => (await call(`/api/clients/search?q=${encodeURIComponent(q)}`)).json() as Promise<{ id: number }[]>;
    for (const [q, id] of [['k-10', 1], ['öz', 1], ['özdemir g', 1], [' ÖZDEMIR ', 1], ['555', 2]] as const)
        assert.deepEqual((await search(q)).map((c) => c.id), [id], q);
    for (const q of ['mail', 'secret', 'nobody', '%', 'özdemir gmbhx', 'ä'.repeat(1300)]) assert.deepEqual(await search(q), [], q.slice(0, 20));
    assert.equal(JSON.stringify(await search('acme')), JSON.stringify([{ id: 2, displayName: 'Acme', firstName: 'Acme', lastName: null, phone: '0555 1', number: null }]));
    for (const path of ['/api/clients/search', '/api/clients/search?q=', '/api/clients/search?q=%20%09'])
        assert.deepEqual(await answer(await call(path)), [200, JSON_TYPE, '[]'], path);
});

test('the search is by last, then first name; clients without a last name come first', async (t) => {
    const file = signinDb(t);
    ([['x b', 'B'], ['x a', 'B'], ['x', null], ['x c', 'a'], ['x d', 'A']] as const).forEach(([first, last], i) => addClient(file, i + 1, first, last));
    const found = await (await stepApp(file).call('/api/clients/search?q=x')).json() as { id: number }[];
    assert.deepEqual(found.map((c) => c.id), [3, 5, 2, 1, 4]);
});

test('one client: every member in its order; an unknown Id or no number: 404 without a body', async (t) => {
    const file = signinDb(t);
    addClient(file, 1, 'Ada', 'Example', { Number: 'C-1', Phone: '1', Email: 'a@b.test', DateOfBirth: '1990-02-03', Address: 'Straße 1', Notes: 'n', UpdatedAt: '2026-01-06 08:00:00.5' });
    const { call } = stepApp(file);
    assert.equal(await (await call('/api/clients/1')).text(), JSON.stringify({
        id: 1, firstName: 'Ada', lastName: 'Example', phone: '1', email: 'a@b.test', dateOfBirth: '1990-02-03', address: 'Straße 1', notes: 'n',
        createdAt: `${AT.replace(' ', 'T')}.000Z`, updatedAt: '2026-01-06T08:00:00.500Z', displayName: 'Ada Example', number: 'C-1',
    }));
    for (const id of ['2', '0', '-1', 'x', '1.0', '2147483648']) assert.deepEqual(await answer(await call(`/api/clients/${id}`)), [404, null, ''], id);
});
