// The seals (#460) in the answers of the two routes that take pieces back: POST /api/inventory/checkin (409 with the question, and where the piece went)
// and POST /api/scan/move (400 with the row and its seal), in both languages.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { USER_HEADER } from '../src/visitor.ts';
import { ALONE, C1, seals } from './seal-helpers.ts';
import { stepApp, type Call } from './step7-helpers.ts';

function fixture(t: TestContext) {
    // An hour after what the tests book themselves
    const s = seals(t), { call } = stepApp(s.file, s.clock.now + 3_600_000), user = Buffer.from(JSON.stringify({ id: 1, username: 'alex', account: '1:2026' })).toString('base64url');
    const post = async (path: string, body: unknown, more: Call = {}): Promise<[number, any]> => {
        const res = await call(path, { method: 'POST', body, ...more, headers: { [USER_HEADER]: user } }), text = await res.text();
        return [res.status, res.headers.get('content-type')?.startsWith('application/json') ? JSON.parse(text) : text];
    };
    return { ...s, post };
}

test('checkin: the question, a refused answer, and where a broken one went', async (t) => {
    const s = fixture(t), seal = await s.put(s.box, 'A-1'), recordId = await s.lent(s.box), asked = { id: seal, number: 'A-1', unitId: s.box.unit, places: [{ id: s.returns, name: 'Returns', inCheck: 0 }] };
    assert.deepEqual(await s.post('/api/inventory/checkin', { recordId }, { roles: 'Staff' }), [409, { error: `${C1} is sealed. Is the seal intact? Reload this page to answer.`, ask: 'seal', seal: asked }]);
    assert.equal((await s.post('/api/inventory/checkin', { recordId }, { culture: 'de' }))[1].error, `${C1} ist versiegelt. Ist das Siegel heil? Zum Antworten die Seite neu laden.`);
    assert.deepEqual(await s.post('/api/inventory/checkin', { recordId, sealId: 99, sealIntact: true }), [400, `The seal of ${C1} was changed in the meantime. Scan it again.`]);
    for (const bad of [{ sealId: 'x' }, { sealIntact: 'yes' }, { sealPlaceId: 1.5 }]) assert.equal((await s.post('/api/inventory/checkin', { recordId, ...bad }))[0], 400);
    const [status, back] = await s.post('/api/inventory/checkin', { recordId, notes: 'torn', sealId: seal, sealIntact: false, sealPlaceId: s.returns });
    assert.deepEqual([status, back.id, back.checkedInAt !== null, back.notes, back.inCheck, Object.keys(back).at(-1)], [200, recordId, true, 'torn', { id: s.returns, name: 'Returns' }, 'inCheck']);
    assert.deepEqual(await s.post('/api/inventory/checkin', { recordId, sealId: seal, sealIntact: false }), [400, 'This item is already checked in.']);
});

test('checkin of a part in a sealed case, and lost: the seal that has to be opened, without places', async (t) => {
    const s = fixture(t), recordId = await s.into(s.part, s.box), seal = await s.put(s.box, 'A-1');
    for (const action of ['checkin', 'lost']) assert.deepEqual(await s.post(`/api/inventory/${action}`, { recordId }), [409, { error: `${C1} is sealed (A-1). Open the seal first.`, ask: 'openSeal', seal: { id: seal, number: 'A-1', unitId: s.box.unit } }]);
});

test('checkin with the module off has the answer it always had', async (t) => {
    const s = fixture(t);
    await s.put(s.box);
    s.turn(false);
    const [status, back] = await s.post('/api/inventory/checkin', { recordId: await s.lent(s.box) });
    assert.deepEqual([status, Object.keys(back).some((name) => /seal|inCheck/i.test(name))], [200, false]);
});

test('scan/move: the row that needs an answer, the one that needs an opened seal, and a list with its answers', async (t) => {
    const s = fixture(t), seal = await s.put(s.box, 'A-1'), tower = s.machine('Tower', 'T1');
    await s.lent(s.box);
    await s.lent(tower);
    const mine = { itemId: s.box.item, quantity: 1, unitId: s.box.unit }, other = { itemId: tower.item, quantity: 1, unitId: tower.unit };
    assert.deepEqual(await s.post('/api/scan/move', { requestId: 'a', rows: [other, mine] }), [400, { error: ALONE, row: 1, seal: { id: seal, number: 'A-1', unitId: s.box.unit, places: [{ id: s.returns, name: 'Returns', inCheck: 0 }] } }]);
    const [status] = await s.post('/api/scan/move', { requestId: 'a', rows: [other, { ...mine, sealId: seal, sealIntact: true }], sealPlaceId: null });
    assert.deepEqual([status, s.where(s.box), s.where(tower)], [200, 'stock', 'stock']);
    assert.deepEqual(await s.post('/api/scan/move', { requestId: 'c', rows: [other], intoUnitId: s.box.unit }), [400, { error: `${C1} is sealed (A-1). Open the seal first.`, row: 0, opens: { id: seal, number: 'A-1', unitId: s.box.unit } }]);
});
