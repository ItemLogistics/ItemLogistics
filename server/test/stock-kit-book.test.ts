// The bookings of a kit (src/modules/kits/kit-book.ts, #65 step 10e): its members, and the whole kit out, back and lost, with what
// each leaves in the counters, the records, the ledger, the log and the messages; what a refusal leaves behind: nothing.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { all } from '../src/db/db.ts';
import { RECORD_COLUMNS, recordRow } from '../src/stock/dto.ts';
import { checkInKit, checkOutKit, linkMember, markKitLost, setMemberQuantity, unlinkMember, type CheckOutKit } from '../src/modules/kits/kit-book.ts';
import { splitOff } from '../src/stock/record-rows.ts';
import { checkIn } from '../src/stock/records.ts';
import { failing } from './any-db.ts';
import { NOW_TEXT, refusal, rows, sql, stock } from './stock-helpers.ts';

const wanted = (kitId: number, more: Partial<CheckOutKit> = {}): CheckOutKit =>
    ({ kitId, quantity: 1, checkedOutBy: 'Sam', clientId: null, notes: null, allowPartialFallback: false, jobNumber: null, ...more });

function fixture(t: { after(fn: () => void): void }, allowPartial = false) {
    const s = stock(t);
    const drill = s.reusable('Drill', 5), screws = s.consumable('Screws', 20);
    const kit = s.kit('Install kit', [[drill, 1], [screws, 2]], allowPartial);
    return {
        ...s, drill, screws, kit, kitOf: s.kit,
        out: (more: Partial<CheckOutKit> = {}) => s.book((c) => checkOutKit(c, wanted(kit, more))) as Promise<Record<string, unknown>>,
        kits: () => rows(s.file, 'SELECT * FROM KitCheckouts ORDER BY Id'),
        allocations: () => rows(s.file, 'SELECT * FROM KitConsumableAllocations ORDER BY Id'),
        members: () => rows(s.file, 'SELECT ComponentItemId, Quantity FROM KitComponents WHERE KitItemId = ? ORDER BY Id', kit).map((r) => [r['ComponentItemId'], r['Quantity']]),
    };
}

test('a kit goes out: the reusable members as records, the consumable ones used up, one message for the kit', async (t) => {
    const f = fixture(t);
    f.client(3, 'K-100', 'Müller', null);
    sql(f.file, 'UPDATE InventoryItems SET MinimumQuantity = 16 WHERE Id = ?', f.screws);
    // The number of a client in the name field stands for the client; the job number is tidied
    assert.deepEqual(await f.out({ quantity: 2, checkedOutBy: ' K-100', notes: 'süß', jobNumber: '  J-9 ' }),
        { completed: true, needsConfirmation: false, allowPartial: false, shortages: [] });
    assert.deepEqual([f.counters(f.drill), f.counters(f.screws).quantity], [{ quantity: 5, checkedOut: 2, lost: 0 }, 16]);
    assert.deepEqual(f.kits().map((r) => ({ ...r })), [{ Id: 1, KitItemId: f.kit, CheckedOutBy: 'Müller', Quantity: 2, CheckedOutAt: NOW_TEXT, CheckedInAt: null, IsLost: 0,
        Notes: 'süß', ClientId: 3, JobNumber: 'J-9', NeedsReconciliation: 0, ReconciledAt: null, ServiceId: null }]);
    const [record] = f.records();
    assert.deepEqual([record!['InventoryItemId'], record!['CheckedOutBy'], record!['Quantity'], record!['ClientId'], record!['Notes'], record!['JobNumber'], record!['KitCheckoutId']],
        [f.drill, 'Müller', 2, 3, 'süß', 'J-9', 1]);
    const [movement] = f.movements();
    assert.deepEqual([movement!['ChangeType'], movement!['Quantity'], movement!['Notes'], movement!['JobNumber'], movement!['ClientId'], movement!['UsedBy'], movement!['KitCheckoutId']],
        ['Consume', 4, "Kit 'Install kit' checkout", 'J-9', 3, 'Müller', 1]);
    assert.deepEqual(f.allocations().map((r) => [r['KitCheckoutId'], r['ConsumableItemId'], r['AllocatedQuantity'], r['UsedQuantity'], r['ReconciledAt']]), [[1, f.screws, 4, 4, null]]);
    assert.deepEqual(f.logs().map((l) => [l['Action'], l['EntityId'], l['Details']]), [['KitCheckOut', f.kit, "'Müller' checked out 2x kit 'Install kit' (job J-9)"]]);
    assert.deepEqual(f.messages(), [
        ['event', 'item.consumed', { item: { id: f.screws, name: 'Screws' }, actor: 'alex', quantity: 4, notes: "Kit 'Install kit' checkout" }],
        ['notice', 'lowstock', { itemId: f.screws, item: 'Screws', available: 16, minimum: 16 }],
        ['event', 'item.lowstock', { item: { id: f.screws, name: 'Screws', sku: null, quantity: 16 }, available: 16, minimum: 16 }],
        ['notice', 'checkout', { item: 'Install kit', by: 'Müller', client: null, quantity: 2 }],
        ['event', 'kit.checkout', { kit: { id: f.kit, name: 'Install kit' }, actor: 'alex', checkedOutBy: 'Müller', quantity: 2 }],
    ]);
    assert.deepEqual(f.differences(), []);
});

test('a member is short: nothing is booked, and the answer names each one', async (t) => {
    const f = fixture(t);
    const before = f.everything();
    const short = (drills: number, screws: number) => [{ componentItemId: f.drill, name: 'Drill', itemType: 1, required: drills, available: 5 },
        { componentItemId: f.screws, name: 'Screws', itemType: 0, required: screws, available: 20 }];
    // A kit that must be complete asks again each time, whatever the page sent
    for (const allowPartialFallback of [false, true])
        assert.deepEqual(await f.out({ quantity: 11, allowPartialFallback }), { completed: false, needsConfirmation: true, allowPartial: false, shortages: short(11, 22) });
    assert.deepEqual((await f.out({ quantity: 6 }))['shortages'], short(6, 12).slice(0, 1), 'only the member that is short');
    assert.deepEqual((await f.out({ quantity: 2_147_483_647 }))['shortages'], short(2_147_483_647, 2_147_483_647), 'held at the largest int');
    assert.equal(f.everything(), before);
});

test('a kit that may be incomplete asks once, then goes out with what is there', async (t) => {
    const f = fixture(t, true);
    const before = f.everything();
    const { completed, needsConfirmation, allowPartial } = await f.out({ quantity: 11 });
    assert.deepEqual([completed, needsConfirmation, allowPartial], [false, true, true]);
    assert.equal(f.everything(), before);
    assert.deepEqual(await f.out({ quantity: 11, allowPartialFallback: true }), { completed: true, needsConfirmation: false, allowPartial: true, shortages: [] });
    assert.deepEqual([f.counters(f.drill).checkedOut, f.counters(f.screws).quantity, f.kits()[0]!['Quantity']], [5, 0, 11]);
    assert.deepEqual(f.allocations().map((r) => r['AllocatedQuantity']), [20]);
    // Nothing is left of either: the kit goes out without members
    assert.equal((await f.out({ allowPartialFallback: true }))['completed'], true);
    assert.deepEqual([f.records().length, f.allocations().length, f.kits().length, f.differences()], [1, 1, 2, []]);
});

test('what is refused, in this order, writes nothing', async (t) => {
    const f = fixture(t);
    const empty = f.kit, bare = f.reusable('Saw', 1);
    const before = f.everything();
    for (const quantity of [0, -3]) assert.equal(await refusal(f.book((c) => checkOutKit(c, wanted(999, { quantity })))), 'Quantity must be at least 1.');
    assert.equal(await refusal(f.book((c) => checkOutKit(c, wanted(999)))), 'Kit not found.');
    assert.equal(await refusal(f.book((c) => checkOutKit(c, wanted(bare)))), 'This item is not a kit.');
    for (const back of [(id: number) => f.book((c) => checkInKit(c, id, null)), (id: number) => f.book((c) => markKitLost(c, id))])
        assert.equal(await refusal(back(999)), 'Kit checkout not found.');
    assert.equal(f.everything(), before);
    sql(f.file, 'DELETE FROM KitComponents');
    assert.equal(await refusal(f.book((c) => checkOutKit(c, wanted(empty)))), 'This kit has no items. Add members before checking it out.');
});

test('a kit comes back with its members, once', async (t) => {
    const f = fixture(t);
    await f.out({ quantity: 2 });
    sql(f.file, 'DELETE FROM Notifications');
    await f.book((c) => checkInKit(c, 1, null));
    assert.deepEqual([f.counters(f.drill).checkedOut, f.records()[0]!['CheckedInAt'], f.kits()[0]!['CheckedInAt']], [0, NOW_TEXT, NOW_TEXT]);
    assert.equal(f.counters(f.screws).quantity, 16, 'what went out counts as used');
    assert.deepEqual(f.logs().at(-1)!['Details'], "'Sam' checked in kit 'Install kit'");
    assert.deepEqual(f.messages(), [['notice', 'checkin', { item: 'Install kit', by: 'Sam', quantity: 2 }]], 'no webhook event');
    const before = f.everything();
    assert.equal(await refusal(f.book((c) => checkInKit(c, 1, []))), 'This kit is already checked in.');
    assert.equal(await refusal(f.book((c) => markKitLost(c, 1))), 'Cannot mark a returned kit as lost.');
    assert.equal(f.everything(), before);
});

test('a kit is lost with the members that are still out, once', async (t) => {
    const f = fixture(t);
    await f.out({ quantity: 2 });
    sql(f.file, 'DELETE FROM Notifications');
    await f.book((c) => markKitLost(c, 1));
    assert.deepEqual([f.counters(f.drill), f.counters(f.screws).quantity], [{ quantity: 5, checkedOut: 0, lost: 2 }, 16]);
    assert.deepEqual([f.records()[0]!['IsLost'], f.kits()[0]!['IsLost'], f.kits()[0]!['CheckedInAt']], [1, 1, NOW_TEXT]);
    assert.deepEqual(f.logs().at(-1)!['Details'], "Kit 'Install kit' (checked out by 'Sam') marked as lost");
    assert.deepEqual(f.messages(), [['notice', 'lost', { item: 'Install kit', by: 'Sam', quantity: 2 }]]);
    assert.deepEqual(f.differences(), []);
    const before = f.everything();
    assert.equal(await refusal(f.book((c) => checkInKit(c, 1, null))), 'This kit was marked lost and cannot be checked in.');
    assert.equal(await refusal(f.book((c) => markKitLost(c, 1))), 'This kit is already marked lost.');
    assert.equal(f.everything(), before);
});

test('a member that came back on its own before is not returned a second time', async (t) => {
    const f = fixture(t);
    const saw = f.reusable('Saw', 3);
    sql(f.file, 'INSERT INTO KitComponents (KitItemId, ComponentItemId, Quantity) VALUES (?, ?, 1)', f.kit, saw);
    await f.out({ quantity: 3 });
    await f.book((c) => checkIn(c, 1, null));
    // Somebody else has it by now
    sql(f.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) VALUES (?, 'Kim', 4, '2026-12-15 11:00:00', 0)`, f.drill);
    sql(f.file, 'UPDATE InventoryItems SET CheckedOutCount = 4 WHERE Id = ?', f.drill);
    await f.book((c) => checkInKit(c, 1, [{ consumableItemId: f.screws, usedQuantity: 2 }]));
    assert.deepEqual([f.counters(f.drill).checkedOut, f.counters(saw).checkedOut, f.counters(f.screws).quantity], [4, 0, 18]);
    assert.deepEqual(f.differences(), []);
});

test('a member that came back in part: only what is still out is returned or lost', async (t) => {
    const f = fixture(t);
    await f.book((c) => setMemberQuantity(c, { kitId: f.kit, componentItemId: f.drill, quantity: 3 }));
    // As "Scan several" does it: one of the three is split off and returned, so the kit has two left
    const oneBack = (kitCheckoutId: number) => f.book((c) => {
        const [record] = all(c.db, `SELECT ${RECORD_COLUMNS} FROM "CheckoutRecords" AS "r" WHERE "r"."KitCheckoutId" = ${kitCheckoutId}`).map(recordRow);
        return checkIn(c, splitOff(c, record!, 1).id, null);
    });
    await f.out();
    await oneBack(1);
    // Somebody else has one, so that a wrong amount is not hidden by a counter that stops at 0
    sql(f.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) VALUES (?, 'Kim', 2, '2026-12-15 11:00:00', 0)`, f.drill);
    sql(f.file, 'UPDATE InventoryItems SET CheckedOutCount = CheckedOutCount + 2 WHERE Id = ?', f.drill);
    await f.book((c) => checkInKit(c, 1, [{ consumableItemId: f.screws, usedQuantity: 2 }]));
    assert.deepEqual([f.counters(f.drill), f.differences()], [{ quantity: 5, checkedOut: 2, lost: 0 }, []]);

    await f.out();
    await oneBack(2);
    await f.book((c) => markKitLost(c, 2));
    assert.deepEqual([f.counters(f.drill), f.differences()], [{ quantity: 5, checkedOut: 2, lost: 2 }, []]);
});

test('a member whose item is gone, or a kit that is, does not keep the rest from coming back', async (t) => {
    const f = fixture(t);
    await f.out();
    await f.gone(f.drill, f.kit);
    await f.book((c) => checkInKit(c, 1, [{ consumableItemId: f.screws, usedQuantity: 0 }]));
    assert.equal(f.counters(f.screws).quantity, 20);
    assert.deepEqual(f.logs().map((l) => l['Details']).slice(1), [`Reconciled consumables for kit '${f.kit}' (checked out by 'Sam')`, `'Sam' checked in kit '${f.kit}'`]);
    assert.deepEqual(f.messages().at(-1), ['notice', 'checkin', { item: 'Kit', by: 'Sam', quantity: 1 }]);
});

test('the members: added, changed, taken out; one that is none is refused', async (t) => {
    const f = fixture(t);
    const other = f.kit, saw = f.reusable('Saw', 1), second = f.kitOf('Case', []);
    const link = (kitId: number, componentItemId: number, quantity = 1) => f.book((c) => linkMember(c, { kitId, componentItemId, quantity }));
    await link(f.kit, saw, 3);
    await link(f.kit, f.drill, 0);
    await f.book((c) => setMemberQuantity(c, { kitId: f.kit, componentItemId: f.screws, quantity: 5 }));
    assert.deepEqual(f.members(), [[f.drill, 1], [f.screws, 5], [saw, 3]]);
    await f.book((c) => unlinkMember(c, { kitId: f.kit, componentItemId: saw }));
    assert.deepEqual(f.members(), [[f.drill, 1], [f.screws, 5]]);
    assert.deepEqual(f.logs().map((l) => [l['Action'], l['EntityId'], l['Details']]), [
        ['KitComponentLinked', f.kit, "Linked 3x 'Saw' to kit 'Install kit'"], ['KitComponentLinked', f.kit, "Linked 1x 'Drill' to kit 'Install kit'"],
        ['KitComponentQuantity', f.kit, "Set 'Screws' to 5 per kit in 'Install kit'"], ['KitComponentUnlinked', f.kit, "Removed 'Saw' from kit 'Install kit'"],
    ]);
    const before = f.everything();
    for (const [booking, text] of [
        [link(999, saw), 'Kit not found.'], [link(saw, f.drill), 'This item is not a kit.'], [link(other, other), 'A kit cannot contain itself.'],
        [link(f.kit, 999), 'Component item not found.'], [link(f.kit, second), 'A kit cannot contain another kit.'],
        [f.book((c) => unlinkMember(c, { kitId: f.kit, componentItemId: saw })), 'That item is not part of this kit.'],
        [f.book((c) => unlinkMember(c, { kitId: 999, componentItemId: saw })), 'Kit not found.'],
        [f.book((c) => setMemberQuantity(c, { kitId: f.kit, componentItemId: saw, quantity: 1 })), 'That item is not part of this kit.'],
    ] as const) assert.equal(await refusal(booking), text);
    assert.equal(f.everything(), before);
});

test('many at once: no member goes out twice, and what is returned twice is refused once', async (t) => {
    const f = fixture(t);
    const settled = await Promise.all(Array.from({ length: 12 }, () => f.out()));
    assert.equal(settled.filter((r) => r['completed'] === true).length, 5);
    assert.deepEqual([f.counters(f.drill).checkedOut, f.counters(f.screws).quantity, f.differences()], [5, 10, []]);
    const returns = await Promise.allSettled([1, 2, 3, 4, 5, 1, 2, 3, 4, 5].map((id) => f.book((c) => checkInKit(c, id, null))));
    assert.equal(returns.filter((r) => r.status === 'fulfilled').length, 5);
    assert.deepEqual([f.counters(f.drill).checkedOut, f.differences()], [0, []]);
});

test('an error in the middle leaves nothing behind', async (t) => {
    const f = fixture(t);
    await f.out();
    const before = f.everything();
    // The log is written last, when the record, the counters and the ledger are there
    failing(f.file, 'BEFORE INSERT', 'ActivityLogs', 'disk full');
    for (const booking of [f.out(), f.book((c) => checkInKit(c, 1, [])), f.book((c) => markKitLost(c, 1))]) assert.equal(await refusal(booking), 'disk full');
    assert.equal(f.everything(), before);
});
