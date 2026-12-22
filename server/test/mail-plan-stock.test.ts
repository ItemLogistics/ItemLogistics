// Low stock in the mails over time (notify/mail-plan.ts, #13): an item is reported once, and again only after its stock
// was above the minimum or when nobody got the mail.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { item, planHarness, stock, type PlanHarness } from './mail-helpers.ts';
import { deliveries, fact, setting, sql } from './notify-helpers.ts';

const TAPE = 7;

async function setUp(t: Parameters<typeof planHarness>[0]) {
    const h = await planHarness(t);
    sql(h.file, 'UPDATE Users SET IsActive = 0 WHERE Id = 5'); // mona alone
    item(h.file, TAPE, 'Tape', { quantity: 10, minimum: 5 });
    return { h, ...moves(h) };
}

/** The stock changes as the app books them: the row of the item, its event and, when it is low, the notice. */
function moves(h: PlanHarness) {
    const payload = (quantity: number) => ({ item: { id: TAPE, name: 'Tape', sku: null, quantity }, actor: 'alex' });
    return {
        use: (left: number): void => {
            stock(h.file, TAPE, left);
            h.notice('item.consumed', payload(left), 'event');
            if (left <= 5) h.notice('lowstock', { itemId: TAPE, item: 'Tape', available: left, minimum: 5 });
        },
        restock: (to: number, how = 'item.restocked'): void => {
            stock(h.file, TAPE, to);
            h.notice(how, payload(to), 'event');
        },
        /** Unused pieces come back with a kit: the event has no quantity of the item. */
        reconcile: (to: number): void => {
            stock(h.file, TAPE, to);
            h.notice('item.restocked', { item: { id: TAPE, name: 'Tape' }, actor: 'alex', quantity: to }, 'event');
        },
        subjects: (): string[] => deliveries(h.file).map((d) => String(d['State'])),
        list: (): unknown => JSON.parse(fact(h.file, 'mail.low-stock') ?? '{}'),
    };
}

test('reported once while it stays low, and again after a restock', async (t) => {
    const { h, use, restock, subjects, list } = await setUp(t);
    use(4);
    await h.later();
    assert.deepEqual(h.mails().map((m) => m.subject), ['Low stock: Tape (4 left, minimum 5)']);
    assert.deepEqual(list(), { [TAPE]: 2 }, 'the mail that reports it');
    use(3);
    await h.later();
    assert.equal(subjects().length, 1, 'its mail is still open');
    await h.run();
    use(2);
    await h.later();
    assert.deepEqual([subjects(), list()], [['sent'], { [TAPE]: 0 }]);
    restock(5);
    use(1);
    await h.later();
    assert.equal(subjects().length, 1, 'never above the minimum');
    restock(12);
    await h.later();
    assert.deepEqual(list(), {});
    use(5);
    await h.later();
    assert.equal(subjects().length, 2);
    assert.equal(h.mails()[1]!.subject, 'Low stock: Tape (5 left, minimum 5)');
});

test('restocked and used up within one minute: reported again', async (t) => {
    const { h, use, restock, subjects } = await setUp(t);
    use(4);
    await h.later();
    await h.run();
    restock(20);
    use(3);
    await h.later();
    assert.equal(subjects().length, 2);
    await h.run();
    restock(20, 'item.updated');
    use(2);
    restock(20);
    use(1);
    await h.later();
    assert.deepEqual(h.mails()[2]!.text.split('\n').slice(0, 2), ['Low stock: Tape (2 left, minimum 5)', 'Low stock: Tape (1 left, minimum 5)']);
});

test('used up and restocked within one minute: told, but not in the list, so the next time is reported', async (t) => {
    const { h, use, restock, subjects, list } = await setUp(t);
    use(4);
    restock(20);
    await h.later();
    assert.deepEqual([subjects(), list()], [['pending'], {}]);
    await h.run();
    use(3);
    await h.later();
    assert.deepEqual([h.mails()[1]?.subject, list()], ['Low stock: Tape (3 left, minimum 5)', { [TAPE]: 5 }]);
    use(2);
    await h.later();
    assert.equal(subjects().length, 2, 'low all the time since');
});

test('used up with a kit and brought back unused within one minute: not in the list, so the next time is reported', async (t) => {
    const { h, use, reconcile, subjects, list } = await setUp(t);
    use(4);
    reconcile(20);
    await h.later();
    assert.deepEqual([h.mails().map((m) => m.subject), list()], [['Low stock: Tape (4 left, minimum 5)'], {}]);
    await h.run();
    h.clock.add(3 * 86_400_000); // nothing is booked, so no plan sees the stock above the minimum
    use(3);
    await h.later();
    assert.deepEqual([h.mails()[1]?.subject, list()], ['Low stock: Tape (3 left, minimum 5)', { [TAPE]: 5 }]);
    reconcile(5);
    use(2);
    await h.later();
    assert.equal(subjects().length, 2, 'never above the minimum');
});

test('brought back with a kit but still low: in the list', async (t) => {
    const { h, use, reconcile, subjects, list } = await setUp(t);
    use(3);
    reconcile(5);
    await h.later();
    assert.deepEqual(list(), { [TAPE]: 2 });
    use(4);
    await h.later();
    assert.equal(subjects().length, 1);
});

test('restocked and used up while the module was off: reported again once it is on', async (t) => {
    const { h, use, restock, subjects } = await setUp(t);
    use(4);
    await h.later();
    await h.run();
    setting(h.file, 'module.email.enabled', 'false');
    restock(20);
    use(3);
    await h.later();
    assert.equal(subjects().length, 1);
    setting(h.file, 'module.email.enabled', 'true');
    use(2);
    await h.later();
    assert.equal(subjects().length, 2);
});

for (const [how, end] of [
    ['failed', async (h: PlanHarness) => {
        h.server.refuse(1);
        await h.run();
    }],
    ['dropped', async (h: PlanHarness) => {
        h.clock.add(25 * 3_600_000);
        await h.run();
    }],
] as const)
    test(`all its mails ${how}: the next notice reports it again`, async (t) => {
        const { h, use, subjects } = await setUp(t);
        use(4);
        await h.later();
        await end(h);
        assert.deepEqual(subjects(), [how]);
        use(3);
        await h.later();
        assert.deepEqual(subjects(), [how, 'pending']);
    });

test('the mail with the line failed and one without it was sent: nobody was told, so the next notice reports it', async (t) => {
    const { h, use, subjects, list } = await setUp(t);
    sql(h.file, 'UPDATE Users SET IsActive = 1 WHERE Id = 5');
    setting(h.file, 'email.off.5', 'lowstock');
    use(4);
    h.notice('lost', { item: 'Saw', by: 'Sam', quantity: 1 });
    await h.later();
    assert.deepEqual(h.mails().map((m) => [m.target, m.group]), [['mona@example.test', 'events:3:low'], ['max@example.test', 'events:3']]);
    h.server.refuse(1);
    for (let i = 0; i < 2; i++) await h.run();
    assert.deepEqual(subjects(), ['failed', 'sent']);
    use(3);
    await h.later();
    assert.deepEqual([h.mails()[2]?.subject, list()], ['Low stock: Tape (3 left, minimum 5)', { [TAPE]: 5 }]);
});

test('only a consumable with a minimum stays in the list', async (t) => {
    const { h } = await setUp(t);
    item(h.file, 8, 'Drill', { quantity: 1, minimum: 1, type: 1 });
    item(h.file, 9, 'No minimum', { quantity: 0 });
    item(h.file, 10, 'Glue', { quantity: 1, minimum: 1 });
    sql(h.file, `INSERT INTO NodeState (Key, Value) VALUES ('mail.low-stock', '{"8":0,"9":0,"10":0}')`);
    h.notice('login', { user: 'alex' });
    await h.later();
    assert.equal(fact(h.file, 'mail.low-stock'), '{"10":0}');
});

test('rows gone by retention: it stays reported', async (t) => {
    const { h, use, subjects, list } = await setUp(t);
    use(4);
    await h.later();
    sql(h.file, 'DELETE FROM NotificationDeliveries');
    use(3);
    await h.later();
    assert.deepEqual([subjects(), list()], [[], { [TAPE]: 0 }]);
});

test('told to nobody (switched off by the site or by everybody): not in the list, so it is reported later', async (t) => {
    const { h, use, subjects, list } = await setUp(t);
    setting(h.file, 'email.notify.lowstock', 'false');
    use(4);
    await h.later();
    setting(h.file, 'email.notify.lowstock', 'true');
    setting(h.file, 'email.off.4', 'lowstock');
    use(3);
    await h.later();
    assert.deepEqual([subjects(), list()], [[], {}]);
    setting(h.file, 'email.off.4', '');
    use(2);
    await h.later();
    assert.deepEqual([subjects(), list()], [['pending'], { [TAPE]: 6 }]);
});

test('a line cut off at the end of a long mail does not count as reported', async (t) => {
    const { h, use, list } = await setUp(t);
    h.notice('batch', { pushes: [] });
    for (let i = 0; i < 200; i++) h.notice('lost', { item: `Item ${i}`, by: 'Sam', quantity: 1 });
    use(4);
    await h.later();
    assert.ok(h.mails()[0]!.text.includes('... and 1 more'));
    assert.deepEqual(list(), {});
});
