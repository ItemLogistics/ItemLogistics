// What a checkout belongs to of what is agreed with its client (#461, serviceFor in src/stock/services.ts): every booking that hands something out can
// name an entry, and one that does not fit is dropped without a word. A return, a loss, a write-off and an undo keep it. What is assigned later, and
// what is out under an entry, is in service-link.test.ts.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { checkInKit, checkOutKit, markKitLost } from '../src/modules/kits/kit-book.ts';
import { consume } from '../src/stock/consume.ts';
import { checkOut, type CheckOut } from '../src/stock/records.ts';
import { reopen } from '../src/stock/reopen.ts';
import { apiDate } from '../src/lib/answers.ts';
import { withOrdersOf, line } from './order-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { withServices } from './service-helpers.ts';
import { rows, sql } from './stock-helpers.ts';
import { setting } from './step7-helpers.ts';

/** Ada (4) has the entries 1 "Maintenance" and 2 "SLA", which has ended; Bea (5) has 3; 4 is gone. */
async function fixture(t: TestContext) {
    const s = withServices(t);
    await s.entry();
    await s.entry({ name: 'SLA', endsOn: '2025-12-31' });
    await s.entry({ name: 'Updates' }, 5);
    await s.remove((await s.entry()).id);
    const lend = async (itemId: number, more: Partial<CheckOut>): Promise<number> =>
        (await s.book((c) => checkOut(c, { itemId, checkedOutBy: null, quantity: 1, notes: null, ...more }))).record.id;
    const column = (table: string, column: string): (number | null)[] => rows(s.file, `SELECT ${column} AS v FROM ${table} ORDER BY Id`).map(({ v }) => (v === null ? null : Number(v)));
    return { ...s, lend, of: () => column('CheckoutRecords', 'ServiceId'), kits: () => column('KitCheckouts', 'ServiceId') };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
const books = (name: string, body: (s: Fixture) => Promise<void>): Promise<void> => test(name, async (t) => {
    const s = await fixture(t);
    await body(s);
    s.sound();
});

/** Who gets it, the entry asked for, and what the checkout has then. The number of a client typed as the name is that client. */
const CASES: readonly (readonly [what: string, taker: { clientId?: number; name?: string }, wanted: number | null | undefined, given: number | null])[] = [
    ['one that fits', { clientId: 4 }, 1, 1], ['one that has ended', { clientId: 4 }, 2, 2], ['one of another client', { clientId: 4 }, 3, null], ['one that is gone', { clientId: 4 }, 4, null],
    ['none', { clientId: 4 }, null, null], ['nothing said', { clientId: 4 }, undefined, null], ['no client', { name: 'Sam' }, 1, null], ['a typed customer number', { name: 'C-4' }, 1, 1],
    ['a typed number of another client', { name: 'C-4' }, 3, null], ['no Id at all', { clientId: 4 }, -1, null],
];

books('a checkout: one that fits is kept, any other is dropped, and none is refused', async (s) => {
    const drill = s.drill('Drill', 50);
    for (const [what, { clientId = null, name = null }, serviceId, given] of CASES) {
        await s.lend(drill, { clientId, checkedOutBy: name, ...(serviceId === undefined ? {} : { serviceId }) });
        assert.equal(s.of().at(-1), given, what);
    }
    setting(s.file, 'module.services.enabled', 'false');
    await s.lend(drill, { clientId: 4, serviceId: 1 });
    assert.equal(s.of().at(-1), null, 'the module is off');
});

books('a list for a person: every checkout of it has the entry; for any other target it counts for nothing', async (s) => {
    const drill = s.drill('Drill', 90), saw = s.drill('Saw', 90), a = s.add(drill, 'A'), glue = s.consumable('Glue', 90);
    for (const [what, { clientId = null, name = null }, serviceId, given] of CASES) {
        const before = s.of().length;
        await s.move(list([row(drill, 2), row(saw), row(glue)], { clientId, to: name, ...(serviceId === undefined ? {} : { serviceId }) }));
        assert.deepEqual(s.of().slice(before), [given, given], what);
    }
    const before = s.of().length;
    await s.move(list([row(drill, 1, { unitId: a })], { clientId: 4, serviceId: 1 }));
    assert.deepEqual(s.of().slice(before), [1], 'a piece with a number');
    // Back, and out again to somebody else: the checkout that ended keeps its own
    await s.back(before + 1);
    await s.move(list([row(drill, 1, { unitId: a })], { clientId: 5, serviceId: 3 }));
    assert.deepEqual(s.of().slice(before), [1, 3]);
    const pump = s.drill('Pump', 5), fan = s.drill('Fan', 5);
    await s.move(list([row(pump)], { locationId: s.returns, check: true, serviceId: 1 }));
    assert.equal(s.of().at(-1), null, 'in check it belongs to nobody');
    const machine = s.drill('Tower', 1), tower = s.add(machine, 'T1');
    await s.move(list([row(fan)], { intoUnitId: tower, serviceId: 1 }));
    assert.equal(s.of().at(-1), null, 'nor in a machine');
    setting(s.file, 'module.services.enabled', 'false');
    await s.move(list([row(drill, 1)], { clientId: 4, serviceId: 1 }));
    assert.equal(s.of().at(-1), null, 'the module is off');
});

books('the same list sent again gives its answer, and books nothing for another entry', async (s) => {
    const drill = s.drill('Drill', 5), first = list([row(drill)], { clientId: 4, serviceId: 1 }), answer = await s.move(first);
    assert.deepEqual(await s.move({ ...first, serviceId: null }), answer);
    assert.deepEqual(s.of(), [1]);
});

books('what is used up belongs to nothing', async (s) => {
    const glue = s.consumable('Glue', 5);
    await s.book((c) => consume(c, { itemId: glue, quantity: 1, notes: null, clientId: 4, jobNumber: null }));
    assert.deepEqual([s.of(), s.counters(glue).quantity], [[], 4]);
});

books('a part that comes back or is lost, an undo, what is found and what is written off: each keeps the entry, also while the module is off', async (s) => {
    const drill = s.drill('Drill', 20), saw = s.drill('Saw', 20), run = async (item: number, on: boolean): Promise<void> => {
        const from = s.of().length;
        const mine = () => s.recordsOf(item).filter((r) => Number(r['Id']) > from).map((r) => [Number(r['Quantity']), r['IsLost'] ? 'lost' : r['WrittenOffAt'] !== null ? 'gone' : r['CheckedInAt'] === null ? 'out' : 'back', Number(r['ServiceId'])]);
        setting(s.file, 'module.services.enabled', 'true');
        const record = await s.lend(item, { clientId: 4, quantity: 6, serviceId: 1 });
        setting(s.file, 'module.services.enabled', String(on));
        await s.move(list([row(item, 2, { recordId: record })]));
        assert.deepEqual(mine(), [[4, 'out', 1], [2, 'back', 1]]);
        const back = s.recordsOf(item).at(-1)!;
        await s.book((c) => reopen(c, { recordId: Number(back['Id']), checkedInAt: apiDate(String(back['CheckedInAt'])), notes: null }));
        assert.deepEqual(mine(), [[4, 'out', 1], [2, 'out', 1]], 'undone');
        await s.lose(record);
        await s.found(record);
        assert.deepEqual(mine()[0], [4, 'out', 1], 'lost and found');
        await s.lose(Number(back['Id']));
        await s.writeOff(Number(back['Id']));
        assert.deepEqual(mine()[1], [2, 'gone', 1], 'written off');
    };
    await run(drill, true);
    await run(saw, false);
});

books('a kit: it and each of its members have the entry, of a consumable in it there is nothing', async (s) => {
    const drill = s.drill('Drill', 30), saw = s.drill('Saw', 30), glue = s.consumable('Glue', 90), kit = s.kit('Kit', [[drill, 1], [saw, 2], [glue, 1]]), only = s.kit('Bag', [[glue, 2]]);
    const take = (kitId: number, clientId: number | null, checkedOutBy: string | null, serviceId?: number | null) =>
        s.book((c) => checkOutKit(c, { kitId, quantity: 1, checkedOutBy, clientId, notes: null, allowPartialFallback: false, jobNumber: null, ...(serviceId === undefined ? {} : { serviceId }) }));
    for (const [what, { clientId = null, name = null }, serviceId, given] of CASES) {
        const before = s.of().length;
        await take(kit, clientId, name, serviceId);
        assert.deepEqual([s.kits().at(-1), s.of().slice(before)], [given, [given, given]], what);
    }
    const before = s.of().length;
    await take(only, 4, null, 1);
    assert.deepEqual([s.kits().at(-1), s.of().length], [1, before], 'nothing but consumables in it: the kit alone');
    const id = s.kits().length;
    await s.book((c) => checkInKit(c, id, null));
    await take(kit, 4, null, 1);
    await s.book((c) => markKitLost(c, id + 1));
    assert.deepEqual([s.kits().slice(id - 1), s.of().slice(before)], [[1, 1], [1, 1]], 'back or lost, both keep it');
    setting(s.file, 'module.services.enabled', 'false');
    await take(only, 4, null, 1);
    assert.equal(s.kits().at(-1), null, 'the module is off');
});

books('a prepared order: what is set aside has none; each hand over has its own, and the same one sent again changes nothing', async (services) => {
    const s = withOrdersOf(services), { of } = services, drill = s.drill('Drill', 9), glue = s.consumable('Glue', 9), id = await s.make({ clientId: 4, forName: null });
    for (const quantity of [1, 1, 1]) await s.aside(id, drill, quantity);
    await s.aside(id, glue, 2);
    assert.deepEqual(of(), [null, null, null]);
    const lent = (): unknown[] => rows(s.file, 'SELECT CheckedOutBy, Quantity, ServiceId FROM CheckoutRecords WHERE CheckedInAt IS NULL ORDER BY Id').map((r) => [r['CheckedOutBy'], Number(r['Quantity']), r['ServiceId'] === null ? null : Number(r['ServiceId'])]);
    const hand = (quantity: number, serviceId: number | null, requestId: string) => s.hand(id, [line(drill, quantity)], { requestId, serviceId });
    await hand(1, 1, 'first');
    await hand(1, 2, 'first');
    assert.deepEqual(lent().filter((r) => (r as unknown[])[0] === 'Ada Miller'), [['Ada Miller', 1, 1]], 'the same request again');
    await hand(1, 3, 'second');
    await s.hand(id, null, { serviceId: 2 });
    assert.deepEqual([lent(), s.order(id).outcome], [[['Ada Miller', 1, 1], ['Ada Miller', 1, null], ['Ada Miller', 1, 2]], 'HandedOver'], 'of another client: none; the rest has the last choice');
    // One that is only for a name has no client, and so no entry
    const other = await s.make({ forName: 'Sam' });
    await s.aside(other, drill, 1);
    await s.hand(other, null, { serviceId: 1 });
    assert.deepEqual(lent().at(-1), ['Sam', 1, null]);
});

books('no message, no sentence of the log and no movement knows about it', async (s) => {
    const drill = s.drill('Drill', 5), saw = s.drill('Saw', 5), said = (what: unknown): string => JSON.stringify(what, (_, v: unknown) => (typeof v === 'bigint' ? Number(v) : v)).replaceAll('Drill', 'Saw').replaceAll(String(drill), String(saw));
    await s.lend(drill, { clientId: 4, serviceId: 1 });
    const [log, message] = [s.logs().at(-1)!['Details'], s.messages()];
    sql(s.file, 'DELETE FROM Notifications');
    await s.lend(saw, { clientId: 4 });
    assert.equal(said(log), said(s.logs().at(-1)!['Details']));
    assert.equal(said(message).replace(/"recordId":\d+/g, ''), said(s.messages()).replace(/"recordId":\d+/g, ''));
    assert.doesNotMatch(said([log, message]), /ervice|Maintenance/);
});
