// The additional number of a piece (#457, src/stock/asset-number.ts): the rules of its text, that there is each only once and whose it
// is when a piece is gone or only lost its serial number, what the activity log says, and that nothing else of the stock changes.
// At the end of each test the counters are those of the records and no row points at one that is gone.
import assert from 'node:assert/strict';
import { setAssetNumber } from '../src/stock/asset-number.ts';
import { deleteItem } from '../src/stock/item-delete.ts';
import { addSerial, removeSerial, renameSerial } from '../src/stock/unit-edit.ts';
import { rows, sql } from './stock-helpers.ts';
import { books, type Pieces } from './unit-helpers.ts';

const KEY = 'module.asset-number.enabled';
const turn = (s: Pieces, on: boolean): void => {
    sql(s.file, 'DELETE FROM AppSettings WHERE Key = ?', KEY);
    sql(s.file, "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, '2026-01-01 00:00:00')", KEY, String(on));
};
function numbering(s: Pieces) {
    turn(s, true);
    return {
        set: (id: number, number: string | null) => s.book((c) => setAssetNumber(c, { id, number })),
        numbers: (): unknown[] => rows(s.file, 'SELECT Id, AssetNumber, AssetKey FROM ItemUnits WHERE AssetKey IS NOT NULL OR AssetNumber IS NOT NULL ORDER BY Id').map((r) => [r['Id'], r['AssetNumber'], r['AssetKey']]),
        said: (): unknown[] => s.logs().map((l) => [l['Action'], l['EntityId'], l['Details']]),
    };
}

books('entered, changed and cleared: kept as typed, compared without case, each with its line in the log; no message to anybody', async (s) => {
    const { set, numbers, said } = numbering(s), drill = s.reusable('Drill', 3), a = s.add(drill, 'A-1');
    const before = [s.counters(drill), s.item(drill)['UpdatedAt']];
    assert.deepEqual(await set(a, '  Inv-7 ä '), { id: a, assetNumber: 'Inv-7 ä' });
    assert.deepEqual(numbers(), [[a, 'Inv-7 ä', 'INV-7 Ä']]);
    // The same again says nothing; another case of it is a change of its own piece
    await set(a, 'Inv-7 ä');
    await set(a, 'INV-7 Ä');
    await set(a, 'INV-8');
    for (const none of ['', '  ', null]) assert.deepEqual(await set(a, none), { id: a, assetNumber: null });
    assert.deepEqual(numbers(), []);
    assert.deepEqual(said(), [
        "Added additional number 'Inv-7 ä' to 'Drill (S/N A-1)'", "Changed additional number 'Inv-7 ä' of 'Drill (S/N A-1)' to 'INV-7 Ä'",
        "Changed additional number 'INV-7 Ä' of 'Drill (S/N A-1)' to 'INV-8'", "Removed additional number 'INV-8' from 'Drill (S/N A-1)'",
    ].map((text) => ['AssetNumberChanged', drill, text]));
    assert.deepEqual([[s.counters(drill), s.item(drill)['UpdatedAt']], s.messages()], [before, []]);
});

books('the rules of the text are those of a serial number, and no text speaks of one', async (s) => {
    const { set, numbers } = numbering(s), a = s.add(s.reusable('Drill', 3), 'A-1');
    await s.refuses(() => set(a, 'x'.repeat(101)), 'The number can have at most 100 characters.');
    await s.refuses(() => set(a, 'A;B'), 'The number cannot contain a semicolon.');
    for (const odd of ['A\nB', 'A\tB', 'A\u0000B', 'A\u001dB', 'A\u0085B', 'A\u2028B', 'A\u200bB', '\ufeffA\u200b', 'A\u00adB', '\u202eA', 'A\u200dB', 'A\ufe0f', 'A\u3164', 'A\ud800'])
        await s.refuses(() => set(a, odd), 'The number contains characters that cannot be printed.');
    // A product number is one like any other: nobody asks
    for (const right of ['x'.repeat(100), '4042448563446', '<b>&"\'', '0', 'null']) {
        await set(a, right);
        assert.deepEqual((numbers()[0] as unknown[])[1], right);
    }
});

books('each number once: refused while a piece has it, and one that left the stock keeps it', async (s) => {
    const { set, numbers } = numbering(s), drill = s.reusable('Drill', 3), saw = s.reusable('Saw', 3);
    const a = s.add(drill, 'A-1'), b = s.add(drill, 'B-1'), c = s.add(saw, 'C-1');
    await set(a, 'INV-1');
    for (const other of [b, c]) await s.refuses(() => set(other, ' inv-1'), 'INV-1 is already the number of Drill (S/N A-1).');
    // It is not a serial number and no SKU: neither stands in its way, nor does it in theirs
    await set(b, 'A-1');
    await s.book((k) => renameSerial(k, { id: c, serialNumber: 'INV-1' }));
    await s.book((k) => removeSerial(k, a, true));
    await s.refuses(() => set(c, 'INV-1'), 'INV-1 is already the number of Drill (S/N A-1), which has left the stock.');
    // The number of a piece that is gone cannot be changed, as it is no piece of the stock
    await assert.rejects(set(a, 'INV-9'));
    assert.deepEqual(numbers(), [[a, 'INV-1', 'INV-1'], [b, 'A-1', 'A-1']]);
    // It comes back with it
    await s.book((k) => addSerial(k, { itemId: drill, serialNumber: 'A-1', raise: true }));
    await s.refuses(() => set(c, 'INV-1'), 'INV-1 is already the number of Drill (S/N A-1).');
});

books('a piece whose serial number was only removed gives its number up, in the same booking and with a line; without that it comes back with it', async (s) => {
    const { set, numbers, said } = numbering(s), drill = s.reusable('Drill', 3), saw = s.reusable('Saw', 3), a = s.add(drill, 'A-1'), b = s.add(drill, 'B-1'), c = s.add(saw, 'C-1');
    await set(a, 'INV-1');
    await set(b, 'INV-2');
    for (const id of [a, b]) await s.book((k) => removeSerial(k, id, false));
    assert.equal(numbers().length, 2, 'a removed serial number leaves the other one');
    await s.fresh();
    await set(c, 'inv-1');
    assert.deepEqual([numbers(), said()], [[[b, 'INV-2', 'INV-2'], [c, 'inv-1', 'INV-1']],
        [['AssetNumberChanged', drill, "Removed additional number 'INV-1' from 'Drill (S/N A-1)'"], ['AssetNumberChanged', saw, "Added additional number 'inv-1' to 'Saw (S/N C-1)'"]]]);
    for (const serialNumber of ['A-1', 'B-1']) await s.book((k) => addSerial(k, { itemId: drill, serialNumber }));
    assert.deepEqual(numbers(), [[b, 'INV-2', 'INV-2'], [c, 'inv-1', 'INV-1']], 'the one that was given away is not back');
});

books('two at the same moment: one gets the number, the other one is told whose it is', async (s) => {
    const { set, numbers } = numbering(s), drill = s.reusable('Drill', 3), a = s.add(drill, 'A-1'), b = s.add(drill, 'B-1');
    const done = await Promise.allSettled([set(a, 'INV-1'), set(b, 'inv-1')]);
    assert.deepEqual(done.map(({ status }) => status).sort(), ['fulfilled', 'rejected']);
    assert.match(String((done.find(({ status }) => status === 'rejected') as PromiseRejectedResult).reason), /INV-1 is already the number of Drill \(S\/N [AB]-1\)\./i);
    assert.equal(numbers().length, 1);
});

books('no such piece, and the module off: refused, and the numbers stay; those of a deleted item are free', async (s) => {
    const { set, numbers } = numbering(s), drill = s.reusable('Drill', 3), a = s.add(drill, 'A-1'), old = s.reusable('Old', 1), orphan = s.add(old, 'O-1');
    await set(a, 'INV-1');
    await set(orphan, 'INV-2');
    await assert.rejects(set(999, 'INV-3'));
    turn(s, false);
    for (const number of ['INV-3', '', 'x'.repeat(101)]) await s.refuses(() => set(a, number), 'The Additional Number module is disabled.');
    assert.equal(numbers().length, 2);
    turn(s, true);
    // The item is deleted with its pieces, and their numbers are free
    await s.book((k) => deleteItem(k, old));
    await set(a, 'INV-2');
    assert.deepEqual(numbers(), [[a, 'INV-2', 'INV-2']]);
});

books('only a piece of a reusable item gets one, and a number of a piece whose item is gone is free', async (s) => {
    const { set, numbers, said } = numbering(s), drill = s.reusable('Drill', 3), a = s.add(drill, 'A-1'), old = s.reusable('Old', 1), left = s.add(old, 'O-1');
    await set(left, 'INV-1');
    // An older release could leave a piece on an item of another type: no list or scan shows it
    sql(s.file, 'UPDATE InventoryItems SET ItemType = 0 WHERE Id = ?', old);
    for (const number of ['INV-2', 'INV-1', '']) await s.refuses(() => set(left, number), 'Only reusable items can have serial numbers.');
    await s.refuses(() => set(a, 'INV-1'), 'INV-1 is already the number of Old (S/N O-1).');
    // Or one without its item: nothing to name, in a refusal or in the log
    sql(s.file, 'DELETE FROM InventoryItems WHERE Id = ?', old);
    assert.deepEqual(numbers(), [[left, 'INV-1', 'INV-1']]);
    await s.fresh();
    await set(a, 'inv-1');
    assert.deepEqual([numbers(), said()], [[[a, 'inv-1', 'INV-1']], [['AssetNumberChanged', drill, "Added additional number 'inv-1' to 'Drill (S/N A-1)'"]]]);
    sql(s.file, 'DELETE FROM ItemUnits WHERE Id = ?', left);
});

books('a removed serial number that is entered again: the answer has the number its piece kept, while the module is on', async (s) => {
    const { set } = numbering(s), drill = s.reusable('Drill', 3), a = s.add(drill, 'A-1');
    const again = async (serialNumber: string): Promise<unknown[]> => { const { id, restored, ...more } = await s.book((k) => addSerial(k, { itemId: drill, serialNumber })); return [id, restored, 'assetNumber' in more ? more.assetNumber : 'none']; };
    await set(a, 'INV-1');
    await s.book((k) => removeSerial(k, a, false));
    assert.deepEqual([await again('A-1'), (await again('B-1')).slice(1)], [[a, true, 'INV-1'], [false, null]]);
    turn(s, false);
    await s.book((k) => removeSerial(k, a, false));
    assert.deepEqual([await again('A-1'), (await again('C-1')).slice(1)], [[a, true, 'none'], [false, 'none']]);
});
