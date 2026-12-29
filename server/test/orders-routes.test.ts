// The routes of the prepared orders (src/modules/orders/routes.ts, #454): each role, the module off with and without an open order, what a body
// may hold, one order from its first scan to the hand over and one that is cancelled, as the window reads them, and the list with the day of the
// review in a zone away from UTC. What a booking does to the stock is in the order-*.test.ts.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { MOST_LINES } from '../src/modules/orders/routes.ts';
import { MAX_LINES } from '../src/stock/order-add.ts';
import { MOST_ENDED } from '../src/stock/order-list.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { CHANGED, REVIEW, withOrdersOf } from './order-helpers.ts';
import { answer, JSON_TYPE, setting, sql, stepApp, type Call } from './step7-helpers.ts';
import { pieces } from './unit-helpers.ts';

type Json = Record<string, unknown>;
const KIM = Buffer.from(JSON.stringify({ id: 7, username: 'kim', account: '7:2026' })).toString('base64url');
const LATER = { CreatedAt: '2026-12-16 08:00:00' };
const AT = '2026-12-15T12:00:00.000Z', ALL = ['Admin', 'Manager', 'Staff', 'Viewer'];

function fixture(t: TestContext, start?: number) {
    const s = withOrdersOf(pieces(t));
    setting(s.file, 'module.orders.enabled', 'true');
    const { call } = stepApp(s.file, start);
    let requests = 0;
    const post = async (path: string, body: Json, more: Call = {}) => answer(await call(`/api/orders${path}`, { method: 'POST', body: { requestId: `r${++requests}`, ...body }, roles: 'Staff', ...more, headers: { [USER_HEADER]: KIM } }));
    const booked = async (path: string, body: Json, more: Call = {}): Promise<Json> => {
        const [status, type, text] = await post(path, body, more);
        assert.deepEqual([status, type], [200, JSON_TYPE], text);
        return JSON.parse(text) as Json;
    };
    const read = async (id: unknown): Promise<Json> => await (await call(`/api/orders/${String(id)}`, { roles: 'Viewer' })).json() as Json;
    const list = async (query = ''): Promise<Json[]> => await (await call(`/api/orders${query}`, { roles: 'Viewer' })).json() as Json[];
    const make = async (more: Json = {}): Promise<number> => Number((await booked('', { forName: 'Miller', reviewOn: REVIEW, ...more }))['id']);
    return { ...s, call, post, booked, read, list, make };
}
const told = (name: string, body: (s: ReturnType<typeof fixture>) => Promise<void>, start?: number): Promise<void> => test(name, async (t) => {
    const s = fixture(t, start);
    await body(s);
    s.fits();
    s.sound();
});

told('one order from the first scan to the hand over, as the window reads it', async (s) => {
    const drill = s.drill('Drill', 5), a1 = s.add(drill, 'A1'), glue = s.consumable('Glue', 10), table = s.shelf('Table');
    const id = await s.make({ wanted: 'two drills', jobNumber: 'J-1', locationId: table });
    assert.deepEqual(await s.read(id), {
        id, forName: 'Miller', client: null, wanted: 'two drills', jobNumber: 'J-1', location: { id: table, name: 'Table' }, reviewOn: REVIEW, isOverdue: false, state: 'preparation',
        readyAt: null, readyBy: null, createdAt: AT, createdBy: 'kim', handedOverAt: null, endedAt: null, endedBy: null, lines: [], handedOver: [], wentBack: [],
    });
    const line = { itemId: drill, name: 'Drill', sku: null, consumable: false, unitId: null, serialNumber: null, quantity: 1 };
    const piece = { ...line, unitId: a1, serialNumber: 'A1' }, tube = { ...line, itemId: glue, name: 'Glue', consumable: true, quantity: 4 };
    assert.deepEqual(await s.booked(`/${id}/add`, { itemId: drill }), { id, line, wasInCheckAt: null });
    assert.deepEqual(await s.booked(`/${id}/add`, { itemId: drill, quantity: 1 }), { id, line: { ...line, quantity: 2 }, wasInCheckAt: null });
    assert.deepEqual((await s.booked(`/${id}/add`, { itemId: drill, unitId: a1 }))['line'], piece);
    assert.deepEqual((await s.booked(`/${id}/add`, { itemId: glue, quantity: 4 }))['line'], tube);
    assert.deepEqual(await s.booked(`/${id}/ready`, { ready: true }), { id });
    assert.deepEqual([(await s.read(id))['state'], (await s.read(id))['readyBy']], ['ready', 'kim']);
    assert.deepEqual(await s.booked(`/${id}/putback`, { lines: [{ itemId: drill, unitId: null, quantity: 1 }] }), { id });
    const open = await s.read(id);
    assert.deepEqual([open['state'], open['lines']], ['preparation', [line, piece, tube]]);
    // Another client name than the page showed, then a part of it, then the rest
    const who = { clientId: null, forName: 'Miller', jobNumber: 'J-1' };
    assert.deepEqual(await s.post(`/${id}/handover`, { ...who, forName: 'Roth', lines: [{ itemId: drill, unitId: a1, quantity: 1 }] }), [400, 'text/plain', CHANGED]);
    assert.deepEqual(await s.booked(`/${id}/handover`, { ...who, lines: [{ itemId: drill, unitId: a1, quantity: 1 }, { itemId: glue, unitId: null, quantity: 3 }] }), { id, ended: false });
    const part = await s.read(id);
    assert.deepEqual([part['lines'], part['handedOver'], part['wentBack'], part['handedOverAt']], [[line, { ...tube, quantity: 1 }], [{ ...piece, at: AT }, { ...tube, quantity: 3 }], [], AT]);
    assert.deepEqual(await s.booked(`/${id}/handover`, { ...who, lines: [{ itemId: drill, unitId: null, quantity: 1 }, { itemId: glue, unitId: null, quantity: 1 }] }), { id, ended: true });
    const ended = await s.read(id);
    assert.deepEqual([ended['state'], ended['endedBy'], ended['endedAt'], ended['lines'], (ended['handedOver'] as Json[]).length, ended['wentBack'], ended['isOverdue']], ['handedOver', 'kim', AT, [], 3, [], false]);
    assert.deepEqual(await s.post(`/${id}/putback`, { lines: [{ itemId: drill, unitId: null, quantity: 1 }] }), [400, 'text/plain', 'This prepared order was already handed over.']);
    assert.deepEqual([s.holders(drill), s.counters(glue).quantity], [['Miller: 1', 'Miller: 1'], 6]);
});

told('an order that is cancelled still says what was in it, and one that was handed over in part is finished', async (s) => {
    const drill = s.drill('Drill', 3), id = await s.make(), one = { itemId: drill, unitId: null, quantity: 1 }, who = { clientId: null, forName: 'Miller', jobNumber: null };
    await s.booked(`/${id}/add`, { ...one, quantity: 2 });
    assert.deepEqual(await s.post(`/${id}/cancel`, { lines: [one] }), [400, 'text/plain', CHANGED]);
    assert.deepEqual(await s.booked(`/${id}/cancel`, { lines: [{ ...one, quantity: 2 }], locationId: null }), { id, outcome: 'cancelled' });
    const order = await s.read(id);
    assert.deepEqual([order['state'], order['lines'], order['handedOver'], (order['wentBack'] as Json[]).map((l) => [l['name'], l['quantity']])], ['cancelled', [], [], [['Drill', 2]]]);
    const other = await s.make();
    await s.booked(`/${other}/add`, { ...one, quantity: 2 });
    await s.booked(`/${other}/handover`, { ...who, lines: [one] });
    assert.deepEqual(await s.booked(`/${other}/cancel`, { lines: [one], locationId: null }), { id: other, outcome: 'handedOver' });
    assert.deepEqual((await s.list('?show=ended')).map((o) => [o['id'], o['state'], o['pieces']]), [[other, 'handedOver', 2], [id, 'cancelled', 2]]);
    assert.deepEqual(await s.list(), []);
});

told('where a piece was: the question with its choices, and the same request answers it', async (s) => {
    const drill = s.drill('Drill', 3), id = await s.make();
    await s.check(drill);
    const a1 = s.add(drill, 'A1', LATER), body = { requestId: 'where', itemId: drill, unitId: a1 };
    const [status, type, text] = await s.post(`/${id}/add`, body), question = JSON.parse(text) as { error: string; ask: string; choices: Json[] };
    assert.deepEqual([status, type, question.ask, question.choices.map((c) => [c['holder'], c['check']])], [409, JSON_TYPE, 'where', [['Shelf A', undefined], ['Returns', true]]]);
    const added = await s.booked(`/${id}/add`, { ...body, recordId: question.choices[1]!['recordId'] });
    assert.deepEqual([(added['line'] as Json)['serialNumber'], added['wasInCheckAt']], ['A1', 'Returns']);
    assert.deepEqual(await s.booked(`/${id}/add`, body), added, 'the same request again books nothing');
    assert.deepEqual([s.has(id), s.holders(drill)], [['Drill A1'], [`Prepared order ${id}: 1`]]);
});

told('who may what: every signed-in visitor reads, Admin, Manager and Staff book, and nobody without an account', async (s) => {
    const drill = s.drill('Drill', 1), id = await s.make(), books = ['', `/${id}`, `/${id}/ready`, `/${id}/add`, `/${id}/putback`, `/${id}/handover`, `/${id}/cancel`];
    await s.booked(`/${id}/add`, { itemId: drill });
    for (const roles of [...ALL, null]) {
        for (const path of ['/api/orders', `/api/orders/${id}`]) assert.equal((await s.call(path, { roles })).status, roles === null ? 403 : 200, `${roles} ${path}`);
        // An empty body is refused by the booking, or by the reader of the body
        for (const path of books) assert.equal((await s.post(path, {}, { roles }))[0], roles === null || roles === 'Viewer' ? 403 : 400, `${roles} ${path}`);
    }
    for (const path of books) assert.equal((await s.call(`/api/orders${path}`, { method: 'POST', body: { requestId: 'x' } })).status, 503, `${path} without an account`);
});

told('while the module is off nothing new begins, and an open order is finished', async (s) => {
    const drill = s.drill('Drill', 3), id = await s.make(), one = { itemId: drill, unitId: null, quantity: 1 };
    await s.booked(`/${id}/add`, { ...one, quantity: 3 });
    setting(s.file, 'module.orders.enabled', 'false');
    for (const path of ['', `/${id}/add`]) assert.deepEqual((await s.post(path, { ...one, forName: 'Roth', reviewOn: REVIEW })).slice(0, 3), [404, null, ''], path);
    assert.equal((await s.list()).length, 1);
    await s.booked(`/${id}`, { forName: 'Roth', reviewOn: REVIEW });
    await s.booked(`/${id}/ready`, { ready: true });
    await s.booked(`/${id}/putback`, { lines: [one] });
    await s.booked(`/${id}/handover`, { clientId: null, forName: 'Roth', jobNumber: null, lines: [one] });
    assert.deepEqual(await s.booked(`/${id}/cancel`, { lines: [one] }), { id, outcome: 'handedOver' });
    assert.deepEqual([await s.list(), s.holders(drill)], [[], ['Roth: 1']]);
});

told('no such order, and bodies that are none', async (s) => {
    const drill = s.drill('Drill', 3), id = await s.make(), one = { itemId: drill, unitId: null, quantity: 1 };
    for (const other of ['99', '0', 'x', '99999999999']) assert.equal((await s.call(`/api/orders/${other}`)).status, 404, other);
    assert.deepEqual(await s.post('/99/ready', { ready: true }), [400, 'text/plain', 'Prepared order not found.']);
    assert.equal((await s.post('/x/ready', { ready: true }))[0], 404);
    const many = (n: number) => Array.from({ length: n }, () => one), who = { clientId: null, forName: 'Miller', jobNumber: null };
    for (const [path, more] of [['putback', {}], ['handover', who], ['cancel', {}]] as const) {
        assert.deepEqual(await s.post(`/${id}/${path}`, { ...more, lines: many(MOST_LINES + 1) }), [400, 'text/plain', `At most ${MOST_LINES} lines can be booked at once.`], path);
        assert.deepEqual(await s.post(`/${id}/${path}`, { ...more, lines: [one, null] }), [400, 'text/plain', 'The request is not valid.'], path);
        for (const lines of ['x', [1], [{ itemId: 'x' }]]) assert.equal((await s.post(`/${id}/${path}`, { ...more, lines }))[0], 400, `${path} ${JSON.stringify(lines)}`);
        for (const quantity of [0, -1, 1_000_001]) assert.equal((await s.post(`/${id}/${path}`, { ...more, lines: [{ ...one, quantity }] }))[0], 400, `${path} ${quantity}`);
    }
    assert.deepEqual([await s.post(`/${id}/putback`, {}), await s.post(`/${id}/handover`, who)], [[400, 'text/plain', 'Nothing is chosen to put back.'], [400, 'text/plain', 'Nothing is chosen to hand over.']]);
    for (const quantity of [0, -1, 1_000_001]) assert.equal((await s.post(`/${id}/add`, { ...one, quantity }))[0], 400, String(quantity));
    assert.equal((await s.post('', { forName: 'x'.repeat(70_000), reviewOn: REVIEW }))[0], 413, 'a body above 64 KB');
    assert.deepEqual(s.has(id), []);
});

/** The values of many rows for one INSERT, numbered from 1. */
const rowsOf = (count: number, values: (n: number) => string): string => Array.from({ length: count }, (_, i) => values(i + 1)).join(', ');

told('an order whose pieces got more numbers than an order may have lines is still handed over', async (s) => {
    const many = MAX_LINES + 1, drill = s.drill('Drill', many), id = await s.make(), mine = `FROM CheckoutRecords WHERE InventoryItemId = ${drill}`;
    // As they are when each piece was given a number in the order (stock/records.ts linkRecord), written in one go: one by one takes many seconds
    sql(s.file, `INSERT INTO ItemUnits (InventoryItemId, SerialNumber, SerialKey, CreatedAt)
        VALUES ${rowsOf(many, (n) => `(${drill}, 'N${n}', 'N${n}', '2026-12-14 08:00:00')`)}`);
    sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, UnitId)
        SELECT InventoryItemId, 'Prepared order ${id}', 1, '2026-12-15 08:00:00', 0, Id FROM ItemUnits WHERE InventoryItemId = ${drill}`);
    sql(s.file, `INSERT INTO CheckRecords (CheckoutRecordId) SELECT Id ${mine}`);
    sql(s.file, `INSERT INTO PreparedRecords (CheckoutRecordId, OrderId) SELECT Id, ${id} ${mine}`);
    sql(s.file, `UPDATE InventoryItems SET CheckedOutCount = ${many} WHERE Id = ${drill}`);
    s.fits();
    s.sound();
    const lines = (await s.read(id))['lines'] as Json[];
    assert.equal(lines.length, many);
    assert.deepEqual(await s.booked(`/${id}/handover`, { clientId: null, forName: 'Miller', jobNumber: null, lines: lines.map(({ itemId, unitId, quantity }) => ({ itemId, unitId, quantity })) }), { id, ended: true });
    assert.equal(((await s.read(id))['handedOver'] as Json[]).length, many);
});

told('the orders of one client: those that wait or those that ended, and none for a client nobody is', async (s) => {
    s.client(1, 'C-1', 'Ada', 'Bee');
    s.client(2, 'C-2', 'Roth', null);
    const drill = s.drill('Drill', 5), one = { itemId: drill, unitId: null, quantity: 1 }, ids = async (query: string) => (await s.list(query)).map((o) => [o['id'], o['pieces']]);
    const later = await s.make({ clientId: 1, reviewOn: '2027-02-01' }), first = await s.make({ clientId: 1 }), other = await s.make({ clientId: 2 }), nobody = await s.make();
    for (const id of [later, later, other]) await s.booked(`/${id}/add`, one);
    assert.deepEqual([await ids('?client=1'), await ids('?client=2'), await ids('?client=3'), await ids('?client=1&show=ended')], [[[first, 0], [later, 2]], [[other, 1]], [], []]);
    for (const none of ['', 'x', '0', '-1', '1%20OR%201=1', '99999999999']) assert.deepEqual(await ids(`?client=${none}`), [], none);
    assert.deepEqual(await s.list('?client=2'), (await s.list()).filter((o) => o['id'] === other), 'each as in the whole list');
    assert.equal((await ids('')).length, 4);
    await s.booked(`/${later}/cancel`, { lines: [{ ...one, quantity: 2 }] });
    await s.booked(`/${nobody}/cancel`, { lines: [] });
    assert.deepEqual([await ids('?client=1'), await ids('?show=ended&client=1')], [[[first, 0]], [[later, 2]]]);
});

told('the list and the order name the places around its location, the nearest first', async (s) => {
    const hall = s.shelf('Hall'), shelf = s.shelf('Shelf A'), box = s.shelf('Box 3');
    for (const [inside, around] of [[box, shelf], [shelf, hall]]) sql(s.file, `UPDATE Locations SET ParentId = ${around} WHERE Id = ${inside}`);
    s.client(1, 'C-1', 'Ada', 'Bee');
    for (const locationId of [box, hall, null]) await s.make({ clientId: 1, locationId });
    for (const query of ['', '?client=1']) assert.deepEqual((await s.list(query)).map((o) => [o['location'], o['locationIn']]), [['Box 3', ['Shelf A', 'Hall']], ['Hall', undefined], [null, undefined]], query);
    for (const [i, around] of [['Shelf A', 'Hall'], undefined, undefined].entries()) assert.deepEqual((await s.read(Number((await s.list())[i]!['id'])))['locationIn'], around, 'and the order itself');
});

told('the list of the ended orders: the last hundred, the one that ended last first', async (s) => {
    // The later the number, the earlier it ended, so that the order of the numbers is not what is seen
    sql(s.file, `INSERT INTO PreparedOrders (ForName, ReviewOn, CreatedAt, CreatedBy, EndedAt, EndedBy, Outcome)
        VALUES ${rowsOf(MOST_ENDED + 2, (n) => `('Order ${n}', '2026-12-01', '2026-11-01 08:00:00', 'kim', '2026-12-10 08:00:00.${900 - n}', 'kim', 'Cancelled')`)}`);
    assert.equal(MOST_ENDED, 100, 'the guide says so');
    const newest = Array.from({ length: MOST_ENDED }, (_, i) => `Order ${i + 1}`);
    assert.deepEqual((await s.list('?show=ended')).map((o) => o['forName']), newest);
});

for (const [day, isOverdue] of [['2027-01-19', false], [REVIEW, true], ['2027-01-21', true]] as const) {
    // 20:00 UTC is the day after in Auckland
    told(`the day of the review in the zone of the site: ${day}, ${isOverdue ? 'due' : 'not yet'}`, async (s) => {
        setting(s.file, 'general.timezone', 'Pacific/Auckland');
        const id = await s.make(), other = await s.make({ reviewOn: '2027-06-01', forName: 'Roth' }), early = await s.make({ reviewOn: '2027-01-02', forName: 'Bea' });
        assert.deepEqual((await s.list()).map((o) => [o['id'], o['isOverdue'], o['state'], o['pieces']]), [[early, true, 'preparation', 0], [id, isOverdue, 'preparation', 0], [other, false, 'preparation', 0]]);
        assert.deepEqual((await s.list()).filter((o) => 'isDueToday' in o).map((o) => [o['id'], o['isDueToday']]), day === REVIEW ? [[id, true]] : [], 'said only on the day itself');
        const read = await s.read(id);
        assert.deepEqual([read['isOverdue'], read['isDueToday']], [isOverdue, day === REVIEW ? true : undefined], 'the order itself says the same');
        await s.booked(`/${id}/cancel`, { lines: [] });
        assert.ok((await s.list('?show=ended')).every((o) => o['isOverdue'] === false && !('isDueToday' in o)), 'an ended one is not due');
        assert.equal('isDueToday' in await s.read(id), false);
    }, Date.parse(`${day}T20:00:00Z`) - 86_400_000);
}
