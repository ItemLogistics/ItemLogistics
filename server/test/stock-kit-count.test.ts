// The count of the consumables of a kit (src/modules/kits/kit-count.ts, #65 step 10e): what was not used comes back, once and only
// for a kit that came back; and when a kit that comes back without a count is set aside for one.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkInKit, checkOutKit, markKitLost } from '../src/modules/kits/kit-book.ts';
import { countRequest, reconcileKit, setsKitsAside, type Usage } from '../src/modules/kits/kit-count.ts';
import { repositoryTexts } from './texts-helpers.ts';
import { NOW, setting } from './step7-helpers.ts';
import { ALEX, NOW_TEXT, refusal, rows, sql, stock } from './stock-helpers.ts';
import { bookStock } from '../src/stock/change.ts';

async function fixture(t: { after(fn: () => void): void }) {
    const s = stock(t);
    s.client(3, 'K-1', 'Müller', null);
    const tape = s.consumable('Tape', 20), glue = s.consumable('Glue', 9), drill = s.reusable('Drill', 5);
    const kit = s.kit('Site kit', [[tape, 2], [glue, 1], [drill, 1]]);
    setting(s.file, 'module.kits.enabled', 'true');
    setting(s.file, 'module.kits.reconcile', 'true');
    await s.book((c) => checkOutKit(c, { kitId: kit, quantity: 2, checkedOutBy: 'Müller', clientId: 3, notes: null, allowPartialFallback: false, jobNumber: 'J-9' }));
    const used = (item: number, usedQuantity: number): Usage => ({ consumableItemId: item, usedQuantity });
    return {
        ...s, tape, glue, drill, kit, used,
        back: (usage: Usage[] | null = null) => s.book((c) => checkInKit(c, 1, usage)),
        count: (...usage: Usage[]) => s.book((c) => reconcileKit(c, 1, usage)),
        out: () => rows(s.file, 'SELECT NeedsReconciliation, ReconciledAt, CheckedInAt FROM KitCheckouts')[0]!,
        lines: () => rows(s.file, 'SELECT AllocatedQuantity, UsedQuantity, ReconciledAt FROM KitConsumableAllocations ORDER BY Id').map((r) => Object.values(r)),
        left: () => [tape, glue].map((id) => s.counters(id).quantity),
    };
}

test('a kit that came back without a count waits for one; the count puts the rest back for the same job and client', async (t) => {
    const f = await fixture(t);
    await f.back();
    assert.deepEqual([f.out()['NeedsReconciliation'], f.out()['ReconciledAt'], f.left()], [1, null, [16, 7]]);
    sql(f.file, 'DELETE FROM Notifications');
    await f.count(f.used(f.tape, 1), f.used(f.glue, 2));
    assert.deepEqual([f.out()['NeedsReconciliation'], f.out()['ReconciledAt'], f.left()], [0, NOW_TEXT, [19, 7]]);
    assert.deepEqual(f.lines(), [[4, 1, NOW_TEXT], [2, 2, NOW_TEXT]]);
    const restocks = f.movements().filter((m) => m['ChangeType'] === 'Restock');
    assert.deepEqual(restocks.map((m) => [m['InventoryItemId'], m['Quantity'], m['Notes'], m['JobNumber'], m['ClientId'], m['UsedBy'], m['KitCheckoutId']]),
        [[f.tape, 3, 'Kit reconcile: unused consumable returned', 'J-9', 3, 'Müller', 1]]);
    assert.deepEqual([f.logs().at(-1)!['Action'], f.logs().at(-1)!['Details']], ['KitReconcile', "Reconciled consumables for kit 'Site kit' (checked out by 'Müller')"]);
    assert.deepEqual(f.messages(), [['event', 'item.restocked', { item: { id: f.tape, name: 'Tape' }, actor: 'alex', quantity: 3 }]]);
    const before = f.everything();
    assert.equal(await refusal(f.count(f.used(f.tape, 0))), 'This kit is already reconciled.');
    assert.equal(f.everything(), before);
});

test('a kit that went out twice: what is left comes back for the client of the checkout that is counted', async (t) => {
    const f = await fixture(t);
    f.client(4, 'K-2', 'Schmidt', null);
    const again = { kitId: f.kit, quantity: 1, checkedOutBy: 'Schmidt', clientId: 4, notes: null, allowPartialFallback: false, jobNumber: 'J-10' };
    await f.book((c) => checkOutKit(c, again), { now: NOW + 60_000 });
    await f.back([f.used(f.tape, 1)]);
    await f.book((c) => checkInKit(c, 2, [f.used(f.tape, 0)]));
    assert.deepEqual(f.movements().filter((m) => m['ChangeType'] === 'Restock').map((m) => [m['Quantity'], m['JobNumber'], m['ClientId'], m['UsedBy'], m['KitCheckoutId']]),
        [[3, 'J-9', 3, 'Müller', 1], [2, 'J-10', 4, 'Schmidt', 2]]);
});

test('a count with the check-in: held between 0 and what went out, the last line of an item counts, none is all used', async (t) => {
    const f = await fixture(t);
    await f.back([f.used(f.tape, 3), f.used(f.tape, -5), f.used(999, 1)]);
    assert.deepEqual([f.left(), f.lines().map((l) => l[1]), f.out()['NeedsReconciliation']], [[20, 7], [0, 2], 0]);
    assert.deepEqual(f.logs().slice(1).map((l) => l['Action']), ['KitReconcile', 'KitCheckIn']);

    const g = await fixture(t);
    await g.back([g.used(g.tape, 99)]);
    assert.deepEqual([g.left(), g.lines().map((l) => l[1])], [[16, 7], [4, 2]]);
});

test('a kit that is still out, and one that is lost, are not counted', async (t) => {
    const f = await fixture(t);
    const before = f.everything();
    assert.equal(await refusal(f.count()), 'This kit is not checked in yet. Check it in before reconciling.');
    assert.equal(f.everything(), before);
    const german = repositoryTexts().translator('de');
    assert.equal(await refusal(bookStock(f.access, ALEX, german, Date.now, (c) => reconcileKit(c, 1, []), { request: null })),
        'Dieses Kit ist noch nicht zurückgegeben. Vor dem Abgleichen muss es zurückgegeben werden.');
    await f.book((c) => markKitLost(c, 1));
    const lost = f.everything();
    assert.equal(await refusal(f.count(f.used(f.tape, 0))), 'This kit was marked lost and cannot be reconciled.');
    assert.equal(f.everything(), lost);
    assert.equal(await refusal(f.book((c) => reconcileKit(c, 999, []))), 'Kit checkout not found.');
});

test('what is left comes back into an item that has become a reusable one, not into one that is gone or a kit', async (t) => {
    const f = await fixture(t);
    sql(f.file, 'UPDATE InventoryItems SET ItemType = 1, CheckedOutCount = 0, LostCount = 0, OutForMaintenanceCount = 0 WHERE Id = ?', f.tape);
    await f.gone(f.glue);
    // An older version stored neither the client nor the kit with what went out
    sql(f.file, 'DELETE FROM StockMovements');
    await f.back([f.used(f.tape, 1), f.used(f.glue, 0)]);
    assert.deepEqual([f.counters(f.tape).quantity, f.differences()], [19, []]);
    assert.deepEqual(f.movements().map((m) => [m['Quantity'], m['JobNumber'], m['ClientId'], m['UsedBy'], m['KitCheckoutId']]), [[3, 'J-9', null, null, null]]);

    const g = await fixture(t);
    sql(g.file, 'UPDATE InventoryItems SET ItemType = 2 WHERE Id = ?', g.tape);
    sql(g.file, 'UPDATE InventoryItems SET Quantity = 2147483647 WHERE Id = ?', g.glue);
    const before = g.everything();
    assert.equal(await refusal(g.back([g.used(g.tape, 0), g.used(g.glue, 0)])), 'Quantity must be at most 2147483647.');
    assert.equal(g.everything(), before, 'never a wrapped number, and nothing of the check-in');
    await g.back([g.used(g.tape, 0)]);
    assert.equal(g.counters(g.tape).quantity, 16);
});

test('no kit waits for a count: kits are not counted, nothing went out, or the reports are off', async (t) => {
    const f = await fixture(t);
    const aside = () => f.access.read((d) => setsKitsAside(d));
    assert.equal(aside(), true, 'the reports are on by default');
    setting(f.file, 'module.reports.enabled', 'false');
    assert.equal(aside(), false);
    await f.back();
    assert.equal(f.out()['NeedsReconciliation'], 0);
    assert.equal(f.lines()[0]![2], null);
    setting(f.file, 'module.reports.enabled', 'true');
    assert.equal(aside(), true);
    setting(f.file, 'module.kits.reconcile', 'false');
    assert.equal(aside(), false);

    const off = await fixture(t);
    setting(off.file, 'module.kits.enabled', 'false');
    await off.back();
    assert.equal(off.out()['NeedsReconciliation'], 0);
    const bare = await fixture(t);
    sql(bare.file, 'DELETE FROM KitConsumableAllocations');
    await bare.back();
    assert.equal(bare.out()['NeedsReconciliation'], 0);
});

test('what the check-in window asks for', async (t) => {
    const f = await fixture(t);
    const ask = (id = 1) => f.access.read((d) => countRequest(d, id));
    const lines = [{ consumableItemId: f.tape, name: 'Tape', allocatedQuantity: 4 }, { consumableItemId: f.glue, name: 'Glue', allocatedQuantity: 2 }];
    assert.deepEqual(ask(), { enabled: true, mode: 'used', lines });
    setting(f.file, 'module.kits.reconcile.mode', 'remain');
    await f.gone(f.glue);
    assert.deepEqual(ask(), { enabled: true, mode: 'remain', lines: [lines[0], { ...lines[1], name: String(f.glue) }] });
    assert.deepEqual(ask(999), { enabled: true, mode: 'remain', lines: [] });
    await f.back([]);
    assert.deepEqual(ask(), { enabled: true, mode: 'remain', lines: [] }, 'counted');
    setting(f.file, 'module.kits.reconcile', 'false');
    assert.deepEqual(ask(), { enabled: false, mode: 'used', lines: [] });
});
