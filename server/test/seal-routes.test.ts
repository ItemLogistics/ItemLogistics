// The seals (#460) in the answers of the two routes that take pieces back: POST /api/inventory/checkin (409 with the question, and where the piece went)
// and POST /api/scan/move (400 with the row and its seal), in both languages. And the routes of the module itself: who may use them, what they answer,
// and what they refuse.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { USER_HEADER } from '../src/visitor.ts';
import { ALONE, C1, seals } from './seal-helpers.ts';
import { rows, sql, stepApp, type Call } from './step7-helpers.ts';

function fixture(t: TestContext) {
    // An hour after what the tests book themselves
    const s = seals(t), { call, time } = stepApp(s.file, s.clock.now + 3_600_000), user = Buffer.from(JSON.stringify({ id: 1, username: 'alex', account: '1:2026' })).toString('base64url');
    const post = async (path: string, body: unknown, more: Call = {}): Promise<[number, any]> => {
        const res = await call(path, { method: 'POST', body, ...more, headers: { [USER_HEADER]: user } }), text = await res.text();
        return [res.status, res.headers.get('content-type')?.startsWith('application/json') ? JSON.parse(text) : text];
    };
    const get = async (path: string, more: Call = {}): Promise<[number, any]> => { const res = await call(path, more), text = await res.text(); return [res.status, text === '' ? '' : JSON.parse(text)]; };
    return { ...s, post, get, time };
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

test('the routes of the module: 404 while it is off, a Viewer only reads, and what is missing or no value is refused', async (t) => {
    const s = fixture(t), seal = await s.put(s.box, 'A-1'), before = s.all();
    const bodies = { put: { requestId: 'r', unitId: s.part.unit, number: 'A-2', recordId: null }, look: { sealId: seal, isIntact: true }, open: { sealId: seal }, 'after-all': { sealId: seal }, 'wrong-number': { sealId: seal } };
    for (const [action, body] of Object.entries(bodies)) {
        assert.equal((await s.post(`/api/seals/${action}`, body, { roles: 'Viewer' }))[0], 403, action);
        assert.equal((await s.post(`/api/seals/${action}`, body, { roles: null }))[0], 403, action);
        for (const bad of [{ ...body, sealId: 'x', unitId: 'x' }, []]) assert.equal((await s.post(`/api/seals/${action}`, bad))[0], 400, action);
    }
    assert.deepEqual([(await s.get(`/api/seals/${s.box.unit}`, { roles: null }))[0], (await s.get(`/api/seals/${s.box.unit}`, { roles: 'Viewer' }))[1].length, await s.get('/api/seals/999')], [403, 1, [404, '']]);
    s.turn(false);
    for (const [action, body] of Object.entries(bodies)) assert.equal((await s.post(`/api/seals/${action}`, body))[0], 404, action);
    assert.equal((await s.get(`/api/seals/${s.box.unit}`))[0], 404);
    s.turn(true);
    assert.equal(s.all(), before, 'nothing of it was booked');
});

test('put: the seal, once for each request, and not again after it was taken back', async (t) => {
    const s = fixture(t), body = { requestId: 'one', unitId: s.box.unit, number: ' A-1 ', recordId: null }, [status, seal] = await s.post('/api/seals/put', body, { roles: 'Staff' });
    assert.deepEqual([status, seal.number, seal.sealedBy, seal.lookedBy, seal.state, seal.canTakeBack, 'endedAt' in seal], [200, 'A-1', 'alex', 'alex', 'intact', true, false]);
    assert.deepEqual([(await s.post('/api/seals/put', body))[1].id, rows(s.file, 'SELECT Id FROM Seals').length], [seal.id, 1], 'the same request again');
    assert.equal((await s.post('/api/seals/put', { ...body, requestId: 'two', unitId: s.part.unit }))[0], 400, 'the number is used');
    assert.deepEqual(await s.post('/api/seals/wrong-number', { sealId: seal.id }), [200, '']);
    assert.deepEqual([await s.post('/api/seals/put', body), rows(s.file, 'SELECT Id FROM Seals').length], [[400, 'This seal number is no longer valid.'], 0], 'a request that comes late does not put it on again');
});

test('put sent again after the seal was opened or found broken is refused: the page would say that the case is sealed', async (t) => {
    const s = fixture(t);
    for (const [number, end] of [['A-1', (id: number) => s.post('/api/seals/open', { sealId: id })], ['A-2', (id: number) => s.post('/api/seals/look', { sealId: id, isIntact: false })]] as const) {
        const body = { requestId: number, unitId: s.box.unit, number, recordId: null }, [status, seal] = await s.post('/api/seals/put', body);
        assert.equal(status, 200);
        assert.equal((await end(seal.id))[0], 200);
        const before = s.all();
        assert.deepEqual([await s.post('/api/seals/put', body), s.all() === before], [[400, 'This seal number is no longer valid.'], true], number);
    }
});

test('scan/move: the answer names what went to a check place although the list went somewhere else', async (t) => {
    const s = fixture(t), seal = await s.put(s.box, 'A-1'), shelf = s.shelf('Shelf B'), tower = s.machine('Tower', 'T1');
    await s.lent(s.box);
    await s.lent(tower);
    await s.open(seal);
    const list = { requestId: 'a', rows: [{ itemId: tower.item, quantity: 1, unitId: tower.unit }, { itemId: s.box.item, quantity: 1, unitId: s.box.unit }], locationId: shelf }, said = { rows: 2, kitsBack: [], inCheck: [{ item: C1, place: 'Returns' }] };
    assert.deepEqual([await s.post('/api/scan/move', list), s.where(s.box), s.where(tower)], [[200, said], 'In check: Returns', 'stock']);
    assert.deepEqual(await s.post('/api/scan/move', list), [200, said], 'sent again it has the same answer');
});

test('put: a free piece that may be with others asks where it was', async (t) => {
    const s = fixture(t), more = s.machine('Case two', 'C2');
    sql(s.file, 'INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) VALUES (?, ?, 1, ?, 0)', more.item, 'Kit', '2026-01-01 00:00:00');
    sql(s.file, 'UPDATE InventoryItems SET Quantity = 2, CheckedOutCount = 1 WHERE Id = ?', more.item);
    const body = { requestId: 'w', unitId: more.unit, number: 'A-1', recordId: null }, [status, asked] = await s.post('/api/seals/put', body);
    assert.deepEqual([status, asked.ask, rows(s.file, 'SELECT Id FROM Seals').length], [409, 'where', 0]);
    const [again, seal] = await s.post('/api/seals/put', { ...body, recordId: 0 });
    assert.deepEqual([again, seal.number], [200, 'A-1']);
});

test('look, open and after all: the question with its places, and the seal after each', async (t) => {
    const s = fixture(t), id = await s.put(s.box, 'A-1'), places = [{ id: s.returns, name: 'Returns', inCheck: 0 }];
    assert.deepEqual(await s.post('/api/seals/look', { sealId: id }), [409, { error: `${C1} is sealed. Is the seal intact? Reload this page to answer.`, ask: 'seal', seal: { id, number: 'A-1', unitId: s.box.unit, places } }]);
    const [, seen] = await s.post('/api/seals/look', { sealId: id, isIntact: true });
    assert.deepEqual([seen.state, seen.lookedAt > seen.sealedAt, seen.canTakeBack, 'inCheck' in seen], ['intact', true, undefined, false]);
    const [, broken] = await s.post('/api/seals/look', { sealId: id, isIntact: false });
    assert.deepEqual([broken.state, broken.outcome, broken.endedBy, broken.canTakeBack, broken.inCheck], ['broken', 'Broken', 'alex', true, places[0] && { id: s.returns, name: 'Returns' }]);
    const [, whole] = await s.post('/api/seals/after-all', { sealId: id });
    assert.deepEqual([whole.state, 'endedAt' in whole, s.where(s.box)], ['intact', false, 'In check: Returns'], 'it stays in check');
    assert.deepEqual((await s.post('/api/seals/look', { sealId: id }))[1].seal, { id, number: 'A-1', unitId: s.box.unit }, 'in check already: no place is asked for');
    const [, opened] = await s.post('/api/seals/open', { sealId: id });
    assert.deepEqual([opened.state, opened.outcome, opened.canTakeBack], ['broken', 'Opened', undefined]);
    assert.deepEqual([(await s.post('/api/seals/open', { sealId: id }))[0], (await s.post('/api/seals/after-all', { sealId: id }))[0]], [400, 400]);
    const [, listed] = await s.get(`/api/seals/${s.box.unit}`);
    assert.deepEqual(listed.map((r: any) => [r.number, r.outcome, r.valid]), [['A-1', 'Opened', undefined]]);
});

test('a note at the question: the answer says the one the record had, for "Undo"', async (t) => {
    const s = fixture(t), id = await s.put(s.box, 'A-1'), recordId = await s.lent(s.box);
    sql(s.file, "UPDATE CheckoutRecords SET Notes = 'with keys' WHERE Id = ?", recordId);
    const [, back] = await s.post('/api/inventory/checkin', { recordId, notes: 'fine', sealId: id, sealIntact: true });
    assert.deepEqual([back.notes, back.notesBefore], ['fine', 'with keys']);
});
