// What is out gets another entry of what is agreed with its client (#461, linkServices in src/stock/services.ts), or none any more, without coming back
// for it; and what is out under an entry (outUnder in service-read.ts), as the page, its window, the item, the history of the client and the overview say it.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { checkInKit, checkOutKit, markKitLost } from '../src/modules/kits/kit-book.ts';
import { dashboardSummary } from '../src/modules/dashboard/summary.ts';
import { itemStatus } from '../src/stock/status.ts';
import { unitJson } from '../src/stock/unit-status.ts';
import { toJson, type Json } from '../src/lib/dotnet-json.ts';
import { countsUnder, outUnder } from '../src/stock/service-read.ts';
import { linkServices, MOST_LINKED, type Linked } from '../src/stock/services.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { itemById } from '../src/stock/item-row.ts';
import { withOrdersOf } from './order-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { withServices } from './service-helpers.ts';
import { rows, sql, watched } from './stock-helpers.ts';
import { answer, NOW, setting, stepApp, type Call } from './step7-helpers.ts';

const plain = (value: Json): any => JSON.parse(toJson(value, 'relaxed'));
const record = (id: number): Linked => ({ recordId: id, kitCheckoutId: null }), kitOut = (id: number): Linked => ({ recordId: null, kitCheckoutId: id });
const KIM = Buffer.from(JSON.stringify({ id: 7, username: 'kim', account: '7:2026' })).toString('base64url');
const GONE = 'This entry no longer exists.', BACK = 'This item is already checked in.', OTHER = 'This entry belongs to another client.', NOBODY = 'This checkout has no client.', INVALID = 'The request is not valid.';

/** Ada (4) has the entries 1 "Maintenance" and 2 "SLA", Bea (5) has 3 "Updates". */
async function fixture(t: TestContext) {
    const s = withServices(t), { call } = stepApp(s.file, NOW);
    await s.entry();
    await s.entry({ name: 'SLA' });
    await s.entry({ name: 'Updates' }, 5);
    const all = (table: string): Record<string, unknown>[] => rows(s.file, `SELECT * FROM ${table} ORDER BY Id`);
    const last = (table = 'CheckoutRecords'): number => Number(all(table).at(-1)!['Id']);
    /** Everything but the links: a change of a link changes nothing of it. */
    const rest = (): string => JSON.stringify([...['CheckoutRecords', 'KitCheckouts'].map((table) => all(table).map((r) => ({ ...r, ServiceId: null }))),
        ...['InventoryItems', 'StockMovements', 'ActivityLogs', 'Notifications', 'KitConsumableAllocations', 'ClientServices'].map(all)], (_, v: unknown) => (typeof v === 'bigint' ? Number(v) : v));
    const said = ({ recordId, kitCheckoutId, name, quantity }: { recordId: number | null; kitCheckoutId: number | null; name: string | null; quantity: number }): string => `${recordId === null ? `kit ${kitCheckoutId}` : recordId}: ${quantity} ${name}`;
    return {
        ...s, rest, call, last,
        lend: async (item: number, clientId: number | null, serviceId: number | null = null, quantity = 1): Promise<number> => {
            await s.move(list([row(item, quantity)], { clientId, to: clientId === null ? 'Sam' : null, serviceId }));
            return last('CheckoutRecords');
        },
        kitTo: async (kitId: number, clientId: number | null, serviceId: number | null = null): Promise<number> => {
            await s.book((c) => checkOutKit(c, { kitId, quantity: 1, checkedOutBy: clientId === null ? 'Sam' : 'Ada Miller', clientId, notes: null, allowPartialFallback: false, jobNumber: null, serviceId }));
            return last('KitCheckouts');
        },
        assign: (service: number | null, ...named: Linked[]): Promise<void> => s.book((c) => linkServices(c, service, named)),
        links: (table = 'CheckoutRecords'): (number | null)[] => all(table).map(({ ServiceId: id }) => (id === null ? null : Number(id))),
        under: (id: number): [string[], string[]] => { const { open, lost } = s.read((db) => outUnder(db, id)); return [open.map(said), lost.map(said)]; },
        get: async (path: string, more: Call = {}): Promise<any> => (await call(path, { roles: 'Viewer', ...more })).json(),
        post: async (body: unknown, more: Call = {}) => answer(await call('/api/services/assign', { method: 'POST', body, ...more, headers: { [USER_HEADER]: KIM } })),
    };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
const links = (name: string, body: (s: Fixture) => Promise<void>): Promise<void> => test(name, async (t) => {
    const s = await fixture(t);
    await body(s);
    s.sound();
});

links('set, changed and removed, several at once; nothing else changes, and what has it already is not written', async (s) => {
    const drill = s.drill('Drill', 9), saw = s.drill('Saw', 9), one = await s.lend(drill, 4), two = await s.lend(saw, 4, 2), other = await s.lend(saw, 5);
    const before = s.rest();
    await s.assign(1, record(one), record(two));
    assert.deepEqual(s.links(), [1, 1, null]);
    await s.assign(2, record(one));
    await s.assign(null, record(two));
    await s.assign(3, record(other));
    assert.deepEqual(s.links(), [2, null, 3]);
    assert.equal(s.rest(), before);
    const written = await s.book((c) => {
        const { db, statements } = watched(c.db);
        linkServices({ ...c, db } as typeof c, 2, [record(one), record(one)]);
        return statements.filter((text) => /^\s*UPDATE/.test(text));
    });
    assert.deepEqual(written, [], 'it has it already');
    sql(s.file, "UPDATE ClientServices SET EndsOn = '2025-12-31' WHERE Id = 1");
    await s.assign(1, record(two));
    assert.deepEqual(s.links(), [2, 1, 3], 'one that has ended can be chosen');
});

links('refused, and nothing of the list is written', async (s) => {
    const drill = s.drill('Drill', 30), open = await s.lend(drill, 4), back = await s.lend(drill, 4), lost = await s.lend(drill, 4), free = await s.lend(drill, null), bea = await s.lend(drill, 5);
    await s.back(back);
    await s.lose(lost);
    const pump = s.drill('Pump'), fan = s.drill('Fan'), lamp = s.drill('Lamp'), tower = s.add(s.drill('Tower', 1), 'T1');
    await s.check(pump);
    const inCheck = s.last();
    await s.move(list([row(fan)], { intoUnitId: tower }));
    const installed = s.last(), orders = withOrdersOf(s), order = await orders.make({ clientId: 4, forName: null });
    await orders.aside(order, lamp);
    const aside = s.last();
    for (const [what, service, named, text] of [
        ['back', 1, [record(back)], BACK], ['lost', 1, [record(lost)], 'This item is already marked lost.'], ['nobody has it', 1, [record(999)], 'Checkout record not found.'], ['no such kit', 1, [kitOut(999)], 'Checkout record not found.'],
        ['no client', 1, [record(free)], NOBODY], ['in check', 1, [record(inCheck)], NOBODY], ['installed', 1, [record(installed)], NOBODY], ['set aside', 1, [record(aside)], NOBODY], ['no client, removed', null, [record(free)], NOBODY],
        ['another client', 1, [record(bea)], OTHER], ['an entry of another client', 3, [record(open)], OTHER], ['the entry is gone', 99, [record(open)], GONE], ['two clients, removed', null, [record(open), record(bea)], INVALID],
        ['nothing named', 1, [], INVALID], ['both named', 1, [{ recordId: open, kitCheckoutId: 1 }], INVALID], ['neither', 1, [{ recordId: null, kitCheckoutId: null }], INVALID],
        ['too many', 1, Array.from({ length: MOST_LINKED + 1 }, () => record(open)), 'At most 500 lines can be booked at once.'],
    ] as const) {
        await s.refused(() => s.assign(service, ...named), text);
        if (named.length > 0 && named.length < MOST_LINKED) await s.refused(() => s.assign(service, record(open), ...named), text);
        assert.ok(s.links().every((id) => id === null), what);
    }
    await s.assign(1, ...Array.from({ length: MOST_LINKED }, () => record(open)));
    assert.equal(s.links()[0], 1);
});

links('a kit and its open members change together, named by itself or by one of them; a member that is back keeps what it had', async (s) => {
    const drill = s.drill('Drill', 9), saw = s.drill('Saw', 9), glue = s.consumable('Glue', 9), kit = s.kit('Kit', [[drill, 1], [saw, 1], [glue, 1]]), only = s.kit('Bag', [[glue, 1]]);
    const out = await s.kitTo(kit, 4), before = s.rest();
    await s.assign(1, kitOut(out));
    assert.deepEqual([s.links('KitCheckouts'), s.links()], [[1], [1, 1]]);
    await s.assign(2, record(2));
    assert.deepEqual([s.links('KitCheckouts'), s.links()], [[2], [2, 2]], 'through a member');
    await s.assign(null, record(1), kitOut(out));
    assert.deepEqual([s.links('KitCheckouts'), s.links(), s.rest()], [[null], [null, null], before]);
    await s.assign(1, kitOut(out));
    await s.back(1);
    await s.refused(() => s.assign(2, record(1)), BACK);
    await s.assign(2, kitOut(out));
    assert.deepEqual([s.links('KitCheckouts'), s.links()], [[2], [1, 2]]);
    await s.assign(1, kitOut(await s.kitTo(only, 4)));
    assert.deepEqual(s.links('KitCheckouts'), [2, 1], 'nothing but consumables in it');
    const free = await s.kitTo(only, null);
    await s.refused(() => s.assign(1, kitOut(free)), NOBODY);
    await s.book((c) => checkInKit(c, out, null));
    await s.refused(() => s.assign(1, kitOut(out)), BACK);
});

links('a lost member that is found is under what its kit has now; once the kit is over it is a checkout of its own, on the overview too', async (s) => {
    const drill = s.drill('Drill', 9), saw = s.drill('Saw', 9), kit = s.kit('Kit', [[drill, 1], [saw, 1]]), out = await s.kitTo(kit, 4, 1), [first, second] = [1, 2];
    const shown = async (): Promise<unknown[]> => (await dashboardSummary(s.access, { now: NOW + 30 * 86_400_000, zone: 'UTC', hosted: false, maintenance: false, unknown: 'Unknown' })).overdue.rows.map((r) => [r.isKit, r.quantity, r.service]);
    await s.lose(first);
    await s.assign(2, kitOut(out));
    assert.deepEqual([s.links('KitCheckouts'), s.links()], [[2], [1, 2]], 'what is lost is not out: it keeps what it had');
    await s.found(first);
    assert.deepEqual([s.links('KitCheckouts'), s.links(), await shown()], [[2], [2, 2], [[true, 2, 'SLA']]]);
    await s.lose(first);
    await s.assign(null, kitOut(out));
    await s.found(first);
    assert.deepEqual([s.links('KitCheckouts'), s.links()], [[null], [null, null]], 'none is one of them');
    await s.assign(1, kitOut(out));
    await s.book((c) => markKitLost(c, out));
    await s.found(second);
    assert.deepEqual([s.links(), await shown()], [[1, 1], [[true, 1, 'Maintenance']]], 'the kit is lost: the one that turned up keeps what it had');
    await s.assign(2, record(second));
    assert.deepEqual([s.links('KitCheckouts'), s.links(), await shown()], [[1], [1, 2], [[true, 1, 'SLA']]]);
    assert.deepEqual(s.under(2), [['2: 1 Saw'], []]);
});

links('parts in a machine that comes back stay so: its checkout is the same one', async (s) => {
    setting(s.file, 'module.machines.ask', 'true');
    const tower = s.drill('Tower', 1), unit = s.add(tower, 'T1'), ram = s.drill('RAM', 4);
    await s.move(list([row(tower, 1, { unitId: unit })], { clientId: 4 }));
    await s.move(list([row(ram, 2)], { intoUnitId: unit, comesBack: true }));
    const parts = (): unknown => plain(s.read((db) => itemStatus(db, ram))).activeCheckouts.map((r: any) => [r.quantity, r.installed.stays, r.installed.comesBack]), before = parts();
    assert.deepEqual(before, [[2, false, true]]);
    await s.assign(1, record(1));
    assert.deepEqual([parts(), s.links()], [before, [1, null]]);
});

links('over HTTP: Admin, Manager and Staff, all or nothing, and not while the module is off', async (s) => {
    const drill = s.drill('Drill', 9), id = await s.lend(drill, 4), body = (serviceId: unknown, more: object = {}) => ({ serviceId, rows: [{ recordId: id, kitCheckoutId: null, ...more }] });
    for (const roles of ['Admin', 'Manager', 'Staff']) {
        assert.deepEqual(await s.post(body(1), { roles }), [200, null, ''], roles);
        assert.deepEqual(await s.post({ rows: [{ recordId: id }] }, { roles }), [200, null, ''], `${roles}: none`);
        assert.deepEqual(s.links(), [null]);
    }
    for (const roles of ['Viewer', null]) assert.equal((await s.post(body(1), { roles }))[0], 403, String(roles));
    for (const wrong of [body('x'), body(1.5), body(1, { recordId: 'x' }), { serviceId: 1, rows: 5 }]) assert.equal((await s.post(wrong))[0], 400, JSON.stringify(wrong));
    for (const wrong of [{ serviceId: 1 }, { serviceId: 1, rows: [null] }, { serviceId: 1, rows: [] }, body(1, { kitCheckoutId: 1 })]) assert.deepEqual((await s.post(wrong)).at(0), 400, JSON.stringify(wrong));
    assert.deepEqual(await s.post(body(3), { culture: 'de' }), [400, 'text/plain', 'Dieser Eintrag gehört zu einem anderen Kunden.']);
    setting(s.file, 'module.services.enabled', 'false');
    assert.equal((await s.post(body(1)))[0], 404);
    assert.deepEqual(s.links(), [null]);
});

links('out under an entry: what is out, a kit as one line until it is checked in, and what was lost; found it is out again, written off it is in neither', async (s) => {
    const drill = s.drill('Drill', 30), saw = s.drill('Saw', 30), glue = s.consumable('Glue', 9), kit = s.kit('Kit', [[drill, 1], [glue, 1]]), bag = s.kit('Bag', [[glue, 1]]);
    const one = await s.lend(drill, 4, 1, 3), two = await s.lend(saw, 4, 1), three = await s.lend(saw, 4, 1);
    const first = await s.kitTo(kit, 4, 1), second = await s.kitTo(bag, 4, 1), member = s.last();
    assert.deepEqual(s.under(1), [[`${one}: 3 Drill`, `${two}: 1 Saw`, `${three}: 1 Saw`, `kit ${first}: 1 Kit`, `kit ${second}: 1 Bag`], []]);
    await s.lose(two);
    await s.lose(three);
    await s.writeOff(three);
    await s.back(member);
    assert.deepEqual(s.under(1), [[`${one}: 3 Drill`, `kit ${first}: 1 Kit`, `kit ${second}: 1 Bag`], [`${two}: 1 Saw`]], 'its only drill is back: the kit is still out');
    assert.deepEqual([...s.read(countsUnder)], [[1, { open: 3, lost: 1 }]]);
    const kits = plain(s.read((db) => itemStatus(db, kit))).activeKitCheckouts;
    assert.deepEqual([kits[0].service, kits[0].mayAssign], [{ id: 1, name: 'Maintenance' }, true]);
    const summary = await dashboardSummary(s.access, { now: NOW + 30 * 86_400_000, zone: 'UTC', hosted: false, maintenance: false, unknown: 'Unknown' });
    assert.deepEqual(summary.overdue.rows.map((r) => [r.itemName, r.isKit, r.service]).sort(), [['Bag', true, 'Maintenance'], ['Drill', false, 'Maintenance'], ['Kit', true, 'Maintenance']]);
    await s.found(two);
    for (const id of [first, second]) await s.book((c) => checkInKit(c, id, null));
    assert.deepEqual(s.under(1), [[`${one}: 3 Drill`, `${two}: 1 Saw`], []]);
});

links('the window of an entry: what is out and lost under it, and what else is out with its client, with the entry that has now', async (s) => {
    const drill = s.drill('Drill', 9), a = s.add(drill, 'A <1>'), saw = s.drill('Saw', 9), kit = s.kit('Kit', [[saw, 1]]);
    await s.move(list([row(drill, 1, { unitId: a })], { clientId: 4, serviceId: 1 }));
    const lost = await s.lend(saw, 4, 1), other = await s.lend(saw, 4, 2), none = await s.lend(saw, 4), out = await s.kitTo(kit, 4);
    await s.lend(saw, 5);
    await s.lose(lost);
    sql(s.file, "UPDATE CheckoutRecords SET CheckedOutAt = '2026-11-01 08:00:00' WHERE Id = 1");
    const { out: under, lost: gone, others } = await s.get('/api/services/1'), about = { checkedOutBy: 'Ada Miller', quantity: 1 }, at = '2026-12-15T12:00:00.000Z';
    assert.deepEqual(under, [{ recordId: 1, kitCheckoutId: null, itemId: drill, name: 'Drill', serialNumber: 'A <1>', ...about, checkedOutAt: '2026-11-01T08:00:00.000Z', isOverdue: true }]);
    assert.deepEqual(gone, [{ recordId: lost, kitCheckoutId: null, itemId: saw, name: 'Saw', ...about, checkedOutAt: at }]);
    assert.deepEqual(others, [{ recordId: other, kitCheckoutId: null, itemId: saw, name: 'Saw', ...about, checkedOutAt: at, service: { id: 2, name: 'SLA' } },
        { recordId: none, kitCheckoutId: null, itemId: saw, name: 'Saw', ...about, checkedOutAt: at }, { recordId: null, kitCheckoutId: out, itemId: kit, name: 'Kit', ...about, checkedOutAt: at }]);
    // A renewal: all of it goes to the new entry
    await s.assign(2, record(1), ...others.map(({ recordId, kitCheckoutId }: Linked) => ({ recordId, kitCheckoutId })));
    const renewed = await s.get('/api/services/2');
    assert.deepEqual([renewed.out.length, renewed.others], [4, []]);
});

links('an item and a piece say it at each checkout, the history of the client too, and where one can be chosen; without an entry no answer has a word more', async (s) => {
    const drill = s.drill('Drill', 9), a = s.add(drill, 'A');
    await s.move(list([row(drill, 1, { unitId: a })], { clientId: 4, serviceId: 1 }));
    await s.lend(drill, 4);
    await s.lend(drill, null);
    const service = { id: 1, name: 'Maintenance' }, status = () => plain(s.read((db) => itemStatus(db, drill))).activeCheckouts.map((r: any) => [r.id, r.service, r.mayAssign]).sort();
    assert.deepEqual(status(), [[1, service, true], [2, undefined, true], [3, undefined, undefined]]);
    assert.deepEqual(plain(s.read((db) => unitJson(db, itemById(db, drill)!, a))).record.service, service);
    const history = async (): Promise<unknown[]> => (await s.get('/api/clients/4/history')).map((r: any) => [r.itemName, r.service]);
    assert.deepEqual((await history()).filter((r) => (r as unknown[])[1] !== undefined), [['Drill', service]]);
    sql(s.file, 'UPDATE ClientServices SET Name = ? WHERE Id = 1', '=1+1 <b> Nr; "x"');
    assert.equal(status()[0][1].name, '=1+1 <b> Nr; "x"', 'the name of today, as it is');
    setting(s.file, 'module.services.enabled', 'false');
    assert.deepEqual(status(), [[1, undefined, undefined], [2, undefined, undefined], [3, undefined, undefined]]);
    assert.ok((await history()).every((r) => (r as unknown[])[1] === undefined));
});

links('the names are read once for a list, however long it is', async (s) => {
    const drill = s.drill('Drill', 99);
    const reads = (): number => s.read((db) => { const { db: seen, statements } = watched(db); itemStatus(seen, drill); return statements.filter((text) => text.includes('"ClientServices"')).length; });
    for (let i = 0; i < 2; i++) await s.lend(drill, 4, 1);
    const few = reads();
    for (let i = 0; i < 20; i++) await s.lend(drill, 4, 1 + i % 2);
    assert.deepEqual([few, reads()], [2, 2], 'the names, and who has any');
    const under = s.read((db) => { const { db: seen, statements } = watched(db); outUnder(seen, 1); return statements.length; });
    assert.equal(under, 3);
});
