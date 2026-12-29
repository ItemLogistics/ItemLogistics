// The devices of the software and the licences (#459) over HTTP (src/modules/software/routes.ts, src/stock/software-devices.ts): what can be put on, which
// device a scan or typed words stand for, what is booked, who may; what the answers about a piece say of it, and the page with what is free and unused.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { onPrepare } from './any-db.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { ready, touch } from './search-helpers.ts';
import { licence, software, withSoftware } from './software-helpers.ts';
import { answer, justSent, rows, setting, sql, stepApp, type Call } from './step7-helpers.ts';

type Json = Record<string, unknown>;
interface Found { readonly devices: readonly Json[]; readonly more: number; readonly isSimilar: boolean; readonly isExact: boolean; readonly why: string | null }
const KIM = Buffer.from(JSON.stringify({ id: 7, username: 'kim', account: '7:2026' })).toString('base64url'), KEY = 'software-devices-'.padEnd(43, 'k');
const ROLES = ['Admin', 'Manager', 'Staff', 'Viewer'], GONE = 'This entry no longer exists.', AT = '2026-12-15T12:00:00Z';

function fixture(t: TestContext) {
    const s = withSoftware(t), { call } = stepApp(s.file, Date.parse(AT));
    const post = async (action: string, body: unknown, more: Call = {}) => answer(await call(`/api/software/${action}`, { method: 'POST', body, ...more, headers: { [USER_HEADER]: KIM } }));
    const json = async (path: string, more: Call = {}): Promise<Json> => {
        const res = await call(path, more);
        assert.equal(res.status, 200, path);
        return await res.json() as Json;
    };
    const find = async (softwareId: number, text: string, isTyped = false, culture = 'en'): Promise<Found> => {
        const [status, , body] = await post('find', { softwareId, text, isTyped }, { roles: 'Staff', culture });
        assert.equal(status, 200, body);
        assert.ok(text.length < 3 || !JSON.stringify((JSON.parse(body) as Found).why ?? '').includes(text), 'why says nothing of what was looked for');
        return JSON.parse(body) as Found;
    };
    const app = createApp(KEY, texts, () => undefined, { assets, db: s.access, now: () => Date.parse(AT) });
    const page = async (query = '', role = 'Manager'): Promise<string> => {
        const state = shell({ user: {}, path: '/Software', returnUrl: '%2FSoftware', zone: 'UTC' });
        const res = await app.request(`/Software${query}`, { headers: { [KEY_HEADER]: KEY, [CULTURE_HEADER]: 'en', [ROLES_HEADER]: role, ...justSent(), [SHELL_HEADER]: encodeShell(state) } });
        assert.equal(res.status, 200, query);
        return await res.text();
    };
    return { ...s, call, post, json, find, page };
}
const serials = ({ devices }: Found): unknown[] => devices.map((device) => device['serialNumber']);
const listed = (page: string): string[] => [...page.matchAll(/<tr class="il-line"[\s\S]*?<\/tr>/g)].map(([row]) => /<b>([^<]*)<\/b>/.exec(row)![1]!);
const cells = (page: string, name: string): string => [...page.matchAll(/<tr class="il-line"[\s\S]*?<\/tr>/g)].map(([row]) => row).find((row) => row.includes(`<b>${name}</b>`))!.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('a scan: a serial number, an additional number and the label of an item with one piece are one device, several are asked about', async (t) => {
    const s = fixture(t), laptop = s.computer('Laptop', 3), server = s.computer('Server', 1), id = await s.add('licence', licence());
    setting(s.file, 'module.asset-number.enabled', 'true');
    for (const [item, sku] of [[laptop, 'LAP'], [server, '012345678905']] as const) sql(s.file, 'UPDATE InventoryItems SET SKU = ? WHERE Id = ?', sku, item);
    const [a, b] = [s.unitOf(laptop, '5CG-1', { AssetNumber: '4711', AssetKey: '4711' }), s.unitOf(laptop, '5CG-2')], one = s.unitOf(server, 'SRV-1');
    s.unitOf(laptop, '5CG-9', { RetiredAt: '2026-12-01 08:00:00', AssetNumber: '4799', AssetKey: '4799' });
    const device = { unitId: a, itemId: laptop, item: 'Laptop', serialNumber: '5CG-1', place: 'Shelf A', holder: null };
    for (const [code, isTyped] of [['5CG-1', false], [' 5cg-1 ', false], ['4711', false], ['5cg-1', true]] as const)
        assert.deepEqual(await s.find(id, code, isTyped), { devices: [device], more: 0, isSimilar: false, isExact: true, why: null }, code);
    // The label of an item with one numbered piece, also as the scanner reads a UPC-A
    for (const code of ['012345678905', '0012345678905']) assert.deepEqual([serials(await s.find(id, code)), (await s.find(id, code)).isExact], [['SRV-1'], true], code);
    const both = await s.find(id, 'LAP');
    assert.deepEqual([serials(both), both.isExact], [['5CG-1', '5CG-2'], false]);
    // Of several, not those that have it; the last one without it is still a question, as the label does not say which one was scanned
    await s.putOn(a, id);
    const rest = await s.find(id, 'LAP');
    assert.deepEqual([serials(rest), rest.isExact], [['5CG-2'], false]);
    assert.deepEqual((await s.find(id, '5CG-1')).isExact, true, 'one that has it already is a success');
    await s.putOn(b, id);
    await s.putOn(one, id);
    assert.deepEqual(await s.find(id, 'LAP'), { devices: [], more: 0, isSimilar: false, isExact: false, why: 'It is on all of these devices already.' });
    for (const removed of ['5CG-9', '4799']) assert.equal((await s.find(id, removed)).why, 'No device found.', removed);
    setting(s.file, 'module.asset-number.enabled', 'false');
    assert.equal((await s.find(id, '4711')).why, 'No device found.');
});

test('why there is no device: nobody knows it, no numbered piece, no tick, no category, no seat; in the language of the visitor', async (t) => {
    const s = fixture(t), laptop = s.computer('Laptop', 2), unit = s.unitOf(laptop, 'L-1'), other = s.unitOf(laptop, 'L-2'), full = await s.add('licence', licence({ seats: 1 }));
    const drill = s.drill('Drill', 3), cable = s.drill('Cable', 1), end = s.unitOf(cable, 'K-1');
    sql(s.file, "INSERT INTO Categories (Id, Name, LocationRequired) VALUES (77, 'Cables', 0)");
    sql(s.file, "UPDATE InventoryItems SET SKU = 'DRL' WHERE Id = ?", drill);
    s.unitOf(laptop, 'GONE-1', { RetiredAt: '2026-12-01 08:00:00' });
    const why = async (text: string, isTyped = false, culture = 'en'): Promise<string | null> => (await s.find(full, text, isTyped, culture)).why;
    for (const text of ['M4RK3R', 'GONE-1', '', '  ']) assert.equal(await why(text), 'No device found.', text);
    assert.deepEqual([await why('Laptop'), await why('M4RK3R', true), await why('M4RK3R', false, 'de')], ['No device found.', 'No device found.', 'Kein Gerät gefunden.'], 'a scan is no word');
    assert.equal(await why('DRL'), 'Only a piece with a serial number can have software.');
    assert.equal(await why('Drill', true, 'de'), 'Nur ein Stück mit Seriennummer kann Software haben.');
    assert.equal(await why('K-1'), 'Cable has no category, so it cannot have software.');
    sql(s.file, 'UPDATE InventoryItems SET CategoryId = 77 WHERE Id = ?', cable);
    assert.equal(await why('K-1'), 'Software is not switched on for the category Cables (Settings > Categories).');
    await s.putOn(unit, full);
    assert.equal(await why('L-2'), 'No seat of Adobe CC is free.');
    assert.equal(await why('L-1'), null);
    // The booking says the same as the search
    assert.deepEqual(await s.post('put', { requestId: 'a', unitId: other, softwareId: full }, { culture: 'de' }), [400, 'text/plain', 'Von Adobe CC ist kein Platz frei.']);
    assert.deepEqual(await s.post('put', { requestId: 'b', unitId: end, softwareId: full }), [400, 'text/plain', 'Software is not switched on for the category Cables (Settings > Categories).']);
    assert.deepEqual(await s.post('find', { softwareId: 99, text: 'L-1', isTyped: false }), [400, 'text/plain', GONE]);
});

test('typed words: the pieces of the items they name, those with the words in their own number first, 50 at most, and similar ones as such', async (t) => {
    const s = fixture(t), many = s.computer('ThinkPad T14', 60), id = await s.add('software', software());
    for (let i = 1; i <= 60; i++) s.unitOf(many, `TP-${String(i).padStart(2, '0')}`);
    const lone = s.computer('Mainframe', 1), unit = s.unitOf(lone, 'MF-1');
    const found = await s.find(id, 'thinkpad', true);
    assert.deepEqual([found.devices.length, found.more, found.isExact, found.isSimilar, serials(found)[0]], [50, 10, false, false, 'TP-01']);
    const one = await s.find(id, 'mainframe', true);
    assert.deepEqual([one.devices[0]!['unitId'], one.isExact], [unit, true]);
    const part = await s.find(id, 'TP-57', true);
    assert.deepEqual([serials(part), part.isExact], [['TP-57'], true]);
    setting(s.file, 'module.search.enabled', 'true');
    await touch(s.access);
    await ready(s.file);
    const whole = await s.find(id, 'mainframe', true), similar = await s.find(id, 'manframe', true);
    assert.deepEqual([serials(whole), whole.isSimilar, whole.isExact], [['MF-1'], false, true]);
    assert.deepEqual([serials(similar), similar.isSimilar, similar.isExact, similar.why], [['MF-1'], true, false, null], 'only similar: it is asked about');
    assert.equal((await s.find(id, 'manframe')).why, 'No device found.', 'a scan is never a similar word');
});

test('put on, read, moved and taken off, each answer as it is; the same request again; where each device is', async (t) => {
    const s = fixture(t), item = s.computer('Laptop', 3), [a, b, c] = ['A', 'B', 'C'].map((serial) => s.unitOf(item, serial)) as [number, number, number];
    const old = await s.add('software', software({ version: '12', checkEvery: 30, checkUnit: 0, nextCheckOn: '2026-12-01' }));
    const booked = async (action: string, body: Json, more: Call = {}): Promise<unknown> => { const [status, , text] = await s.post(action, body, more); assert.equal(status, 200, text); return text === '' ? null : JSON.parse(text); };
    for (const unitId of [a, b, c]) assert.deepEqual(await booked('put', { requestId: `r${unitId}`, unitId, softwareId: old }, { roles: 'Staff' }), { id: old });
    assert.deepEqual(await booked('put', { requestId: 'n', unitId: a, name: 'Nginx', version: '1.27' }, { roles: 'Staff' }), { id: 2 });
    await s.out(item, a, { by: 'Sam' });
    await s.lose(await s.out(item, b));
    const devices = async (id: number, more: Call = {}): Promise<unknown> => ((await s.json(`/api/software/${id}`, more))['devices'] as Json[]).map((d) => [d['unitId'], d['itemId'], d['item'], d['serialNumber'], d['place'], d['holder']]);
    for (const roles of ROLES) assert.deepEqual(await devices(old, { roles }), [[a, item, 'Laptop', 'A', 'Shelf A', 'Sam'], [b, item, 'Laptop', 'B', 'Shelf A', 'Lost'], [c, item, 'Laptop', 'C', 'Shelf A', null]], roles);
    assert.deepEqual((await devices(old, { culture: 'de' }) as unknown[][])[1]![5], 'Verloren');

    const move = { requestId: 'm', softwareId: old, from: 'Debian 12', version: '13', units: [{ unitId: a }, { unitId: b }] };
    const moved = await booked('version', move, { roles: 'Staff' });
    assert.deepEqual([moved, await booked('version', move)], [{ id: 3, tookCheck: true }, { id: 3, tookCheck: true }]);
    assert.deepEqual(await s.post('version', { ...move, requestId: 'm2' }), [400, 'text/plain', 'This entry was changed in the meantime. Open it again.']);
    assert.deepEqual(await booked('version', { ...move, requestId: 'm3', units: [{ unitId: c }] }), { id: 3, tookCheck: false });
    assert.equal((await s.call(`/api/software/${old}`)).status, 404, 'nobody had entered more of the old one');
    for (const again of [1, 2]) assert.deepEqual(await s.post('take', { unitId: a, softwareId: 3 }, { roles: 'Staff' }), [200, null, ''], String(again));
    assert.deepEqual((await devices(3) as unknown[][]).map(([unit]) => unit), [b, c]);
});

test('a device in a machine, in check or set aside in a prepared order says so, in the window of an entry and in the search', async (t) => {
    const s = fixture(t), item = s.computer('Laptop', 5), rack = s.unitOf(s.computer('Rack', 1), 'R1'), id = await s.add('software', software());
    const [a, b, c, d, e] = ['A', 'B', 'C', 'D', 'E'].map((serial) => s.unitOf(item, serial)) as [number, number, number, number, number];
    /** An open record of a piece; the Id of it */
    const out = (unit: number, by: string, into: number | null = null, isLost = 0): number => {
        sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost, UnitId, InstalledInUnitId) VALUES (?, ?, 1, '2026-12-01 08:00:00', ?, ?, ?)`, item, by, isLost, unit, into);
        return Number(rows(s.file, 'SELECT max(Id) AS n FROM CheckoutRecords')[0]!['n']);
    };
    out(a, 'stored text', rack);
    out(b, 'stored text', rack, 1);
    sql(s.file, 'INSERT INTO CheckRecords (CheckoutRecordId, LocationId) VALUES (?, ?)', out(c, 'stored text'), s.returns);
    sql(s.file, "INSERT INTO PreparedOrders (Id, ForName, ReviewOn, CreatedAt, CreatedBy) VALUES (12, 'Sam', '2026-12-20', '2026-12-01 08:00:00', 'alex')");
    const aside = out(d, 'Prepared order 12');
    sql(s.file, 'INSERT INTO CheckRecords (CheckoutRecordId, LocationId) VALUES (?, NULL)', aside);
    sql(s.file, 'INSERT INTO PreparedRecords (OrderId, CheckoutRecordId) VALUES (12, ?)', aside);
    sql(s.file, "UPDATE InventoryItems SET SKU = 'LAP' WHERE Id = ?", item);
    const asked = await s.find(id, 'LAP'), german = await s.find(id, 'LAP', false, 'de');
    for (const unit of [a, b, c, d, e]) s.put(id, unit);
    const holders = (devices: readonly Json[]): unknown[] => devices.map(({ serialNumber, holder }) => [serialNumber, holder]);
    const now = [['A', 'Installed in Rack (S/N R1), Shelf A'], ['B', 'Last installed in Rack (S/N R1)'], ['C', 'In check: Returns'], ['D', 'Prepared order 12'], ['E', null]];
    assert.deepEqual([holders(asked.devices), holders((await s.json(`/api/software/${id}`))['devices'] as Json[])], [now, now]);
    assert.ok(german.devices.slice(0, 4).every(({ holder }, i) => typeof holder === 'string' && holder !== now[i]![1]), JSON.stringify(holders(german.devices)));
});

test('who may what, requests that are none, and nothing of it while the module is off', async (t) => {
    const s = fixture(t), item = s.computer('Laptop', 1), unitId = s.unitOf(item, 'A'), id = await s.add('software', software());
    const bodies: Record<string, Json> = { find: { softwareId: id, text: 'A', isTyped: false }, put: { requestId: 'x', unitId, softwareId: id }, take: { unitId, softwareId: id }, version: { requestId: 'y', softwareId: id, from: 'Debian 13', version: '14', units: [{ unitId }] } };
    for (const roles of ['Viewer', null]) {
        assert.equal((await s.call('/api/software/choices', { roles })).status, 403, String(roles));
        for (const [action, body] of Object.entries(bodies)) assert.equal((await s.post(action, body, { roles }))[0], 403, `${roles} ${action}`);
    }
    assert.deepEqual(s.links(), []);
    for (const [action, body] of Object.entries(bodies)) {
        for (const wrong of ['{', '[]', { ...body, softwareId: 'x' }]) assert.equal((await s.post(action, wrong))[0], 400, action);
        assert.equal((await s.call(`/api/software/${action}`)).status === 200, false, `GET ${action}`);
    }
    for (const units of [[], [null], null]) assert.equal((await s.post('version', { ...bodies['version'], units }))[0], 400);
    // Both an entry and a name: which one was meant?
    assert.deepEqual((await s.post('put', { ...bodies['put'], name: 'Nginx' }))[2], 'The request is not valid.');
    // What Staff may not set is not read
    assert.equal((await s.post('put', { requestId: 'z', unitId, name: 'Nginx', version: null, notes: 'mine', endsOn: '2030-01-01', seats: 5 }, { roles: 'Staff' }))[0], 200);
    assert.deepEqual(s.stored().at(-1), [2, 'Nginx', null, null, null, null, null, null, null, null]);
    for (const path of ['choices', String(id)]) assert.match((await s.call(`/api/software/${path}`)).headers.get('cache-control') ?? '', /no-store/);
    setting(s.file, 'module.software.enabled', 'false');
    const links = JSON.stringify(s.links());
    assert.equal((await s.call('/api/software/choices')).status, 404);
    for (const [action, body] of Object.entries(bodies)) assert.equal((await s.post(action, body))[0], 404, action);
    assert.equal(JSON.stringify(s.links()), links);
});

test('what can be put on: software by name and version, licences with a free seat that have not expired, two of a name told apart', async (t) => {
    const s = fixture(t), item = s.computer('Laptop', 1), unit = s.unitOf(item, 'A');
    for (const [name, version] of [['Nginx', null], ['Debian', '9'], ['Debian', '13']] as const) await s.add('software', software({ name, version, endsOn: version === '9' ? '2022-06-30' : null }));
    await s.add('licence', licence({ seats: 3, endsOn: '2027-03-31' }));
    await s.add('licence', licence({ seats: 5, key: 'S3CR3T', notes: 'S3CR3T' }));
    for (const seats of [2, 2]) await s.add('licence', licence({ name: 'Backup', seats, endsOn: '2026-12-15' }));
    await s.add('licence', licence({ name: 'Old', endsOn: '2026-12-14' }));
    await s.putOn(unit, await s.add('licence', licence({ name: 'Full', seats: 1 })));
    const text = await (await s.call('/api/software/choices', { roles: 'Staff' })).text(), choices = JSON.parse(text) as { readonly software: Json[]; readonly licences: Json[] };
    assert.deepEqual(choices.software.map(({ name, version }) => [name, version]), [['Debian', '13'], ['Debian', '9'], ['Nginx', null]]);
    assert.deepEqual(choices.licences, [
        { id: 4, label: 'Adobe CC (End Mar 31, 2027)', free: 3, seats: 3 }, { id: 5, label: 'Adobe CC (No end)', free: 5, seats: 5 },
        { id: 6, label: 'Backup (End Dec 15, 2026 · no. 6)', free: 2, seats: 2 }, { id: 7, label: 'Backup (End Dec 15, 2026 · no. 7)', free: 2, seats: 2 }]);
    assert.ok(!text.includes('S3CR3T'));
    await s.putOn(unit, 5);
    await s.putOn(unit, 7);
    const { unit: card } = await s.json(`/api/inventory/status/${item}?unit=${unit}`) as { unit: { software: Json[] } };
    assert.deepEqual(card.software.map(({ label }) => label), ['Adobe CC (No end)', 'Backup (End Dec 15, 2026 · no. 7)', 'Full']);
    assert.equal((await s.json('/api/software/7'))['title'], 'Backup (End Dec 15, 2026 · no. 7)');
});

test('the answers about a piece say what is on it, and where more can be put; without the module or a tick they are as before', async (t) => {
    const s = fixture(t), item = s.computer('Laptop', 3), [a, b] = [s.unitOf(item, 'A'), s.unitOf(item, 'B')], paths = [`/api/inventory/status/${item}?unit=${a}`, `/api/inventory/units/${item}`, '/api/scan?code=A', `/api/inventory/status/${item}`];
    const answers = async (more: Call = {}): Promise<string[]> => Promise.all(paths.map(async (path) => { const res = await s.call(path, more); return `${res.status} ${await res.text()}`; }));
    setting(s.file, 'module.software.enabled', 'false');
    const off = await answers();
    setting(s.file, 'module.software.enabled', 'true');
    assert.ok((await answers()).slice(0, 2).every((text) => text.includes('"maySoftware":true') && !text.includes('"software"')));
    // A scan names the piece, and its card is read then
    assert.deepEqual((await answers()).slice(2), off.slice(2));
    sql(s.file, 'UPDATE Categories SET HasSoftware = NULL');
    assert.deepEqual(await answers(), off, 'on, without a tick and without an entry');
    const debian = await s.add('software', software({ endsOn: '2027-01-10' })), adobe = await s.add('licence', licence({ endsOn: '2026-12-01', key: 'S3CR3T', notes: 'S3CR3T' }));
    s.put(adobe, a);
    s.put(debian, a);
    const on = [{ id: debian, label: 'Debian 13', licence: false, endsOn: '2027-01-10', state: 'soon' }, { id: adobe, label: 'Adobe CC', licence: true, endsOn: '2026-12-01', state: 'expired' }];
    for (const roles of ROLES) {
        const card = (await s.json(paths[0]!, { roles }))['unit'] as Json, list = (await s.json(paths[1]!, { roles }))['pieces'] as Json[];
        assert.deepEqual([card['software'], card['maySoftware'], list.map((piece) => [piece['id'], piece['software'], piece['maySoftware']])], [on, undefined, [[a, on, undefined], [b, undefined, undefined]]], roles);
        assert.ok(!(await answers({ roles })).join().includes('S3CR3T'));
    }
    assert.deepEqual((await answers()).slice(2), off.slice(2));
    sql(s.file, 'UPDATE Categories SET HasSoftware = 1');
    assert.equal(((await s.json(paths[0]!))['unit'] as Json)['maySoftware'], true);
    setting(s.file, 'module.software.enabled', 'false');
    assert.deepEqual(await answers(), off, 'off with entries');
    setting(s.file, 'module.software.enabled', 'true');
    // A removed piece shows none
    sql(s.file, "UPDATE ItemUnits SET RetiredAt = '2026-12-01 08:00:00' WHERE Id = ?", a);
    const gone = (await s.json(paths[0]!))['unit'] as Json;
    assert.deepEqual([gone['state'], gone['software'], gone['maySoftware']], ['removed', undefined, undefined]);
});

test('an item with 1,000 pieces and what is on them is read with as many statements as one with a single piece', async (t) => {
    const s = fixture(t), debian = await s.add('software', software()), adobe = await s.add('licence', licence({ seats: 100_000 }));
    const statements = async (path: string): Promise<number> => {
        let count = 0;
        const end = onPrepare(() => { count++; });
        try { await s.json(path); } finally { end(); }
        return count;
    };
    const counts: number[][] = [];
    for (const size of [1, 1_000]) {
        const item = s.computer(`Server ${size}`, size);
        for (let i = 0; i < size; i++) { const unit = s.unitOf(item, `${size}-${i}`); s.put(debian, unit); s.put(adobe, unit); }
        const { pieces } = await s.json(`/api/inventory/units/${item}`) as { pieces: Json[] };
        assert.ok(pieces.length === size && pieces.every((piece) => (piece['software'] as unknown[]).length === 2));
        counts.push([await statements(`/api/inventory/units/${item}`), await statements('/api/software/1'), await statements('/api/software/choices')]);
    }
    assert.deepEqual(counts[1], counts[0]);
});

test('the page: what is in store, what has no end and what is on nothing; the seats, one over the number too, and where the tick is', async (t) => {
    const s = fixture(t), hint = 'No category can have software yet.';
    for (const [role, isTold] of [['Admin', true], ['Manager', true], ['Staff', false], ['Viewer', false]] as const) {
        const page = await s.page('', role);
        assert.deepEqual([page.includes(hint), page.includes('href="/Settings?tab=categories"')], [isTold, isTold], role);
    }
    const item = s.computer('Laptop', 9), units = Array.from({ length: 4 }, (_, i) => s.unitOf(item, `U${i}`));
    assert.ok(!(await s.page()).includes(hint));
    const add = async (name: string, more: Json, on: number, kind: 'software' | 'licence' = 'software'): Promise<void> => { const id = await s.add(kind, (kind === 'software' ? software : licence)({ name, version: null, ...more })); s.put(id, ...units.slice(0, on)); };
    await add('Debian', {}, 2);
    await add('Fedora', { endsOn: '2027-06-01' }, 1);
    await add('Nginx', {}, 0);
    await add('Old', { endsOn: '2020-01-01' }, 0);
    await add('Late', { endsOn: '2020-01-01' }, 1);
    await add('Adobe', { seats: 3 }, 2, 'licence');
    await add('Full', { seats: 2, endsOn: '2027-06-01' }, 2, 'licence');
    await add('Over', { seats: 2 }, 4, 'licence');
    await add('Gone', { seats: 9, endsOn: '2020-01-01' }, 0, 'licence');
    await add('Late seats', { seats: 9, endsOn: '2020-01-02' }, 1, 'licence');
    const shown = async (query: string): Promise<string[]> => listed(await s.page(query));
    assert.deepEqual(await shown(''), ['Late', 'Late seats', 'Fedora', 'Full', 'Adobe', 'Debian', 'Nginx', 'Over']);
    assert.deepEqual([await shown('?show=free'), await shown('?show=noend'), await shown('?show=unused')], [['Adobe'], ['Debian'], ['Old', 'Nginx']]);
    assert.deepEqual([await shown('?show=free&kind=software'), await shown('?show=unused&q=ngi')], [[], ['Nginx']]);
    const page = await s.page('?show=all');
    assert.deepEqual(['Adobe', 'Full', 'Over', 'Debian', 'Nginx', 'Late'].map((name) => cells(page, name)), [
        'Adobe Licence Seats: 1 of 3 free No end', 'Full Licence Seats: 0 of 2 free End Jun 1, 2027', 'Over Licence Seats: 0 of 2 free 4 of 2 seats used No end', 'Debian Software on 2 devices End: Not entered',
        'Nginx Software On no device End: Not entered', 'Late Software on 1 device End Jan 1, 2020 Expired']);
    // The last device goes, and what has expired leaves the list
    sql(s.file, 'DELETE FROM DeviceSoftware');
    assert.ok(!(await shown('')).some((name) => name.startsWith('Late')));
    assert.equal(rows(s.file, 'SELECT Id FROM SoftwareEntries').length, 10);
});
