// The routes of "Scan several" (src/modules/stock/scan-routes.ts, #65 step 10c), the move of one item and what a label says: the page of another
// account before the role, the bodies, the refusals with their row, a discarded list, and a database that stays busy.
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createApp } from '../src/app.ts';
import { holdWrites, releaseWrites } from '../src/lib/db-access.ts';
import { MAX_BYTES } from '../src/modules/stock/scan-routes.ts';
import { SENT_HEADER, USER_HEADER } from '../src/visitor.ts';
import { accessTo } from './any-db.ts';
import { newKey } from './helpers.ts';
import { answer, JSON_TYPE, sentAgo, stepApp, type Call } from './step7-helpers.ts';
import { scans } from './scan-helpers.ts';
import { rows, sql } from './stock-helpers.ts';
import { addUnit } from './stock-read-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

const encode = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url');
const KIM = { id: 7, username: 'kim', account: '7-abc' };
const OTHER = '{"row":null,"error":"This list belongs to another sign-in."}';

function fixture(t: { after(fn: () => void): void }) {
    const s = scans(t);
    const drill = s.drill('Drill', 5);
    const { call } = stepApp(s.file);
    const send = (path: string, more: Call & { user?: unknown; account?: string } = {}) => call(path, {
        ...more, headers: { ...(more.user !== null && { [USER_HEADER]: encode(more.user ?? KIM) }), ...(more.account !== undefined && { 'X-Scan-Account': more.account }), ...more.headers },
    }).then(answer);
    const post = (body: unknown, more: Parameters<typeof send>[1] = {}) => send('/api/scan/move', { method: 'POST', body, ...more });
    return { ...s, drill, send, post, ask: (id: string, more: Parameters<typeof send>[1] = {}) => send(`/api/scan/move/${id}`, more) };
}

test('a list is booked as the visitor, sent again it gets its answer, asked it is booked', async (t) => {
    const f = fixture(t);
    const body = { requestId: 'a-1', rows: [{ itemId: f.drill, quantity: 2 }, { itemId: f.drill }], to: 'Zoë' };
    for (let i = 0; i < 2; i++) assert.deepEqual(await f.post(body, { account: KIM.account }), [200, JSON_TYPE, '{"rows":2,"kitsBack":[]}']);
    assert.deepEqual([f.out(f.drill), [...new Set(f.logs().map((l) => `${String(l['UserId'])} ${String(l['Username'])}`))]], [3, ['7 kim']]);
    assert.deepEqual(await f.ask('a-1'), [200, JSON_TYPE, '{"booked":true,"result":{"rows":2,"kitsBack":[]}}']);
    assert.deepEqual(await f.ask('a-2'), [200, JSON_TYPE, '{"booked":false,"result":null}']);
    assert.deepEqual(await f.post({ ...body, requestId: 'a-2' }, { culture: 'de' }), [400, JSON_TYPE, '{"row":null,"error":"Diese Liste wurde verworfen.","discarded":true}']);
    // The id as the page sends it, also with characters that are escaped in a path
    await f.post({ ...body, requestId: 'ä /1', rows: [{ itemId: f.drill }] });
    assert.deepEqual((await f.ask(encodeURIComponent('ä /1')))[2], '{"booked":true,"result":{"rows":1,"kitsBack":[]}}');
    assert.equal(f.out(f.drill), 4);
});

test('the page of another account: 409 before the role, nothing booked or discarded; no account named books for the visitor', async (t) => {
    const f = fixture(t);
    const body = { requestId: 'mine', rows: [{ itemId: f.drill }], to: 'Anna' }, before = f.everything();
    for (const roles of ['Viewer', 'Staff', 'Admin']) {
        assert.deepEqual(await f.post(body, { roles, account: '7-abd' }), [409, JSON_TYPE, OTHER]);
        assert.deepEqual(await f.ask('mine', { roles, account: '8-abc' }), [409, JSON_TYPE, OTHER]);
    }
    assert.equal(f.everything(), before);
    assert.equal(rows(f.file, 'SELECT 1 FROM ScanRequests').length, 0);
    for (const more of [{}, { account: '' }]) assert.equal((await f.post(body, more))[0], 200);
    assert.equal(f.out(f.drill), 1);
});

test('the roles: a Viewer is refused before the body is read, and discards nothing; not signed in 403', async (t) => {
    const f = fixture(t);
    for (const [roles, status] of [[null, 403], ['Viewer', 403], ['Staff', 400], ['Manager', 400], ['Admin', 400]] as const) {
        assert.equal((await f.post('{', { roles }))[0], status, String(roles));
        assert.equal((await f.ask(`q-${roles}`, { roles }))[0], status === 403 ? 403 : 200, String(roles));
        assert.equal((await f.send('/api/inventory/move', { method: 'POST', body: '{', roles }))[0], status, String(roles));
    }
    assert.deepEqual(await f.post({}, { roles: 'Viewer' }), [403, null, '']);
    assert.equal(rows(f.file, 'SELECT 1 FROM ScanRequests').length, 3);
});

test('without a readable user or a database 503, and nothing is booked', async (t) => {
    const f = fixture(t);
    const body = { requestId: 'x', rows: [{ itemId: f.drill }], to: 'Anna' };
    for (const user of [null, { ...KIM, id: 0 }, { id: 7, username: 'kim' }]) {
        assert.deepEqual(await f.post(body, { user }), [503, null, '']);
        assert.deepEqual(await f.ask('x', { user }), [503, null, '']);
    }
    assert.equal(rows(f.file, 'SELECT 1 FROM ScanRequests').length, 0);
    const none = stepApp(null);
    assert.equal((await none.call('/api/scan/move', { method: 'POST', body })).status, 503);
    assert.equal((await none.call('/api/scan/move/x')).status, 503);
});

test('bodies: one that cannot be read is 400 with the text, broken rows with their number', async (t) => {
    const f = fixture(t);
    for (const bad of ['', 'null', '{', '[]', '{"rows":5}', '{"rows":[5]}', `{"rows":[{"itemId":1.5}]}`, '{"rows":[{"itemId":"x"}]}'])
        assert.deepEqual(await f.post(bad), [400, JSON_TYPE, '{"error":"The request is not valid."}'], bad);
    const rowsOf = (rows: unknown) => f.post({ requestId: 'r', to: 'Anna', rows }).then((a) => a[2]);
    assert.equal(await f.post('{}').then((a) => a[2]), '{"row":null,"error":"The request has no valid id."}');
    assert.equal(await rowsOf(null), '{"row":null,"error":"The list is empty."}');
    assert.equal(await rowsOf([{ itemId: f.drill }, null]), '{"row":1,"error":"This row is empty."}');
    assert.equal(await rowsOf([{}]), '{"row":0,"error":"Item not found."}');
    assert.equal(await rowsOf([{ itemId: f.drill, quantity: 99_999_999_999 }]), '{"row":0,"error":"Quantity must be at most 1000000."}');
    assert.equal(await rowsOf([{ itemId: f.drill, quantity: 6 }]), '{"row":0,"error":"Only 5 available. Cannot check out 6."}');
    assert.equal(rows(f.file, 'SELECT 1 FROM ScanRequests').length, 0);
    assert.deepEqual(await f.ask('x'.repeat(101)), [400, JSON_TYPE, '{"row":null,"error":"The request has no valid id."}']);
});

test('a body over 64 KB is refused before it is parsed; the longest list of the page fits', async (t) => {
    const f = fixture(t);
    const tooLarge = [413, JSON_TYPE, '{"error":"The request is not valid."}'], padded = (bytes: number) => '{}'.padEnd(bytes);
    assert.deepEqual(await f.post(`{"requestId":"r","rows":[${'{},'.repeat(9_000_000)}{}]}`), tooLarge);
    assert.deepEqual(await f.post(padded(MAX_BYTES + 1)), tooLarge);
    assert.equal((await f.post(padded(MAX_BYTES)))[2], '{"row":null,"error":"The request has no valid id."}');
    // Above the page's limit, but small: the text with the number
    const longest = { itemId: 2_147_483_647, quantity: 1, recordId: 2_147_483_647, moveAll: false, unitId: 2_147_483_647, toStock: false };
    const send = (n: number) => f.post({ requestId: 'x'.repeat(100), rows: Array.from({ length: n }, () => longest), to: 'ä'.repeat(200) });
    assert.equal((await send(201))[2], '{"row":null,"error":"At most 200 items can be booked at once."}');
    assert.equal((await send(200))[2], '{"row":0,"error":"Item not found."}');
    assert.equal(rows(f.file, 'SELECT 1 FROM ScanRequests').length, 0);
});

test('a body that comes in pieces: joined when it fits, read to its end when it is too large', async (t) => {
    const f = fixture(t), key = newKey();
    const app = createApp(key, repositoryTexts(), () => {}, { db: accessTo(f.file) });
    const headers = { 'X-Internal-Key': key, 'X-Internal-Culture': 'en', 'X-Internal-Roles': 'Staff', [USER_HEADER]: encode(KIM), 'Content-Type': 'application/json', ...sentAgo() };
    const post = async (pieces: readonly Uint8Array[]) => {
        let read = 0, ended = false;
        const body = new ReadableStream<Uint8Array>({
            pull(controller) {
                if (read < pieces.length) controller.enqueue(pieces[read++]!);
                else { ended = true; controller.close(); }
            },
        }, { highWaterMark: 0 });
        const got = await answer(await app.request(new Request('http://localhost/api/scan/move', { method: 'POST', headers, body, duplex: 'half' })));
        return { got, read, ended };
    };
    // Too large after the third of eight pieces. A body left unread lets the server close the connection after half a second,
    // and a slow upload then loses this answer.
    const large = Array.from({ length: 8 }, () => new Uint8Array(MAX_BYTES / 2).fill(0x20));
    assert.deepEqual(await post(large), { got: [413, JSON_TYPE, '{"error":"The request is not valid."}'], read: 8, ended: true });
    assert.equal(rows(f.file, 'SELECT 1 FROM ScanRequests').length, 0);
    const list = Buffer.from(JSON.stringify({ requestId: 'pieces', rows: [{ itemId: f.drill, quantity: 2 }], to: 'Zoë' }));
    const small = Array.from({ length: Math.ceil(list.length / 7) }, (_, i) => new Uint8Array(list.subarray(i * 7, i * 7 + 7)));
    assert.deepEqual(await post(small), { got: [200, JSON_TYPE, '{"rows":1,"kitsBack":[]}'], read: small.length, ended: true });
    assert.equal(f.out(f.drill), 2);
});

test('a request sent on too long ago or left by its client books and discards nothing, also when it was waiting for the lock', async (t) => {
    t.after(releaseWrites);
    const f = fixture(t), before = f.everything();
    const body = { requestId: 'gone', rows: [{ itemId: f.drill }], to: 'Anna' };
    type More = Parameters<typeof f.ask>[1];
    for (const [name, request] of [['booked', (more: More) => f.post(body, more)], ['asked', (more: More) => f.ask('gone', more)]] as const) {
        assert.equal((await request({ signal: AbortSignal.abort() }))[0], 503, name);
        // Sent on 12 s ago or more, with the connection still open, and without the time
        for (const headers of [sentAgo(12_000), { [SENT_HEADER]: '' }]) assert.equal((await request({ headers }))[0], 503, name);
        const page = new AbortController();
        holdWrites();
        const waiting = request({ signal: page.signal });
        await sleep(20);
        page.abort();
        releaseWrites();
        assert.equal((await waiting)[0], 503, `${name}, waiting`);
        assert.equal(f.everything(), before, name);
        assert.equal(rows(f.file, 'SELECT 1 FROM ScanRequests').length, 0, name);
    }
    assert.equal((await f.post(body))[0], 200, 'the same list is booked for a request that is still there');
});

test('a database that stays busy: 503, which does not say whether the list was booked; nothing booked or discarded; any other error is a 500', async (t) => {
    const f = fixture(t);
    const failing = (error: Error) => stepApp(f.file, undefined, (db) => ({ ...db, write: () => Promise.reject(error) }));
    const headers = { [USER_HEADER]: encode(KIM) }, body = { requestId: 'b', rows: [{ itemId: f.drill }], to: 'Anna' };
    const busy = failing(Object.assign(new Error('database is locked'), { errcode: 5 })), broken = failing(new Error('disk'));
    const inUse = async () => {
        const before = f.everything();
        for (const [culture, text] of [['en', 'The data is in use right now. Try again.'], ['de', 'Die Daten werden gerade verwendet. Bitte erneut versuchen.']]) {
            assert.deepEqual(await busy.call('/api/scan/move', { method: 'POST', body, headers, culture }).then(answer), [503, JSON_TYPE, `{"error":"${text}"}`]);
            assert.deepEqual(await busy.call('/api/scan/move/b', { headers, culture }).then(answer), [503, JSON_TYPE, `{"error":"${text}"}`]);
        }
        assert.equal(f.everything(), before);
    };
    await inUse();
    assert.equal((await broken.call('/api/scan/move', { method: 'POST', body, headers })).status, 500);
    assert.equal(rows(f.file, 'SELECT 1 FROM ScanRequests').length, 0);
    // The same for a list that was booked, whose answer was lost: the busy database cannot tell. Afterwards it is known
    assert.equal((await f.post(body))[0], 200);
    await inUse();
    assert.deepEqual(await f.ask('b'), [200, JSON_TYPE, '{"booked":true,"result":{"rows":1,"kitsBack":[]}}']);
    assert.equal(f.out(f.drill), 1);
});

test('a list into a machine: booked for Staff, sent again it gets its answer, refused in the language of the page, with the row', async (t) => {
    const f = fixture(t), laptop = f.drill, unit = addUnit(f.file, laptop, 'L1'), ram = f.reusable('RAM', 4);
    const body = { requestId: 'm-1', rows: [{ itemId: ram, quantity: 2 }], intoUnitId: unit, intoClientMachineId: null };
    for (let i = 0; i < 2; i++) assert.deepEqual(await f.post(body, { roles: 'Staff' }), [200, JSON_TYPE, '{"rows":1,"kitsBack":[]}']);
    assert.deepEqual([f.out(ram), f.recordsOf(ram).map((r) => r['InstalledInUnitId'])], [2, [unit]]);
    const itself = { ...body, requestId: 'm-2', rows: [{ itemId: ram }, { itemId: laptop, unitId: unit }] };
    assert.deepEqual(await f.post(itself, { culture: 'de' }), [400, JSON_TYPE, '{"row":1,"error":"Drill (S/N L1) kann nicht in sich selbst eingebaut werden."}']);
    assert.deepEqual(await f.post({ ...body, requestId: 'm-3', to: 'Anna' }, { culture: 'de' }), [400, JSON_TYPE, '{"row":null,"error":"Eine Liste kann nur ein Ziel haben."}']);
    assert.deepEqual(await f.post({ ...body, requestId: 'm-4', intoUnitId: null, intoClientMachineId: 5 }), [400, JSON_TYPE, '{"row":null,"error":"This machine no longer exists."}']);
    assert.deepEqual(await f.post({ ...body, requestId: 'm-5', intoUnitId: 'L1' }), [400, JSON_TYPE, '{"error":"The request is not valid."}']);
    assert.deepEqual(await f.post(body, { roles: 'Viewer' }), [403, null, '']);
    assert.equal(f.out(ram), 2);
});

test('a list into a machine with a client: without the answer it is a question, booked with one, and anything but yes or no is no request', async (t) => {
    const f = fixture(t), ram = f.reusable('RAM', 4);
    sql(f.file, "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.machines.ask', 'true', '2026-01-01 00:00:00')");
    f.client(4, null, 'Ada', 'Miller');
    sql(f.file, "INSERT INTO ClientMachines (Id, ClientId, Name, Number, NumberKey, CreatedAt) VALUES (1, 4, 'PC', 'P1', 'P1', '2026-01-01 00:00:00')");
    const body = { requestId: 'q-1', rows: [{ itemId: ram, quantity: 2 }], intoClientMachineId: 1 };
    assert.deepEqual(await f.post(body), [400, JSON_TYPE, '{"row":null,"error":"Do the parts stay there or come back?","asks":true}']);
    assert.deepEqual(await f.post({ ...body, comesBack: null }, { culture: 'de' }), [400, JSON_TYPE, '{"row":null,"error":"Bleiben die Teile dort oder kommen sie zurück?","asks":true}']);
    assert.deepEqual(await f.post({ ...body, comesBack: 'yes' }), [400, JSON_TYPE, '{"error":"The request is not valid."}']);
    assert.equal(f.out(ram), 0);
    // The same request with the answer: nothing was saved under it
    assert.deepEqual(await f.post({ ...body, comesBack: true }), [200, JSON_TYPE, '{"rows":1,"kitsBack":[]}']);
    assert.deepEqual(f.recordsOf(ram).map((r) => [r['Quantity'], r['ComesBack']]), [[2, 1]]);
});

test('a list that names its view (#462): what fits is booked for Staff, anything else refused in the language of the page', async (t) => {
    const f = fixture(t), returns = f.shelf('Returns');
    sql(f.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (?)', returns);
    assert.equal((await f.post({ requestId: 'v-1', rows: [{ itemId: f.drill, quantity: 3 }], to: 'Anna', view: 'out' }, { roles: 'Staff' }))[0], 200);
    const recordId = Number(f.recordsOf(f.drill)[0]!['Id']), old = 'Diese Seite ist nicht mehr aktuell. Neu laden und noch einmal versuchen.';
    // An empty "Where to" is no return, and a return needs to say whose it is
    assert.deepEqual(await f.post({ requestId: 'v-2', rows: [{ itemId: f.drill, recordId }], view: 'out' }, { culture: 'de' }), [400, JSON_TYPE, `{"row":null,"error":"${old}"}`]);
    assert.deepEqual(await f.post({ requestId: 'v-2', rows: [{ itemId: f.drill, recordId }, { itemId: f.drill }], view: 'in' }, { culture: 'de' }), [400, JSON_TYPE, `{"row":1,"error":"${old}"}`]);
    const into = { locationId: returns, check: true, view: 'in' };
    assert.deepEqual(await f.post({ requestId: 'v-2', rows: [{ itemId: f.drill, recordId, toStock: true }, { itemId: f.drill, recordId, quantity: 2 }], ...into }), [200, JSON_TYPE, '{"rows":2,"kitsBack":[]}']);
    assert.deepEqual(f.recordsOf(f.drill).filter((r) => r['CheckedInAt'] === null).map((r) => [r['Quantity'], r['CheckedOutBy']]), [[2, 'In check: Returns']]);
    for (const bad of [{ view: 5 }, { rows: [{ itemId: f.drill, toStock: 'yes' }] }])
        assert.deepEqual(await f.post({ requestId: 'v-3', rows: [{ itemId: f.drill }], to: 'Anna', ...bad }), [400, JSON_TYPE, '{"error":"The request is not valid."}']);
});

test('one item is moved to a location: 200 without a body, a refusal as plain text', async (t) => {
    const f = fixture(t);
    const shelfB = f.shelf('Shelf B');
    const move = (body: unknown, more = {}) => f.send('/api/inventory/move', { method: 'POST', body, ...more });
    assert.deepEqual(await move({ itemId: f.drill, locationId: shelfB }, { roles: 'Staff' }), [200, null, '']);
    assert.deepEqual([f.place(f.drill), f.logs().at(-1)!['Username']], ['Shelf B', 'kim']);
    assert.deepEqual(await move({ itemId: f.drill, locationId: 999 }), [400, 'text/plain', 'This location no longer exists.']);
    assert.deepEqual(await move({ itemId: 999, locationId: shelfB }), [400, 'text/plain', 'Item 999 not found.']);
    assert.deepEqual(await move('null'), [400, null, '']);
    assert.deepEqual(await move('{"itemId":"x"}'), [400, JSON_TYPE, '{"error":"The request is not valid."}']);
});

test('GET /api/scan of a box after it was moved: where it is and what is in it, for a Viewer too', async (t) => {
    const f = fixture(t);
    const [shelf, box] = [f.shelf('Shelf A'), f.shelf('Box 7')] as const, code = (id: number) => `/api/scan?code=LOC${String(id).padStart(5, '0')}`;
    const card = async (id: number, roles: string) => (JSON.parse((await f.send(code(id), { roles }))[2]) as { location: Record<string, unknown> }).location;
    await f.send('/api/inventory/move', { method: 'POST', body: { itemId: f.drill, locationId: box } });
    const plain = Object.keys(await card(box, 'Staff'));
    assert.deepEqual(plain, ['id', 'name', 'code', 'contents', 'canMove']);
    assert.deepEqual(await f.send('/api/inventory/locations/move', { method: 'POST', body: { id: box, parentId: shelf } }), [200, null, '']);
    for (const [roles, canMove] of [['Staff', true], ['Viewer', false]] as const) {
        const [on, there] = [await card(shelf, roles), await card(box, roles)];
        assert.deepEqual([on['boxes'], on['itemsWithin'], on['contents'], on['canMove']], [[{ id: box, name: 'Box 7', code: code(box).slice(-8), items: 1 }], 1, [], canMove]);
        assert.deepEqual([there['inside'], Object.keys(there)], [[{ id: shelf, name: 'Shelf A' }], [...plain, 'inside']]);
    }
});
