// Serial numbers entered, changed and removed (#10, src/stock/unit-edit.ts): the rules of a number in their order, the questions
// and their answers, the two forms of a UPC-A, a removed number that comes back, what the quantity and the webhook do, and that
// the records and the history of a piece stay. At the end of each test the counters are those of the records and no row points
// at one that is gone.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkOutKit } from '../src/modules/kits/kit-book.ts';
import { sendOut } from '../src/modules/maintenance/maintenance.ts';
import { Question } from '../src/stock/change.ts';
import { codeForms, isProductCode } from '../src/stock/code-forms.ts';
import { itemById } from '../src/stock/item-row.ts';
import { CONSUMABLE } from '../src/stock/items.ts';
import { addSerial, removeSerial, renameSerial, type AddSerial } from '../src/stock/unit-edit.ts';
import { unitJson } from '../src/stock/unit-status.ts';
import { maybeOut, unitById } from '../src/stock/units.ts';
import { NOW_TEXT, rows, sql } from './stock-helpers.ts';
import { books, type Pieces } from './unit-helpers.ts';

const EAN = '4042448563446', UPC = '036000291452', PRODUCT = 'This number is probably the same on every piece. Add it anyway?';
const more = (from: number, to: number): string => `There are more serial numbers than pieces. Raise the quantity from ${from} to ${to}?`;
const again = (to: number): string => `This piece was taken out of the quantity. Raise the quantity to ${to} again?`;
type Answers = Omit<AddSerial, 'itemId' | 'serialNumber'>;

const editing = (s: Pieces) => {
    const enter = (itemId: number, serialNumber: string | null, answers: Answers = {}) => s.book((c) => addSerial(c, { itemId, serialNumber, ...answers }));
    const rename = (id: number, serialNumber: string | null, sameOnEvery = false) => s.book((c) => renameSerial(c, { id, serialNumber, sameOnEvery }));
    return {
        enter, rename,
        remove: (id: number, gone = false) => s.book((c) => removeSerial(c, id, gone)),
        /** Asked this, and nothing is written. */
        asks: async (booking: () => Promise<unknown>, text: string, ask: string, quantity?: number): Promise<void> => {
            await s.refuses(booking, text);
            await assert.rejects(booking(), (e: unknown) => e instanceof Question && e.ask === ask && e.quantity === quantity);
        },
        refusesEach: async (book: (serial: string | null) => Promise<unknown>, cases: readonly (readonly [string | null, string])[]): Promise<void> => {
            for (const [serial, text] of cases) await s.refuses(() => book(serial), text);
        },
        serials: (item: number): unknown[] => rows(s.file, 'SELECT SerialNumber, SerialKey, RetiredAt IS NULL AS Active FROM ItemUnits WHERE InventoryItemId = ? ORDER BY Id', item)
            .map((r) => [r['SerialNumber'], r['SerialKey'], r['Active']]),
        events: (): unknown[] => s.messages().map(([kind, name, payload]) => [kind, name, (payload as { item: { quantity: number } }).item.quantity]),
    };
};
const added = (id: number, serialNumber: string, quantity: number, active: number, rest: object = {}) =>
    ({ id, serialNumber, quantity, active, restored: false, outWithout: [], ...rest });
const NOT_NUMBERS = [[null, 'Enter or scan a serial number.'], [' \t', 'Enter or scan a serial number.'], ['x'.repeat(101), 'A serial number can have at most 100 characters.'],
    ['A;B', 'A serial number cannot contain a semicolon.'], ...['A\nB', 'A\tB', 'A\u0000B', 'A\u001dB', 'A\u0085B', 'A\u2028B', 'A\u2029B',
        'A\u200b', '\ufeffA', 'A\u2060B', 'A\u00adB', '\u202eA', '\u2066A', 'A\u200dB', 'A\u034fB', 'A\ufe0f', 'A\u3164', 'A\ud800']
        .map((serial) => [serial, 'The serial number contains characters that cannot be printed.'] as const)] as const;

test('the number of a product: EAN-13, EAN-8 and UPC-A with their check digit, and nothing else', () => {
    for (const code of [EAN, '4006381333931', '96385074', '036000291452']) assert.equal(isProductCode(code), true, code);
    for (const code of ['4042448563447', '4042448563464', '96385075', '036000291453', 'FXCBLTOXZ', '8QR367ABL', '', '1234567', '40424485634460', '٤٠٤٢٤٤٨٥', ` ${EAN}`, `${EAN}\n`])
        assert.equal(isProductCode(code), false, JSON.stringify(code));
});

test('the two forms of a code: a UPC-A and the EAN-13 with a zero in front, both with their check digit', () => {
    assert.deepEqual([codeForms(UPC), codeForms(`0${UPC}`)], [[UPC, `0${UPC}`], [`0${UPC}`, UPC]]);
    for (const code of [EAN, '036000291453', '0036000291453', '96385074', '00036000291452', '36000291452', 'FXC', '', ` ${UPC}`, `${UPC}\n`])
        assert.deepEqual(codeForms(code), [code], JSON.stringify(code));
});

books('a UPC-A and its EAN-13 are one number: refused, renamed and brought back as such', async (s) => {
    const { enter, rename, remove, serials } = editing(s);
    const long = `0${UPC}`, yes = { sameOnEvery: true }, sku = 'This is the SKU of the item, not a serial number.';
    for (const [stored, scanned] of [[UPC, long], [long, UPC]] as const) {
        const pen = s.reusable('Pen', 5, stored);
        await s.refuses(() => enter(pen, scanned, yes), sku);
        const plain = (await enter(pen, 'A')).id;
        await s.refuses(() => rename(plain, scanned, true), sku);

        const saw = s.reusable('Saw', 5), { id } = await enter(saw, stored, yes), other = (await enter(saw, 'A')).id;
        await s.refuses(() => enter(saw, scanned), `S/N ${stored} is already there.`);
        await s.refuses(() => rename(other, scanned), `S/N ${stored} is already there.`);
        // The piece itself can have its other form
        await rename(id, scanned);
        await rename(id, stored);
        const record = await s.out(saw, id);
        await s.back(record);
        await remove(id);
        await s.refuses(() => rename(other, scanned), `S/N ${scanned} belonged to a removed piece of this item. Add it as a new number to bring that piece back.`);
        assert.deepEqual(await enter(saw, scanned), added(id, scanned, 5, 2, { restored: true }));
        assert.deepEqual([serials(saw), s.records(saw)], [[[scanned, scanned, 1], ['A', 'A', 1]], [[record, 1, id, 'back']]]);
        // Another item may have it, and a wrong check digit is another number
        assert.equal((await enter(s.reusable('Drill', 5), stored, yes)).active, 1);
        for (const serial of ['036000291453', '0036000291453']) await enter(saw, serial);
    }
});

books('a new number: trimmed, compared in upper case, written once', async (s) => {
    const { enter, serials, events } = editing(s);
    const drill = s.reusable('Drill', 4, 'DR-1');
    assert.deepEqual(await enter(drill, ' \tFxc \n'), added(1, 'Fxc', 4, 1));
    assert.deepEqual(await enter(drill, 'maß-ä'), added(2, 'maß-ä', 4, 2));
    assert.deepEqual(await enter(drill, 'x'.repeat(100)), added(3, 'x'.repeat(100), 4, 3));
    assert.deepEqual(serials(drill), [['Fxc', 'FXC', 1], ['maß-ä', 'MAß-Ä', 1], ['x'.repeat(100), 'X'.repeat(100), 1]]);
    assert.deepEqual(rows(s.file, 'SELECT LocationId, CreatedAt, LeftStock FROM ItemUnits WHERE Id = 1')[0], { LocationId: null, CreatedAt: NOW_TEXT, LeftStock: 0 });
    assert.deepEqual([s.logs()[0]!['Action'], s.logs()[0]!['EntityId'], s.details()[0], events()], ['UnitAdded', drill, "Added serial number 'Fxc' to 'Drill'", []]);
    // ß has no upper case, so MASS is another number
    assert.deepEqual(await enter(drill, 'MASS-Ä'), added(4, 'MASS-Ä', 4, 4));
    // Another item may have the same number, and its SKU too
    const saw = s.reusable('Saw', 2, 'FXC');
    assert.equal((await enter(saw, 'maß-ä')).id, 5);
    assert.equal((await enter(saw, 'DR-1')).id, 6);
});

books('what is refused, and in which order', async (s) => {
    const { enter, refusesEach } = editing(s);
    const drill = s.reusable('Drill', 1, 'dr-ä'), glue = s.consumable('Glue', 5), kit = s.kit('Case', [[drill, 1]]);
    await refusesEach((serial) => enter(999, serial), NOT_NUMBERS);
    await refusesEach((serial) => enter(drill, serial), NOT_NUMBERS);
    await s.refuses(() => enter(999, 'A'), 'Item not found.');
    for (const item of [glue, kit]) await s.refuses(() => enter(item, 'A'), 'Only reusable items can have serial numbers.');
    await enter(drill, 'Fxc');
    // Before any question, although the quantity is reached
    await refusesEach((serial) => enter(drill, serial, { raise: true, sameOnEvery: true }), [['DR-Ä', 'This is the SKU of the item, not a serial number.'], ['fXC', 'S/N Fxc is already there.']]);
    const pen = s.reusable('Pen', 5, EAN);
    await s.refuses(() => enter(pen, EAN), 'This is the SKU of the item, not a serial number.');
    sql(s.file, 'UPDATE InventoryItems SET Quantity = 2147483647 WHERE Id = ?', pen);
    s.add(pen, 'gone', { RetiredAt: 'x', LeftStock: 1 });
    await s.refuses(() => enter(pen, 'gone', { raise: true }), 'Quantity must be at most 2147483647.');
});

books('the number of a product is asked about once per item', async (s) => {
    const { enter, asks, remove, rename } = editing(s);
    const drill = s.reusable('Drill', 5);
    for (const serial of ['FXCBLTOXZ', '8QR367ABL']) await enter(drill, serial);
    for (const sameOnEvery of [null, false]) await asks(() => enter(drill, EAN, { sameOnEvery, raise: true }), PRODUCT, 'product');
    const { id } = await enter(drill, EAN, { sameOnEvery: true });
    assert.equal((await enter(drill, '96385074')).active, 4);
    // A removed one has been asked about too
    const saw = s.reusable('Saw', 5);
    const first = await enter(saw, EAN, { sameOnEvery: true });
    await remove(first.id);
    await enter(saw, '96385074');
    // Rename asks as well, but not when the piece itself had such a number
    const pump = s.reusable('Pump', 5);
    const { id: plain } = await enter(pump, 'A');
    await asks(() => rename(plain, EAN), PRODUCT, 'product');
    await rename(plain, EAN, true);
    await rename(plain, '036000291452');
    assert.equal(id, 3);
});

books('more numbers than pieces: two questions for one number end when both are answered', async (s) => {
    const { enter, asks, events } = editing(s);
    const drill = s.reusable('Drill', 1);
    await enter(drill, 'A');
    assert.deepEqual(events(), []);
    await asks(() => enter(drill, EAN), PRODUCT, 'product');
    for (const raise of [null, false]) await asks(() => enter(drill, EAN, { sameOnEvery: true, raise }), more(1, 2), 'quantity', 2);
    assert.deepEqual(await enter(drill, EAN, { sameOnEvery: true, raise: true }), added(2, EAN, 2, 2));
    assert.deepEqual([s.counters(drill).quantity, s.details().at(-1), events()], [2, `Added serial number '${EAN}' to 'Drill', quantity is now 2`, [['event', 'item.updated', 2]]]);
    assert.deepEqual(s.messages(), [['event', 'item.updated', { item: { id: drill, name: 'Drill', sku: null, quantity: 2 }, actor: 'alex' }]]);
    // A yes raises only as far as it is needed
    const saw = s.reusable('Saw', 3);
    assert.equal((await enter(saw, 'A', { raise: true })).quantity, 3);
    // More numbers than pieces already, from an older release
    ['B', 'C', 'D', 'E'].forEach((serial) => s.add(saw, serial));
    await asks(() => enter(saw, 'F'), more(3, 6), 'quantity', 6);
    assert.equal((await enter(saw, 'F', { raise: true })).quantity, 6);
});

books('a removed number comes back with its history; the quantity only if the piece had left it, and asked for', async (s) => {
    const { enter, asks, remove, serials, events } = editing(s);
    const drill = s.reusable('Drill', 5), shelf = s.shelf('Shelf B');
    const [a, b, c] = [s.add(drill, 'A', { LocationId: shelf }), s.add(drill, 'B'), s.add(drill, 'C')];
    const record = await s.out(drill, a);
    await s.back(record);
    // Only the number: the piece is one of those without a number, and is there again
    assert.deepEqual(await remove(a), { quantity: 5, active: 2 });
    assert.deepEqual([s.unit(a), s.counts(drill)], [{ LocationId: null, RetiredAt: NOW_TEXT, LeftStock: 0 }, [2, 3, 0]]);
    s.fresh();
    assert.deepEqual(await enter(drill, 'a'), added(a, 'a', 5, 3, { restored: true }));
    assert.deepEqual([s.records(drill), s.unit(a), serials(drill)[0]], [[[record, 1, a, 'back']], { LocationId: null, RetiredAt: null, LeftStock: 0 }, ['a', 'A', 1]]);
    assert.deepEqual([s.logs().map((l) => [l['Action'], l['Details']]), events()], [[['UnitRestored', "Added removed serial number 'a' to 'Drill' again"]], []]);
    // Gone, and written off: beside pieces without a number it would silently be one of them
    assert.deepEqual(await remove(b, true), { quantity: 4, active: 2 });
    const lost = await s.out(drill, c);
    await s.lose(lost);
    await s.writeOff(lost);
    assert.deepEqual([s.unit(b)['LeftStock'], s.unit(c)['LeftStock'], s.counts(drill)], [1, 1, [1, 2, 0]]);
    s.fresh();
    await asks(() => enter(drill, 'B'), again(4), 'back', 4);
    assert.deepEqual(await enter(drill, 'B', { raise: true }), added(b, 'B', 4, 2, { restored: true }));
    await asks(() => enter(drill, 'C'), again(5), 'back', 5);
    assert.deepEqual(await enter(drill, 'C', { raise: false }), added(c, 'C', 4, 3, { restored: true }));
    assert.deepEqual([s.counts(drill), events()], [[3, 1, 0], [['event', 'item.updated', 4]]]);
    assert.deepEqual(s.details(), ["Added removed serial number 'B' to 'Drill' again, quantity is now 4", "Added removed serial number 'C' to 'Drill' again"]);
    assert.deepEqual([s.unit(b)['LeftStock'], s.unit(c)['LeftStock']], [0, 0]);
    // Every piece has a number: the question of the quantity comes first, and one yes is enough
    const saw = s.reusable('Saw', 2), x = s.add(saw, 'X');
    s.add(saw, 'Y');
    await remove(x, true);
    await asks(() => enter(saw, 'X', { raise: false }), more(1, 2), 'quantity', 2);
    assert.equal((await enter(saw, 'X', { raise: true })).quantity, 2);
});

books('a new number while pieces are out without one: whose it may be, and in check where', async (s) => {
    const { enter, remove } = editing(s);
    const drill = s.reusable('Drill', 8);
    const anna = await s.out(drill, null, { by: 'Anna', quantity: 2 }), lost = await s.out(drill, null, { by: 'Kim' });
    await s.lose(lost);
    const kim = await s.out(drill, null, { by: 'Kim' });
    await s.check(drill, 1, kim);
    const held = Number(s.records(drill).at(-1)![0]);
    const { id, outWithout } = await enter(drill, 'A');
    const forAnna = { recordId: anna, holder: 'Anna', quantity: 2, check: false }, inCheck = { recordId: held, holder: 'Returns', quantity: 1, check: true };
    assert.deepEqual(outWithout, [forAnna, inCheck]);
    // Each of them can be linked, and is no longer offered then
    const linked = await s.link(held, id);
    assert.deepEqual((await enter(drill, 'B')).outWithout, [forAnna]);
    // Back since Anna took hers, so it is none of them, also when its number was away in between
    await s.back(linked);
    await remove(id);
    assert.deepEqual([(await enter(drill, 'A')).outWithout, s.records(drill).filter((r) => r[3] === 'out')], [[], [[anna, 2, null, 'out']]]);
});

books('taken by SKU while the number was away: the piece may be out', async (s) => {
    const { enter, remove } = editing(s);
    const drill = s.reusable('Drill', 3);
    const a = s.add(drill, 'A');
    const maybe = (): boolean => s.read((db) => maybeOut(db, unitById(db, a)!));
    await s.back(await s.out(drill, a));
    sql(s.file, "UPDATE CheckoutRecords SET CheckedOutAt = '2026-12-01 08:00:00', CheckedInAt = '2026-12-02 08:00:00'");
    await remove(a);
    const record = await s.out(drill, null, { by: 'Anna' });
    sql(s.file, "UPDATE CheckoutRecords SET CheckedOutAt = '2026-12-03 08:00:00' WHERE Id = ?", record);
    assert.deepEqual((await enter(drill, 'A')).outWithout.map((r) => r.holder), ['Anna']);
    assert.equal(maybe(), true);
    await s.back(record, a);
    assert.equal(maybe(), false);
});

books('a lost record from before a loan began, linked to its piece: the piece is lost and not among those that are out', async (s) => {
    const { enter } = editing(s);
    const drill = s.reusable('Drill', 5);
    const lost = await s.out(drill, null, { by: 'Kim' });
    await s.lose(lost);
    sql(s.file, "UPDATE CheckoutRecords SET CheckedOutAt = '2026-12-02 08:00:00', CheckedInAt = '2026-12-03 08:00:00' WHERE Id = ?", lost);
    const anna = await s.out(drill, null, { by: 'Anna' });
    sql(s.file, "UPDATE CheckoutRecords SET CheckedOutAt = '2026-12-04 08:00:00' WHERE Id = ?", anna);
    const { id } = await enter(drill, 'A');
    const shown = (): unknown[] => {
        const { state, maybeOut } = s.read((db) => unitJson(db, itemById(db, drill)!, id)) as unknown as { state: string; maybeOut: boolean };
        return [state, maybeOut];
    };
    assert.deepEqual(shown(), ['free', true]);
    await s.link(lost, id);
    assert.deepEqual(shown(), ['lost', false]);
    // Kim has it again
    await s.found(lost);
    assert.deepEqual(shown(), ['out', false]);
});

books('another number: the Id, the quantity, the shelf and every record stay, and the history shows the new one', async (s) => {
    const { enter, rename, remove, serials, refusesEach, events } = editing(s);
    const drill = s.reusable('Drill', 4, 'DR-1'), shelf = s.shelf('Shelf B');
    const a = s.add(drill, 'FXC', { LocationId: shelf }), b = s.add(drill, 'B');
    await s.back(await s.out(drill, a));
    const record = await s.out(drill, a), before = JSON.stringify([s.recordsOf(drill), s.item(drill), s.unit(a)]);
    s.fresh();
    // Also while it is out
    assert.deepEqual(await rename(a, ' FXD '), { id: a, serialNumber: 'FXD' });
    assert.equal(JSON.stringify([s.recordsOf(drill), s.item(drill), s.unit(a)]), before);
    assert.deepEqual([s.logs().map((l) => [l['Action'], l['Details']]), events()], [[['UnitRenamed', "Changed serial number 'FXC' of 'Drill' to 'FXD'"]], []]);
    const shown = s.read((db) => unitJson(db, itemById(db, drill)!, a)) as unknown as { record: { id: number; unit: object }; history: { unit: object }[] };
    assert.deepEqual([shown.record.id, shown.record.unit, shown.history.map((r) => r.unit)], [record, { id: a, serialNumber: 'FXD' }, [{ id: a, serialNumber: 'FXD' }]]);
    // Only the case, and nothing at all
    await rename(a, 'fxd');
    assert.deepEqual(serials(drill)[0], ['fxd', 'FXD', 1]);
    await rename(a, 'fxd');
    assert.equal(s.logs().length, 2);
    await remove(b);
    await refusesEach((serial) => rename(a, serial), [...NOT_NUMBERS, ['dr-1', 'This is the SKU of the item, not a serial number.'],
        ['b', 'S/N b belonged to a removed piece of this item. Add it as a new number to bring that piece back.']]);
    const c = (await enter(drill, 'C')).id;
    await s.refuses(() => rename(c, 'FXD'), 'S/N fxd is already there.');
    await s.refuses(() => rename(b, 'D'), 'S/N B was removed from this item.');
    await s.refuses(() => rename(999, 'D'), 'This serial number no longer exists.');
    // The old number is free again
    assert.equal((await enter(drill, 'FXC')).restored, false);
});

books('removed: only the number, or with the piece; refused while it is not on the shelf', async (s) => {
    const { remove, events } = editing(s);
    const drill = s.reusable('Drill', 6);
    const [a, b, c, d, e] = ['A', 'B', 'C', 'D', 'E'].map((serial) => s.add(drill, serial)) as [number, number, number, number, number];
    const record = await s.out(drill, a);
    await s.lose(await s.out(drill, b));
    await s.check(drill, 1, await s.out(drill, c));
    s.fresh();
    for (const [id, serial] of [[a, 'A'], [b, 'B'], [c, 'C']] as const)
        for (const gone of [false, true]) await s.refuses(() => remove(id, gone), `S/N ${serial} cannot be removed: it is not in stock.`);
    assert.deepEqual(await remove(d), { quantity: 6, active: 4 });
    assert.deepEqual(await remove(e, true), { quantity: 5, active: 3 });
    assert.deepEqual(s.logs().map((l) => [l['Action'], l['Details']]), [['UnitRemoved', "Removed serial number 'D' from 'Drill'"],
        ['UnitRemoved', "Removed serial number 'E' from 'Drill', the piece is gone, quantity is now 5"]]);
    assert.deepEqual([s.counts(drill), events()], [[3, 2, 0], [['event', 'item.updated', 5]]]);
    await s.refuses(() => remove(d), 'S/N D was removed from this item.');
    await s.refuses(() => remove(999), 'This serial number no longer exists.');
    // Back, and removed after all: the history stays
    await s.back(record);
    assert.deepEqual([await remove(a, true), s.records(drill)[0]], [{ quantity: 4, active: 2 }, [record, 1, a, 'back']]);
});

books('removed while nothing is available: refused, unless there are more numbers than pieces', async (s) => {
    const { remove } = editing(s);
    const nothing = (serial: string): string => `S/N ${serial} cannot be removed: nothing of this item is available.`;
    const drill = s.reusable('Drill', 1), saw = s.reusable('Saw', 2);
    const a = s.add(drill, 'A'), x = s.add(saw, 'X');
    const kit = s.kit('Case', [[drill, 1]]);
    await s.book((c) => checkOutKit(c, { kitId: kit, quantity: 1, checkedOutBy: 'Bea', clientId: null, notes: null, allowPartialFallback: false, jobNumber: null }));
    await s.book((c) => sendOut(c, { itemId: saw, quantity: 2, vendorId: null, notes: null }));
    for (const gone of [false, true]) {
        await s.refuses(() => remove(a, gone), nothing('A'));
        await s.refuses(() => remove(x, gone), nothing('X'));
    }
    // An older release wrote off a piece by count
    s.add(drill, 'B');
    await s.refuses(() => remove(a, true), nothing('A'));
    assert.deepEqual(await remove(a), { quantity: 1, active: 1 });
});

books('pieces an older release left on a consumable are neither renamed nor removed', async (s) => {
    const { rename, remove } = editing(s);
    const glue = s.reusable('Glue', 2), a = s.add(glue, 'A');
    sql(s.file, 'UPDATE InventoryItems SET ItemType = ? WHERE Id = ?', CONSUMABLE, glue);
    for (const booking of [() => rename(a, 'B'), () => remove(a)]) await s.refuses(booking, 'Only reusable items can have serial numbers.');
});

books('entered several times at once and linked to the loan it is on', async (s) => {
    const { enter } = editing(s);
    const saw = s.reusable('Saw', 5);
    const answers = await Promise.allSettled(['A', 'a', 'A'].map((serial) => enter(saw, serial)));
    assert.deepEqual(answers.map((r) => (r.status === 'rejected' ? (r.reason as Error).message : 'added')).sort(), ['S/N A is already there.', 'S/N A is already there.', 'added']);
    const drill = s.reusable('Drill', 1);
    const record = await s.out(drill, null, { by: 'Anna' });
    const { id, outWithout } = await enter(drill, 'A');
    assert.equal(await s.link(outWithout[0]!.recordId, id), record);
    assert.deepEqual([s.records(drill), s.counts(drill)], [[[record, 1, id, 'out']], [1, 0, 0]]);
    await s.back(record);
});
