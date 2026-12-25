// The routes of the kits and of the maintenance (src/modules/kits/kit-routes.ts and maintenance/maintenance-routes.ts, #65 step 10e):
// the roles, the modules, who books, the bodies, the answers, the refusals, and a request sent on too long ago or left by its client. The
// rules behind them: stock-kit-book, stock-kit-count and stock-maintenance; what every booking has: stock-book-routes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { MAX_BYTES } from '../src/modules/stock/booking.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { answer, JSON_TYPE, rows, sentAgo, setting, stepApp, type Call } from './step7-helpers.ts';
import { stock } from './stock-helpers.ts';

const KIM = Buffer.from(JSON.stringify({ id: 7, username: 'kim', account: '7:2026' })).toString('base64url');
const NOTHING = [200, null, ''], OFF = [404, null, ''], DENIED = [403, null, ''], AT = '2026-12-15T12:00:00.000Z';
const text = (message: string) => [400, 'text/plain', message];

function fixture(t: { after(fn: () => void): void }) {
    const s = stock(t);
    const drill = s.reusable('Drill', 5, 'DR-1'), screws = s.consumable('Screws', 20), kit = s.kit('Install kit', [[screws, 2], [drill, 1]]);
    for (const key of ['kits', 'maintenance']) setting(s.file, `module.${key}.enabled`, 'true');
    setting(s.file, 'module.kits.reconcile', 'true');
    const { call } = stepApp(s.file);
    const get = (path: string, more: Call = {}) => call(`/api/inventory/${path}`, more).then(answer);
    const post = (path: string, body: unknown, more: Call & { user?: string } = {}) =>
        call(`/api/inventory/${path}`, { method: 'POST', body, ...more, headers: { [USER_HEADER]: more.user ?? KIM, ...more.headers } }).then(answer);
    return { ...s, drill, screws, kit, get, post, take: () => post('kit/checkout', { kitId: kit, checkedOutBy: 'Sam' }) };
}

const WRITES: readonly (readonly [path: string, staff: boolean])[] = [['kit/link', false], ['kit/unlink', false], ['kit/quantity', false], ['kit/checkout', true],
    ['kit/checkin', true], ['kit/lost', false], ['kit/reconcile', false], ['maintenance/schedule', false], ['maintenance/out', false], ['maintenance/return', false]];
const READS = [['kit/1/components', 'any'], ['kit/reconcile/meta/1', 'staff'], ['kit/reconcile/pending', 'manager'], ['maintenance/status/1', 'any']] as const;

test('the roles, no database, and no readable user', async (t) => {
    const f = fixture(t);
    const before = f.everything();
    for (const [path, staff] of WRITES) {
        for (const [roles, allowed] of [[null, false], ['Viewer', false], ['Staff', staff], ['Manager', true], ['Admin', true]] as const)
            assert.equal((await f.post(path, {}, { roles }))[0], allowed ? 400 : 403, `${path} ${roles}`);
        assert.equal((await stepApp(null).call(`/api/inventory/${path}`, { method: 'POST', body: {} })).status, 503, path);
        assert.deepEqual(await f.post(path, {}, { user: '%%%' }), [503, null, ''], path);
    }
    for (const [path, who] of READS) {
        for (const [roles, allowed] of [[null, false], ['Viewer', who === 'any'], ['Staff', who !== 'manager'], ['Manager', true]] as const) {
            const [status] = await f.get(path, { roles });
            assert.equal(status !== 403, allowed, `${path} ${roles}`);
        }
        assert.equal((await stepApp(null).call(`/api/inventory/${path}`)).status, 503, path);
    }
    assert.equal(f.everything(), before);
});

test('while a module is off its routes are not there, before the body is read; a kit still comes back', async (t) => {
    const f = fixture(t);
    await f.take();
    for (const key of ['kits', 'maintenance']) setting(f.file, `module.${key}.enabled`, 'false');
    const before = f.everything();
    for (const [path] of WRITES.filter(([p]) => p !== 'kit/checkin')) assert.deepEqual(await f.post(path, '{'), OFF, path);
    assert.deepEqual(await f.post('kit/lost', '{', { roles: 'Staff' }), DENIED, 'the role comes first');
    for (const path of ['kit/1/components', 'maintenance/status/1']) assert.deepEqual(await f.get(path), OFF, path);
    assert.deepEqual(await f.get('kit/reconcile/meta/1'), [200, JSON_TYPE, '{"enabled":false,"mode":"used","lines":[]}']);
    assert.deepEqual(await f.get('kit/reconcile/pending'), [200, JSON_TYPE, '[]']);
    assert.equal(f.everything(), before);
    assert.deepEqual(await f.post('kit/checkin', { kitCheckoutId: 1 }), NOTHING);
    assert.deepEqual([f.counters(f.drill).checkedOut, rows(f.file, 'SELECT NeedsReconciliation AS n FROM KitCheckouts')[0]!['n']], [0, 0]);

    setting(f.file, 'module.kits.enabled', 'true');
    setting(f.file, 'module.kits.reconcile', 'false');
    assert.deepEqual(await f.post('kit/reconcile', '{'), OFF, 'kits are not counted');
});

test('bodies: null is 400 empty, one that cannot be read 400 with the text', async (t) => {
    const f = fixture(t);
    const invalid = [400, JSON_TYPE, '{"error":"The request is not valid."}'];
    for (const [path] of WRITES) {
        assert.deepEqual(await f.post(path, 'null'), [400, null, ''], path);
        for (const bad of ['', '{', '[]', '{"kitId":"x","kitCheckoutId":"x","itemId":"x"}']) assert.deepEqual(await f.post(path, bad), invalid, `${path} ${bad}`);
    }
    for (const usage of ['5', '[5]', '[{"consumableItemId":"x"}]']) assert.deepEqual(await f.post('kit/checkin', `{"kitCheckoutId":1,"usage":${usage}}`), invalid, usage);
});

test('a body over the limit is refused before it is parsed, on every route', async (t) => {
    const f = fixture(t);
    await f.take();
    const before = f.everything(), tooLarge = [413, JSON_TYPE, '{"error":"The request is not valid."}'];
    for (const [path] of WRITES) assert.deepEqual(await f.post(path, '{}'.padEnd(MAX_BYTES + 1)), tooLarge, path);
    // Parsed, a list like this would hold up every other request for many seconds
    for (const path of ['kit/checkin', 'kit/reconcile']) assert.deepEqual(await f.post(path, `{"kitCheckoutId":1,"usage":[${'{},'.repeat(9_000_000)}{}]}`), tooLarge, path);
    assert.equal(f.everything(), before);
    const usage = JSON.stringify(Array.from({ length: 1000 }, () => ({ consumableItemId: f.screws, usedQuantity: 1 })));
    assert.deepEqual(await f.post('kit/checkin', `{"kitCheckoutId":1,"usage":${usage}}`.padEnd(MAX_BYTES)), NOTHING, 'at the limit');
    assert.equal(f.counters(f.screws).quantity, 19);
});

test('a kit: its members, out, asked about, back, counted', async (t) => {
    const f = fixture(t);
    const drill = `{"componentItemId":${f.drill},"name":"Drill","sku":"DR-1","itemType":"Reusable","perKitQuantity":1,"availableQuantity":5}`;
    const screws = `{"componentItemId":${f.screws},"name":"Screws","sku":null,"itemType":"Consumable","perKitQuantity":2,"availableQuantity":20}`;
    assert.deepEqual(await f.get(`kit/${f.kit}/components`), [200, JSON_TYPE, `{"components":[${drill},${screws}],"buildable":5}`]);
    assert.deepEqual(await f.get(`kit/${f.drill}/components`), [200, JSON_TYPE, '{"components":[],"buildable":0}']);
    assert.deepEqual(await f.get('kit/999/components', { culture: 'de' }), [404, JSON_TYPE, '{"error":"Kit nicht gefunden."}']);
    const member = { kitId: f.kit, componentItemId: f.drill };
    assert.deepEqual(await f.post('kit/quantity', { ...member, quantity: 3 }), NOTHING);
    assert.deepEqual(await f.post('kit/unlink', member), NOTHING);
    assert.deepEqual(await f.post('kit/unlink', member), text('That item is not part of this kit.'));
    assert.deepEqual(await f.post('kit/link', { ...member, quantity: 1 }), NOTHING);

    for (const checkedOutBy of [null, '  ']) assert.deepEqual(await f.post('kit/checkout', { kitId: 999, quantity: 0, checkedOutBy }), text('Enter a borrower name first.'));
    assert.deepEqual(await f.post('kit/checkout', { kitId: 999, quantity: 0, checkedOutBy: 'Sam' }, { culture: 'de' }), text('Die Menge muss mindestens 1 sein.'));
    assert.deepEqual(await f.post('kit/checkout', { kitId: f.kit, quantity: 6, checkedOutBy: 'Sam' }), [200, JSON_TYPE, '{"completed":false,"needsConfirmation":true,'
        + `"allowPartial":false,"shortages":[{"componentItemId":${f.drill},"name":"Drill","itemType":1,"required":6,"available":5}]}`]);
    assert.deepEqual(await f.take(), [200, JSON_TYPE, '{"completed":true,"needsConfirmation":false,"allowPartial":false,"shortages":[]}'], 'one kit, when no number is given');
    const line = `{"consumableItemId":${f.screws},"name":"Screws","allocatedQuantity":2}`;
    assert.deepEqual(await f.get('kit/reconcile/meta/1'), [200, JSON_TYPE, `{"enabled":true,"mode":"used","lines":[${line}]}`]);
    assert.deepEqual(await f.get('kit/reconcile/pending'), [200, JSON_TYPE, '[]']);
    assert.deepEqual(await f.post('kit/reconcile', { kitCheckoutId: 1 }), text('This kit is not checked in yet. Check it in before reconciling.'));
    assert.deepEqual(await f.post('kit/checkin', { kitCheckoutId: 1, usage: null }), NOTHING);
    assert.deepEqual(await f.get('kit/reconcile/pending'), [200, JSON_TYPE, `[{"kitCheckoutId":1,"kitItemId":${f.kit},"kitName":"Install kit","checkedOutBy":"Sam",`
        + `"checkedOutAt":"${AT}","checkedInAt":"${AT}","lines":[${line}]}]`]);
    assert.deepEqual(await f.post('kit/reconcile', { kitCheckoutId: 1, usage: [null, { consumableItemId: f.screws, usedQuantity: 0 }] }), NOTHING);
    assert.equal(f.counters(f.screws).quantity, 20);
    await f.take();
    assert.deepEqual(await f.post('kit/lost', { kitCheckoutId: 2 }), NOTHING);
    assert.deepEqual([f.counters(f.drill).lost, f.differences()], [1, []]);
    assert.ok(f.logs().every((l) => l['UserId'] === 7 && l['Username'] === 'kim'));
});

test('while the reports are off a check-in without a count sets no kit aside', async (t) => {
    const f = fixture(t);
    await f.take();
    setting(f.file, 'module.reports.enabled', 'false');
    assert.deepEqual(await f.post('kit/checkin', { kitCheckoutId: 1 }), NOTHING);
    const waiting = JSON.parse((await f.get('kit/reconcile/pending'))[2]) as unknown[];
    assert.equal(waiting.length, 0);
    await f.take();
    assert.deepEqual(await f.post('kit/checkin', { kitCheckoutId: 2, usage: [{ consumableItemId: f.screws, usedQuantity: 1 }] }), NOTHING);
    assert.equal(f.counters(f.screws).quantity, 17, 'a count is taken either way');
});

test('the maintenance: planned, out, back', async (t) => {
    const f = fixture(t);
    const itemId = f.drill;
    assert.deepEqual(await f.get(`maintenance/status/${itemId}`), [200, JSON_TYPE, `{"inventoryItemId":${itemId},"schedule":null,"openVisit":null}`]);
    const plan = { itemId, lastMaintainedDate: '31.1.2026', intervalValue: 1, intervalUnit: 1, notes: 'Oil' };
    assert.deepEqual(await f.post('maintenance/schedule', plan), [200, JSON_TYPE, '{"success":true}']);
    assert.deepEqual(await f.post('maintenance/out', { itemId }), NOTHING, 'one piece, when no number is given');
    assert.deepEqual(await f.get(`maintenance/status/${itemId}`), [200, JSON_TYPE, `{"inventoryItemId":${itemId},"schedule":{"inventoryItemId":${itemId},`
        + '"lastMaintainedDate":"2026-01-31","intervalValue":1,"intervalUnit":1,"notes":"Oil","nextDueDate":"2026-02-28","isOverdue":true},"openVisit":{"id":1,'
        + `"inventoryItemId":${itemId},"quantity":1,"vendorId":null,"vendorName":null,"outForMaintenanceAt":"${AT}","returnedAt":null,"notes":null,"isOut":true}}`]);
    assert.deepEqual(await f.post('maintenance/out', { itemId }), text('This item is already out for maintenance.'));
    assert.deepEqual(await f.post('maintenance/return', { itemId }), NOTHING);
    assert.deepEqual(await f.post('maintenance/return', { itemId }, { culture: 'de' }), text('Dieser Artikel ist derzeit nicht in Wartung.'));
    assert.deepEqual(await f.post('maintenance/schedule', { ...plan, lastMaintainedDate: 'soon' }), [200, JSON_TYPE, '{"success":true}']);
    assert.equal(rows(f.file, 'SELECT LastMaintainedDate AS d FROM MaintenanceSchedules')[0]!['d'], null, 'no date is guessed');
});

test('a request sent on too long ago or left by its client books nothing', async (t) => {
    const f = fixture(t);
    await f.take();
    const before = f.everything(), itemId = f.drill, kitCheckoutId = 1, member = { kitId: f.kit, componentItemId: f.drill, quantity: 1 };
    const bodies: Record<string, unknown> = { 'kit/link': member, 'kit/unlink': member, 'kit/quantity': member, 'kit/checkout': { kitId: f.kit, checkedOutBy: 'Sam' },
        'kit/checkin': { kitCheckoutId }, 'kit/lost': { kitCheckoutId }, 'kit/reconcile': { kitCheckoutId },
        'maintenance/schedule': { itemId, intervalValue: 1, intervalUnit: 1 }, 'maintenance/out': { itemId }, 'maintenance/return': { itemId } };
    for (const [path] of WRITES) {
        assert.equal((await f.post(path, bodies[path], { headers: sentAgo(12_000) }))[0], 503, path);
        assert.equal((await f.post(path, bodies[path], { signal: AbortSignal.abort() }))[0], 503, path);
    }
    assert.equal(f.everything(), before);
});
