// Pieces that go by count (#460): a kit and a maintenance never take a sealed one, as nobody could say which it was, and a kit that has one is not
// returned as a whole while its seal needs an answer.
import assert from 'node:assert/strict';
import { checkInKit, checkOutKit, markKitLost } from '../src/modules/kits/kit-book.ts';
import { sendOut, takeBack } from '../src/modules/maintenance/maintenance.ts';
import { linkRecord } from '../src/stock/records.ts';
import { sealed, type Seals } from './seal-helpers.ts';
import { rows } from './stock-helpers.ts';

const text = (n: number): string => `${n} of the available pieces are sealed. Open the seal first.`;
const takeKit = (s: Seals, kitId: number, quantity = 1, allowPartialFallback = false) =>
    s.book((c) => checkOutKit(c, { kitId, checkedOutBy: 'Bea', quantity, notes: null, clientId: null, jobNumber: null, allowPartialFallback })) as Promise<Record<string, unknown>>;
const maintain = (s: Seals, itemId: number, quantity: number) => s.book((c) => sendOut(c, { itemId, quantity, vendorId: null, notes: null }));
/** Three cases with a number. */
const three = (s: Seals): { item: number; units: number[] } => {
    const item = s.drill('Big case', 3);
    return { item, units: ['B1', 'B2', 'B3'].map((serial) => s.add(item, serial)) };
};

sealed('of three cases two are sealed: a kit that needs two says that one is there, and why; opened it gets them', async (s) => {
    const { item, units } = three(s), kit = s.kit('Event', [[item, 2]]), seals = [await s.put({ unit: units[0]! }), await s.put({ unit: units[1]! })], before = s.all();
    const short = { componentItemId: item, name: 'Big case', itemType: 1 };
    assert.deepEqual((await takeKit(s, kit))['shortages'], [{ ...short, required: 2, available: 1, sealed: 2, sealedText: text(2) }]);
    // Too few anyway: a seal is not why
    assert.deepEqual((await takeKit(s, kit, 2))['shortages'], [{ ...short, required: 4, available: 1 }]);
    assert.equal(s.all(), before);
    s.turn(false);
    assert.equal((await takeKit(s, kit))['completed'], true, 'as always with the module off');
    await s.book((c) => checkInKit(c, 1, null));
    s.turn(true);
    await s.open(seals[0]!);
    assert.equal((await takeKit(s, kit))['completed'], true);
});

sealed('a kit that may go with less takes what is not sealed', async (s) => {
    const { item, units } = three(s), box = s.consumable('Screws', 5), kit = s.kit('Event', [[item, 2], [box, 1]], true);
    for (const unit of units.slice(1)) await s.put({ unit });
    await takeKit(s, kit, 1, true);
    assert.deepEqual(rows(s.file, 'SELECT Quantity FROM CheckoutRecords WHERE InventoryItemId = ?', item).map((r) => Number(r['Quantity'])), [1]);
});

sealed('maintenance: the same number and the same text', async (s) => {
    const { item, units } = three(s);
    for (const unit of units.slice(1)) await s.put({ unit });
    assert.deepEqual(await s.asks(() => maintain(s, item, 2)), { text: text(2) });
    assert.deepEqual(await s.asks(() => maintain(s, item, 4)), { text: 'Only 3 available. Cannot send out 4 for maintenance.' });
    await maintain(s, item, 1);
    await s.book((c) => takeBack(c, item, null));
    s.turn(false);
    await maintain(s, item, 2);
});

sealed('a sealed case that is lost or out is not taken off twice', async (s) => {
    const { item, units } = three(s), kit = s.kit('Event', [[item, 2]]);
    await s.put({ unit: units[0]! });
    await s.lose(await s.out(item, units[0]!));
    assert.equal((await takeKit(s, kit))['completed'], true);
});

sealed('all three are sealed and kits have two of them by count: one is available, so one is taken off and not three', async (s) => {
    const { item, units } = three(s), kit = s.kit('Event', [[item, 2]]), next = s.kit('Next', [[item, 1]]);
    for (const unit of units) await s.put({ unit });
    s.turn(false);
    await takeKit(s, kit);
    s.turn(true);
    assert.deepEqual((await takeKit(s, next))['shortages'], [{ componentItemId: item, name: 'Big case', itemType: 1, required: 1, available: 0, sealed: 1, sealedText: text(1) }]);
});

sealed('a kit that has a sealed piece: returned as a whole only after that one came back alone; lost it is as always', async (s) => {
    const { item, units } = three(s), radio = s.drill('Radio set', 2), kit = s.kit('Event', [[item, 1], [radio, 1]]), numbered = { item, unit: units[0]! };
    const kitWith = async (): Promise<{ checkout: number; record: number; seal: number }> => {
        await takeKit(s, kit);
        const checkout = Number(rows(s.file, 'SELECT max(Id) AS n FROM KitCheckouts')[0]!['n']);
        const record = Number(rows(s.file, 'SELECT Id FROM CheckoutRecords WHERE KitCheckoutId = ? AND InventoryItemId = ?', checkout, item)[0]!['Id']);
        // An older release, or this one with the module off, let it be sealed on the shelf and then said that this one is with the kit
        const seal = await s.put(numbered, undefined, 0);
        await s.book((c) => linkRecord(c, record, numbered.unit));
        return { checkout, record, seal };
    };
    const alone = 'Big case (S/N B1) is sealed. Return it on its own first.', first = await kitWith();
    assert.deepEqual(await s.asks(() => s.book((c) => checkInKit(c, first.checkout, null))), { text: alone });
    await s.open(first.seal);
    assert.deepEqual(await s.asks(() => s.book((c) => checkInKit(c, first.checkout, null))), { text: alone }, 'opened while it was out: it has to go to a check place');
    await s.back(first.record);
    await s.book((c) => checkInKit(c, first.checkout, null));
    assert.deepEqual([s.where(numbered), s.counters(radio).checkedOut], ['In check: Returns', 0]);
    await s.back(Number(rows(s.file, 'SELECT max(Id) AS n FROM CheckoutRecords')[0]!['n']));
    const second = await kitWith();
    await s.book((c) => markKitLost(c, second.checkout));
    assert.equal(s.counters(item).lost, 1);
});
