// The booking routes of one item (src/modules/stock/book-routes.ts, #65 step 10a): the roles, who books (X-Internal-User,
// 503 without a readable one), the bodies, the answers, a refusal as plain text in the visitor's language, and a database
// that stays busy, and a request its caller has given up.
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { holdWrites, releaseWrites } from '../src/lib/db-access.ts';
import { checkOutKit } from '../src/modules/kits/kit-book.ts';
import { SENT_HEADER, USER_HEADER } from '../src/visitor.ts';
import { timed } from './helpers.ts';
import { answer, JSON_TYPE, rows, sentAgo, setting, stepApp, type Call } from './step7-helpers.ts';
import { stock } from './stock-helpers.ts';
import { addUnit } from './stock-read-helpers.ts';

const encode = (value: unknown): string => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
const KIM = { id: 7, username: 'kim-ü', account: '7:2026' };

function fixture(t: { after(fn: () => void): void }) {
    const s = stock(t);
    setting(s.file, 'module.machines.enabled', 'true');
    const drill = s.reusable('Drill', 5, 'DR-1'), screws = s.consumable('Screws', 20);
    const lines: unknown[] = [];
    const { call } = stepApp(s.file, undefined, undefined, { log: (level, msg) => lines.push([level, msg]) });
    const post = (action: string, body: unknown, more: Call & { user?: string | null } = {}) => call(`/api/inventory/${action}`, {
        method: 'POST', body, ...more, headers: { ...more.headers, ...(more.user === null ? {} : { [USER_HEADER]: more.user ?? encode(KIM) }) },
    }).then(answer);
    return { ...s, drill, screws, post, lines, call };
}
type Fixture = ReturnType<typeof fixture>;
const taken = async (f: Fixture, quantity = 1): Promise<number> =>
    (JSON.parse((await f.post('checkout', { itemId: f.drill, checkedOutBy: 'Sam', quantity }))[2]) as { id: number }).id;

test('all seven book as the visitor, each with its answer', async (t) => {
    const f = fixture(t);
    const [status, type, text] = await f.post('checkout', { itemId: f.drill, checkedOutBy: 'Sam', quantity: 2, notes: 'süß', jobNumber: 'J-1' });
    const at = '2026-12-15T12:00:00.000Z';
    assert.deepEqual([status, type, text], [200, JSON_TYPE, `{"id":1,"inventoryItemId":${f.drill},"itemName":"Drill","checkedOutBy":"Sam","quantity":2,`
        + `"checkedOutAt":"${at}","checkedInAt":null,"isLost":false,"notes":"süß","clientId":null,"jobNumber":"J-1","writtenOffAt":null,"writtenOffBy":null}`]);
    const record = async (action: string) => JSON.parse((await f.post(action, { recordId: 1, notes: null }))[2]) as Record<string, unknown>;
    const lost = await record('lost');
    assert.deepEqual([lost['isLost'], lost['checkedInAt'], lost['notes']], [true, at, 'süß']);
    assert.deepEqual((await record('found'))['checkedInAt'], null);
    assert.equal((await record('checkin'))['checkedInAt'], at);
    const second = await taken(f);
    await f.post('lost', { recordId: second });
    const gone = JSON.parse((await f.post('writeoff', { recordId: second, notes: 'river' }))[2]) as Record<string, unknown>;
    assert.deepEqual([gone['writtenOffBy'], gone['writtenOffAt'], gone['notes']], ['kim-ü', at, 'river']);
    assert.deepEqual(await f.post('consume', { itemId: f.screws, quantity: 3, notes: null }), [200, null, '']);
    assert.deepEqual(await f.post('restock', { itemId: f.screws, quantity: 5, notes: null }), [200, null, '']);
    assert.deepEqual([f.counters(f.drill), f.counters(f.screws).quantity], [{ quantity: 4, checkedOut: 0, lost: 0 }, 22]);
    assert.deepEqual([...new Set(f.logs().map((l) => `${String(l['UserId'])} ${String(l['Username'])}`))], ['7 kim-ü'], 'the login name, never the display name');
    assert.deepEqual(f.logs().map((l) => l['Action']), ['CheckOut', 'Lost', 'Found', 'CheckIn', 'CheckOut', 'Lost', 'WriteOff', 'Consume', 'Restock']);
});

test('a part comes out of a machine with the button, for Staff: the answer names the machine, and there is no way back', async (t) => {
    const f = fixture(t), laptop = f.reusable('Laptop', 1), unit = addUnit(f.file, laptop, 'L1'), staff = { roles: 'Staff' };
    const body = { requestId: 'in', rows: [{ itemId: f.drill, quantity: 2 }], intoUnitId: unit };
    assert.equal((await f.call('/api/scan/move', { method: 'POST', body, ...staff, headers: { [USER_HEADER]: encode(KIM) } })).status, 200);
    const back = JSON.parse((await f.post('checkin', { recordId: 1, notes: null }, staff))[2]) as Record<string, unknown>;
    assert.deepEqual([Object.keys(back).at(-1), back['installed'], f.counters(f.drill)],
        ['installed', { unitId: unit, itemId: laptop, machine: 'Laptop (S/N L1)', in: [], state: 'free', stays: false }, { quantity: 5, checkedOut: 0, lost: 0 }]);
    const undo = { recordId: 1, checkedInAt: back['checkedInAt'], notes: null };
    for (const [culture, no] of [['en', 'This check-in can no longer be undone.'], ['de', 'Diese Rückgabe lässt sich nicht mehr rückgängig machen.']])
        assert.deepEqual(await f.post('checkin/undo', undo, { ...staff, culture }), [400, 'text/plain', no]);
    // A piece with a number is refused to a person while it is in there
    const disk = f.reusable('Disk', 1), piece = addUnit(f.file, disk, 'D1');
    await f.call('/api/scan/move', { method: 'POST', body: { requestId: 'in-2', rows: [{ itemId: disk, unitId: piece }], intoUnitId: unit }, ...staff, headers: { [USER_HEADER]: encode(KIM) } });
    assert.deepEqual(await f.post('checkout', { itemId: disk, checkedOutBy: 'Sam', quantity: 1, unitId: piece }, { ...staff, culture: 'de' }),
        [400, 'text/plain', 'S/N D1 ist in Laptop (S/N L1) eingebaut und muss zuerst ausgebaut werden.']);
});

test('the bookings of a part in a machine answer with the machine and all places around it: lost, found, written off, taken out', async (t) => {
    const f = fixture(t), laptop = f.reusable('Laptop', 1), unit = addUnit(f.file, laptop, 'L1');
    rows(f.file, "INSERT INTO Locations (Name) VALUES ('Shelf A') RETURNING Id");
    rows(f.file, "INSERT INTO Locations (Name, ParentId) SELECT 'Box 7', Id FROM Locations WHERE Name = 'Shelf A' RETURNING Id");
    rows(f.file, "UPDATE InventoryItems SET Location = 'Box 7' WHERE Id = ? RETURNING Id", laptop);
    for (const requestId of ['in-1', 'in-2'])
        assert.equal((await f.call('/api/scan/move', { method: 'POST', body: { requestId, rows: [{ itemId: f.drill, quantity: 1 }], intoUnitId: unit }, headers: { [USER_HEADER]: encode(KIM) } })).status, 200);
    const [first, second] = f.records().map((r) => Number(r['Id'])) as [number, number];
    const installed = { unitId: unit, itemId: laptop, machine: 'Laptop (S/N L1)', in: [], state: 'free', location: 'Box 7', locationIn: ['Shelf A'], stays: false };
    for (const [action, recordId] of [['lost', first], ['found', first], ['lost', first], ['writeoff', first], ['checkin', second]] as const) {
        const [status, , text] = await f.post(action, { recordId, notes: null });
        assert.equal(status, 200, `${action}: ${text}`);
        const answered = JSON.parse(text) as Record<string, unknown>;
        assert.deepEqual([Object.keys(answered).at(-1), answered['installed']], ['installed', installed], action);
    }
});

test('the roles: staff take, return and use; only managers and admins do the rest; the right ones pass', async (t) => {
    const f = fixture(t);
    const before = f.everything();
    for (const action of ['checkout', 'checkin', 'checkin/undo', 'lost', 'found', 'writeoff', 'writeoff/check', 'writeoff/shelf', 'consume', 'restock', 'locations/move', 'units/link', 'units/add', 'units/rename', 'units/asset', 'units/remove']) {
        const staff = ['checkout', 'checkin', 'checkin/undo', 'consume', 'locations/move'].includes(action);
        for (const [roles, allowed] of [[null, false], ['Viewer', false], ['Staff', staff], ['Manager', true], ['Admin', true]] as const) {
            const [status, , text] = await f.post(action, {}, { roles });
            assert.deepEqual([status, text !== ''], allowed ? [400, true] : [403, false], `${action} ${roles}`);
        }
        assert.equal((await stepApp(null).call(`/api/inventory/${action}`, { method: 'POST', body: {} })).status, 503, 'no database');
    }
    assert.equal(f.everything(), before);
});

test('a return is taken back with what its answer said, by staff too, once', async (t) => {
    const f = fixture(t), staff = { roles: 'Staff' }, id = await taken(f, 2);
    const back = JSON.parse((await f.post('checkin', { recordId: id, notes: 'torn' }, staff))[2]) as { checkedInAt: string };
    const body = { recordId: id, checkedInAt: back.checkedInAt, notes: null };
    const [status, type, text] = await f.post('checkin/undo', body, staff);
    const { checkedInAt, notes, quantity } = JSON.parse(text) as Record<string, unknown>;
    assert.deepEqual([status, type, checkedInAt, notes, quantity, f.counters(f.drill).checkedOut], [200, JSON_TYPE, null, null, 2, 2]);
    const before = f.everything();
    for (const [culture, no] of [['en', 'This check-in can no longer be undone.'], ['de', 'Diese Rückgabe lässt sich nicht mehr rückgängig machen.']] as const)
        assert.deepEqual(await f.post('checkin/undo', body, { ...staff, culture }), [400, 'text/plain', no]);
    assert.equal(f.everything(), before);
});

test('only the return of a piece of a kit names its kit, as it cannot be undone', async (t) => {
    const f = fixture(t), kit = f.kit('Case', [[f.drill, 1]]);
    const back = async (recordId: number) => JSON.parse((await f.post('checkin', { recordId }, { roles: 'Staff' }))[2]) as Record<string, unknown>;
    const own = await taken(f);
    await f.book((c) => checkOutKit(c, { kitId: kit, quantity: 1, checkedOutBy: 'Bea', clientId: null, notes: null, allowPartialFallback: false, jobNumber: null }));
    const part = Number(rows(f.file, 'SELECT Id FROM CheckoutRecords WHERE KitCheckoutId = 1')[0]!['Id']);
    assert.equal('kitCheckoutId' in await back(own), false);
    const { kitCheckoutId, checkedInAt } = await back(part);
    assert.equal(kitCheckoutId, 1);
    assert.deepEqual(await f.post('checkin/undo', { recordId: part, checkedInAt, notes: null }), [400, 'text/plain', 'This check-in can no longer be undone.']);
});

test('a return that wrote its note on another record of the check place says what that had before, for undo', async (t) => {
    const f = fixture(t), staff = { roles: 'Staff' };
    const place = Number(rows(f.file, "INSERT INTO Locations (Name) VALUES ('Returns') RETURNING Id")[0]!['Id']);
    rows(f.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (?) RETURNING LocationId', place);
    for (const requestId of ['one', 'two']) await f.call('/api/scan/move', { method: 'POST', body: { requestId, rows: [{ itemId: f.drill, quantity: 1, recordId: 0 }], locationId: place }, ...staff, headers: { [USER_HEADER]: encode(KIM) } });
    rows(f.file, "UPDATE CheckoutRecords SET CheckedOutAt = '2026-12-0' || Id || ' 08:00:00', Notes = 'note ' || Id RETURNING Id");
    // The shelf is full of pieces that came back since, so A is on the first record
    addUnit(f.file, f.drill, 'A', { CreatedAt: '2026-12-01 12:00:00' });
    for (const serial of ['B', 'C', 'D']) {
        const id = addUnit(f.file, f.drill, serial, { CreatedAt: '2026-12-01 12:00:00' });
        rows(f.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, UnitId)
            VALUES (?, 'Kim', 1, '2026-12-03 08:00:00', '2026-12-04 08:00:00', 0, ?) RETURNING Id`, f.drill, id);
    }
    const back = JSON.parse((await f.post('checkin', { recordId: 1, notes: 'typed' }, staff))[2]) as Record<string, unknown>;
    assert.deepEqual([back['id'], back['notes'], Object.entries(back).at(-1)], [2, 'typed', ['notesBefore', 'note 2']]);
    const { id: recordId, checkedInAt, notesBefore: notes } = back;
    assert.equal((JSON.parse((await f.post('checkin/undo', { recordId, checkedInAt, notes }, staff))[2]) as { notes: string }).notes, 'note 2');
});

test('one piece with a serial number: taken, moved, returned, and said later which one a record is about', async (t) => {
    const f = fixture(t);
    const a = addUnit(f.file, f.drill, 'FXC'), b = addUnit(f.file, f.drill, 'GYD');
    rows(f.file, "INSERT INTO Locations (Name) VALUES ('Shelf B') RETURNING Id");
    const staff = { roles: 'Staff' }, unit = { id: a, serialNumber: 'FXC' };
    const body = { itemId: f.drill, checkedOutBy: 'Sam', quantity: 1, unitId: a };
    const answered = async (action: string, json: unknown): Promise<Record<string, unknown>> => {
        const [status, type, text] = await f.post(action, json, staff);
        assert.deepEqual([status, type], [200, JSON_TYPE], text);
        return JSON.parse(text) as Record<string, unknown>;
    };
    const out = await answered('checkout', body);
    assert.deepEqual([out['unit'], Object.keys(out).at(-1)], [unit, 'unit']);
    assert.deepEqual(await f.post('checkout', body, { ...staff, culture: 'de' }), [400, 'text/plain', 'S/N FXC ist schon an Sam ausgeliehen.']);
    assert.deepEqual(await f.post('move', { itemId: f.drill, locationId: 1, unitId: a }, staff), [200, null, '']);
    assert.deepEqual([rows(f.file, 'SELECT LocationId FROM ItemUnits ORDER BY Id').map((r) => r['LocationId']), f.item(f.drill)['Location']], [[1, null], null]);
    assert.deepEqual((await answered('checkin', { recordId: out['id'] }))['unit'], unit);
    // The tests' clock stands still: that return was before the next loan
    rows(f.file, "UPDATE CheckoutRecords SET CheckedInAt = '2026-01-02 08:00:00' WHERE Id = 1 RETURNING Id");
    // A record from before: a member of staff who takes a piece of it back may say which one it is
    const three = Number((await answered('checkout', { ...body, quantity: 3, unitId: null }))['id']);
    const back = await answered('checkin', { recordId: three, unitId: a });
    assert.deepEqual([back['quantity'], back['unit'], f.counters(f.drill).checkedOut], [1, unit, 2]);
    // Sent again, it takes no second piece back
    assert.deepEqual(await f.post('checkin', { recordId: three, unitId: a }, { ...staff, culture: 'de' }),
        [400, 'text/plain', 'S/N FXC ist seit Beginn dieser Ausleihe zurückgekommen und gehört nicht mehr zu den ausgeliehenen Stücken.']);
    // Without taking it back only managers and admins; the answer names the new record of the piece
    assert.equal((await f.post('units/link', { id: b, recordId: three }, staff))[0], 403);
    assert.deepEqual(await f.post('units/link', { id: b, recordId: three }), [200, JSON_TYPE, `{"id":${b},"recordId":4}`]);
    assert.deepEqual(f.records().map((r) => [r['Quantity'], r['UnitId'], r['CheckedInAt'] === null]), [[1, a, false], [1, null, true], [1, a, false], [1, b, true]]);
    assert.deepEqual(await f.post('units/link', { id: b, recordId: 4 }, { culture: 'de' }), [400, 'text/plain', 'Diese Ausleihe hat schon eine Seriennummer.']);
});

test('serial numbers over HTTP: added, asked about with 409, changed and removed', async (t) => {
    const f = fixture(t);
    const saw = f.reusable('Saw', 1), manager = { roles: 'Manager' };
    const send = async (action: string, body: unknown, more = {}) => {
        const [status, type, text] = await f.post(`units/${action}`, body, { ...manager, ...more });
        return [status, type === JSON_TYPE ? JSON.parse(text) : text] as [number, Record<string, unknown> | string];
    };
    const record = await taken(f, 2);
    assert.deepEqual(await send('add', { itemId: f.drill, serialNumber: ' FXC ' }),
        [200, { id: 1, serialNumber: 'FXC', quantity: 5, active: 1, outWithout: [{ recordId: record, holder: 'Sam', quantity: 2 }] }]);
    assert.deepEqual(await send('add', { itemId: f.drill, serialNumber: 'fxc' }, { culture: 'de' }), [400, 'S/N FXC ist schon vorhanden.']);
    // One question after the other, each with every answer so far
    const ean = { itemId: saw, serialNumber: '4006381333931' };
    assert.equal((await send('add', { itemId: saw, serialNumber: 'A' }))[0], 200);
    const before = f.everything();
    assert.deepEqual(await send('add', ean, { culture: 'de' }), [409, { error: 'Diese Nummer ist vermutlich auf jedem Stück gleich. Trotzdem hinzufügen?', ask: 'product' }]);
    assert.deepEqual(await send('add', { ...ean, sameOnEvery: true }, { culture: 'de' }), [409, { error: 'Es gibt mehr Seriennummern als Stücke. Die Menge von 1 auf 2 erhöhen?', ask: 'quantity', quantity: 2 }]);
    assert.equal(f.everything(), before);
    assert.deepEqual(await send('add', { ...ean, sameOnEvery: true, raise: true }), [200, { id: 3, serialNumber: ean.serialNumber, quantity: 2, active: 2 }]);
    assert.deepEqual(await send('rename', { id: 3, serialNumber: 'B' }), [200, { id: 3, serialNumber: 'B' }]);
    assert.deepEqual(await send('remove', { id: 3, gone: true }), [200, { quantity: 1, active: 1 }]);
    assert.deepEqual(await send('add', { itemId: saw, serialNumber: 'B', raise: true }), [200, { id: 3, serialNumber: 'B', quantity: 2, active: 2, restored: true }]);
    // Whether the piece is gone must be said
    assert.deepEqual(await send('remove', { id: 3 }), [400, { error: 'The request is not valid.' }]);
    assert.deepEqual(await send('remove', { id: 3, gone: false }), [200, { quantity: 2, active: 1 }]);
    // In check the holder is the place
    await f.post('checkin', { recordId: record });
    rows(f.file, "INSERT INTO Locations (Name) VALUES ('Returns') RETURNING Id");
    rows(f.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (1) RETURNING LocationId');
    const held = await taken(f);
    rows(f.file, 'INSERT INTO CheckRecords (CheckoutRecordId, LocationId) VALUES (?, 1) RETURNING LocationId', held);
    const [, answered] = await send('add', { itemId: f.drill, serialNumber: 'GYD' });
    assert.deepEqual((answered as Record<string, unknown>)['outWithout'], [{ recordId: held, holder: 'Returns', quantity: 1, check: true }]);
});

test('a write-off over HTTP asks which piece it was: 409 with those to choose from, then the answer', async (t) => {
    const f = fixture(t), a = addUnit(f.file, f.drill, 'A'), b = addUnit(f.file, f.drill, 'B'), record = await taken(f);
    await f.post('lost', { recordId: record });
    const before = f.everything(), pieces = `"pieces":[{"id":${a},"serialNumber":"A"},{"id":${b},"serialNumber":"B"}]`;
    const says = { en: "The lost piece may have a serial number. Say first which one it was. With 'None of these, or not known' all serial numbers stay in the list.",
        de: 'Das verlorene Stück kann eine Seriennummer haben. Zuerst angeben, welches es war. Mit „Keines davon oder nicht bekannt“ bleiben alle Seriennummern in der Liste.' };
    for (const culture of ['en', 'de'] as const) for (const unitId of [undefined, null])
        assert.deepEqual(await f.post('writeoff', { recordId: record, notes: 'river', unitId }, { culture }), [409, JSON_TYPE, `{"error":"${says[culture]}","ask":"which",${pieces}}`]);
    assert.deepEqual(await f.post('writeoff', { recordId: record, unitId: 'x' }), [400, JSON_TYPE, '{"error":"The request is not valid."}']);
    assert.equal((await f.post('writeoff', { recordId: record, unitId: a }, { roles: 'Staff' }))[0], 403);
    // With as many numbers as pieces one of them must be named
    rows(f.file, 'UPDATE InventoryItems SET Quantity = 2 WHERE Id = ? RETURNING Id', f.drill);
    const [status, , text] = await f.post('writeoff', { recordId: record, unitId: 0 });
    assert.ok(status === 409 && text.endsWith(`"ask":"which",${pieces},"must":true}`), text);
    rows(f.file, 'UPDATE InventoryItems SET Quantity = 5 WHERE Id = ? RETURNING Id', f.drill);
    assert.equal(f.everything(), before);
    const [done, , gone] = await f.post('writeoff', { recordId: record, notes: 'river', unitId: b });
    assert.deepEqual([done, (JSON.parse(gone) as Record<string, unknown>)['notes'], f.counters(f.drill)], [200, 'river', { quantity: 4, checkedOut: 0, lost: 0 }]);
});

test('what was not lost is written off over HTTP: from check and from the shelf, each with its answer, the refusals and the question', async (t) => {
    const f = fixture(t), free = addUnit(f.file, f.drill, 'A'), record = await taken(f, 2), at = '2026-12-15T12:00:00.000Z';
    const place = Number(rows(f.file, "INSERT INTO Locations (Name) VALUES ('Returns') RETURNING Id")[0]!['Id']);
    rows(f.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (?) RETURNING LocationId', place);
    const mark = () => rows(f.file, 'INSERT INTO CheckRecords (CheckoutRecordId, LocationId) VALUES (?, ?) RETURNING LocationId', record, place);
    const check = { recordId: record, quantity: 1, placeId: place, inCheck: 2 }, before = f.everything();
    assert.deepEqual(await f.post('writeoff/check', check, { culture: 'de' }), [400, 'text/plain', 'Drill ist an Sam ausgeliehen und muss zurückgenommen werden, bevor es abgeschrieben werden kann.']);
    mark();
    const [status, type, text] = await f.post('writeoff/check', check);
    assert.deepEqual([status, type], [409, JSON_TYPE]);
    assert.ok(text.endsWith(`"ask":"which","pieces":[{"id":${free},"serialNumber":"A"}]}`), text);
    assert.deepEqual(await f.post('writeoff/shelf', { unitId: free, recordId: 'x' }), [400, JSON_TYPE, '{"error":"The request is not valid."}']);
    assert.deepEqual(await f.post('writeoff/shelf', { unitId: 999 }), [400, 'text/plain', 'This serial number no longer exists.']);
    assert.equal(f.everything(), before);
    const answered = async (action: string, body: unknown) => JSON.parse((await f.post(action, body))[2]) as Record<string, unknown>;
    const one = await answered('writeoff/check', { ...check, unitId: 0, notes: 'cracked' });
    assert.deepEqual([one['quantity'], one['isLost'], one['checkedInAt'], one['writtenOffAt'], one['writtenOffBy'], one['notes'], one['direct']], [1, false, at, at, 'kim-ü', 'cracked', true]);
    const other = await answered('writeoff/shelf', { unitId: free, notes: null });
    assert.deepEqual([other['checkedOutBy'], other['writtenOffAt'], other['unit'], other['direct']], ['', at, { id: free, serialNumber: 'A' }, true]);
    assert.deepEqual(f.counters(f.drill), { quantity: 3, checkedOut: 1, lost: 0 });
    // Sent again
    assert.equal((await f.post('writeoff/check', { ...check, unitId: 0 }))[0], 400);
    assert.equal((await f.post('writeoff/shelf', { unitId: free }))[0], 400);
    assert.deepEqual(f.counters(f.drill), { quantity: 3, checkedOut: 1, lost: 0 });
});

test('a location into another one: every refusal with its text, once written, and never an item', async (t) => {
    const f = fixture(t), staff = { roles: 'Staff' };
    const [shelf, box, small, returns] = ['Shelf A', 'Box 7', 'Box 3', 'Returns'].map((name) => Number(rows(f.file, 'INSERT INTO Locations (Name) VALUES (?) RETURNING Id', name)[0]!['Id'])) as [number, number, number, number];
    rows(f.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (?) RETURNING LocationId', returns);
    rows(f.file, "UPDATE InventoryItems SET Location = 'Box 7' WHERE Id = ? RETURNING Id", f.drill);
    const move = (body: unknown, more = {}) => f.post('locations/move', body, { ...staff, ...more });
    const parents = () => rows(f.file, 'SELECT ParentId FROM Locations ORDER BY Id').map((r) => r['ParentId']);
    const item = f.item(f.drill);
    assert.deepEqual(await move({ id: small, parentId: box }), [200, null, '']);
    for (let i = 0; i < 2; i++) assert.deepEqual(await move({ id: box, parentId: shelf }), [200, null, ''], 'sent again');
    assert.deepEqual(parents(), [null, shelf, box, null]);
    assert.deepEqual(f.logs().map((l) => [l['Username'], l['Action'], l['Details']]), [
        ['kim-ü', 'LocationMoved', "Location 'Box 3' moved from 'none' to 'Box 7'"], ['kim-ü', 'LocationMoved', "Location 'Box 7' with 1 item moved from 'none' to 'Shelf A'"],
    ]);
    assert.deepEqual([f.item(f.drill), f.messages()], [item, []]);
    const before = f.everything(), inside = parents(), gone = 'Diesen Lagerort gibt es nicht mehr.';
    for (const [body, text] of [
        [{ id: box, parentId: box }, '„Box 7“ kann nicht in sich selbst liegen.'],
        [{ id: shelf, parentId: small }, '„Shelf A“ kann nicht nach „Box 3“ umgelagert werden, weil „Box 3“ in „Shelf A“ liegt.'],
        [{ id: box, parentId: returns }, '„Returns“ ist ein Prüfplatz. Andere Lagerorte können dort nicht liegen.'],
        // Without a place it is not taken out: only the settings do that
        [{ id: 999, parentId: shelf }, gone], [{ id: box, parentId: 999 }, gone], [{ id: box }, gone], [{}, gone],
    ] as const) assert.deepEqual(await move(body, { culture: 'de' }), [400, 'text/plain', text]);
    const invalid = [400, JSON_TYPE, '{"error":"The request is not valid."}'];
    for (const body of [{ id: box, parentId: null }, { id: 'x', parentId: shelf }, '{']) assert.deepEqual(await move(body), invalid);
    assert.deepEqual(await move('null'), [400, null, '']);
    assert.deepEqual([f.everything(), parents()], [before, inside]);
});

test('without a readable user 503, and nothing is booked', async (t) => {
    const f = fixture(t);
    const before = f.everything();
    const body = { itemId: f.drill, checkedOutBy: 'Sam', quantity: 1 };
    const broken = [null, '', '%%%', '{"id":1}', encode('nope'), encode('null'), encode([1]), encode({ ...KIM, id: 0 }), encode({ ...KIM, id: -1 }),
        encode({ ...KIM, id: 1.5 }), encode({ ...KIM, id: '7' }), encode({ id: 7, account: 'a' }), encode({ ...KIM, username: '' }), encode({ id: 7, username: 'kim' }),
        Buffer.from([0xff, 0xfe]).toString('base64url'), `${encode(KIM)}=`, `${encode(KIM)}, ${encode(KIM)}`];
    for (const user of broken) assert.deepEqual(await f.post('checkout', body, { user }), [503, null, ''], String(user));
    assert.equal(f.everything(), before);
    assert.deepEqual(f.lines[0], ['error', 'a booking without a readable user was not made']);
    assert.equal((await f.post('checkout', body))[0], 200);
});

test('bodies: null is 400 empty, one that cannot be read 400 with the text; missing members are 0 or none', async (t) => {
    const f = fixture(t);
    const invalid = [400, JSON_TYPE, '{"error":"The request is not valid."}'];
    for (const action of ['checkout', 'checkin', 'checkin/undo', 'lost', 'found', 'writeoff', 'writeoff/check', 'writeoff/shelf', 'consume', 'restock', 'units/link']) {
        assert.deepEqual(await f.post(action, 'null'), [400, null, ''], action);
        for (const bad of ['', '{', '[]', ...(action === 'units/link' ? [] : ['{"notes":5}']), '{"itemId":"x","recordId":"x"}', ...(['checkout', 'checkin'].includes(action) ? ['{"unitId":"x"}'] : [])]) assert.deepEqual(await f.post(action, bad), invalid, `${action} ${bad}`);
        assert.deepEqual(await f.post(action, '{}', { type: 'text/plain' }), invalid);
        assert.deepEqual(await f.post(action, '{}', { culture: 'de' }), [400, 'text/plain',
            ['checkout', 'consume', 'restock'].includes(action) ? 'Die Menge muss mindestens 1 sein.' : action === 'writeoff/shelf' ? 'Diese Seriennummer gibt es nicht mehr.' : 'Ausleihe nicht gefunden.'], action);
    }
    assert.deepEqual(await f.post('checkout', '{"itemId":2147483648,"quantity":1}'), invalid);
});

test('a refusal: 400 with its text as text/plain, in the language of the visitor', async (t) => {
    const f = fixture(t);
    const body = { itemId: f.drill, checkedOutBy: 'Sam', quantity: 6 };
    assert.deepEqual(await f.post('checkout', body), [400, 'text/plain', 'Only 5 available. Cannot check out 6.']);
    assert.deepEqual((await f.post('checkout', { ...body, itemId: 999 }, { culture: 'de' })), [400, 'text/plain', 'Artikel nicht gefunden.']);
    const id = await taken(f);
    await f.post('checkin', { recordId: id });
    assert.deepEqual(await f.post('checkin', { recordId: id }), [400, 'text/plain', 'This item is already checked in.']);
    assert.deepEqual(await f.post('consume', { itemId: f.screws, quantity: 21 }), [400, 'text/plain', 'Only 20 in stock. Cannot consume 21.']);
    assert.deepEqual(await f.post('restock', { itemId: f.screws, quantity: 2_147_483_647 }), [400, 'text/plain', 'Quantity must be at most 2147483647.']);
});

test('a database that stays busy: 503 with the text, nothing booked; any other error is a 500', async (t) => {
    const s = stock(t);
    const drill = s.reusable('Drill', 5);
    const body = { itemId: drill, checkedOutBy: 'Sam', quantity: 1 }, headers = { [USER_HEADER]: encode(KIM) };
    const failing = (error: Error) => stepApp(s.file, undefined, (db) => ({ ...db, write: () => Promise.reject(error) }));
    const busy = failing(Object.assign(new Error('database is locked'), { errcode: 5 }));
    const send = (app: ReturnType<typeof stepApp>, culture: string) => app.call('/api/inventory/checkout', { method: 'POST', body, headers, culture }).then(answer);
    assert.deepEqual(await send(busy, 'en'), [503, JSON_TYPE, '{"error":"The data is in use right now. Nothing was booked. Try again."}']);
    assert.deepEqual(await send(busy, 'de'), [503, JSON_TYPE, '{"error":"Die Daten werden gerade verwendet. Es wurde nichts gebucht. Bitte erneut versuchen."}']);
    assert.deepEqual(await send(failing(new Error('disk')), 'en'), [500, null, '']);
    assert.equal(rows(s.file, 'SELECT count(*) AS n FROM CheckoutRecords')[0]!['n'], 0);
});

test('a request its caller has given up is not booked by any of them, also when it was waiting for the lock', async (t) => {
    t.after(releaseWrites);
    const f = fixture(t);
    const out = await taken(f), lost = await taken(f), inCheck = await taken(f), saw = f.reusable('Saw', 1), unitId = addUnit(f.file, saw, 'S1');
    await f.post('lost', { recordId: lost });
    rows(f.file, 'INSERT INTO CheckRecords (CheckoutRecordId, LocationId) VALUES (?, NULL) RETURNING LocationId', inCheck);
    const before = f.everything();
    const bodies = { checkout: { itemId: f.drill, checkedOutBy: 'Sam', quantity: 1 }, checkin: { recordId: out }, lost: { recordId: out }, found: { recordId: lost },
        writeoff: { recordId: lost }, 'writeoff/check': { recordId: inCheck, quantity: 1, placeId: null, inCheck: 1 }, 'writeoff/shelf': { unitId },
        consume: { itemId: f.screws, quantity: 1 }, restock: { itemId: f.screws, quantity: 1 } };
    for (const [action, body] of Object.entries(bodies)) {
        assert.equal((await f.post(action, body, { signal: AbortSignal.abort() }))[0], 503, action);
        // Sent on 12 s ago or more, with the connection still open: the app may answer before it closes. Without the time too.
        for (const headers of [sentAgo(12_000), sentAgo(60_000), { [SENT_HEADER]: '' }, { [SENT_HEADER]: '-1' }, { [SENT_HEADER]: '1, 2' }])
            assert.equal((await f.post(action, body, { headers }))[0], 503, `${action} ${headers[SENT_HEADER]}`);
        const request = new AbortController();
        holdWrites();
        const waiting = f.post(action, body, { signal: request.signal });
        await sleep(20);
        request.abort();
        releaseWrites();
        assert.equal((await waiting)[0], 503, `${action}, waiting`);
        assert.equal(f.everything(), before, action);
    }
    // What is left of the 12 s is the time a booking waits
    holdWrites();
    const took = await timed(5_000, async () => assert.equal((await f.post('consume', bodies.consume, { headers: sentAgo(11_900) }))[0], 503));
    assert.ok(took.at(-1)! < 5_000, `${took.join(', ')} ms`);
    releaseWrites();
    assert.equal(f.everything(), before);
    // The same bodies are booked for a request that is still there
    for (const action of ['checkout', 'found', 'writeoff/check', 'writeoff/shelf', 'consume', 'restock'] as const)
        assert.equal((await f.post(action, bodies[action], { signal: new AbortController().signal }))[0], 200, action);
});
