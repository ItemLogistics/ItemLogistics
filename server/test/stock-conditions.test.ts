// The conditions of pieces with a serial number (#455): the list of an admin or a manager (stock/conditions.ts), what a piece gets
// (stock/unit-condition.ts), the log and the history of both, and that nothing but a person changes a condition: no booking of the piece does,
// and no booking asks for it. The routes and what they answer: conditions.test.ts. The tables and the way back: db-conditions.test.ts.
import assert from 'node:assert/strict';
import { apiDate } from '../src/lib/answers.ts';
import { addCondition, conditions, deleteCondition, editCondition, itemsWithCondition, piecesByCondition } from '../src/stock/conditions.ts';
import { reopen } from '../src/stock/reopen.ts';
import { setCondition } from '../src/stock/unit-condition.ts';
import { addSerial, removeSerial, renameSerial } from '../src/stock/unit-edit.ts';
import { unitById } from '../src/stock/units.ts';
import { installs, type Machines } from './machine-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { rows, sql } from './stock-helpers.ts';
import { books, type Pieces } from './unit-helpers.ts';

const add = (s: Pieces, name: string | null): Promise<string> => s.book((c) => addCondition(c, name));
const set = (s: Pieces, id: number, conditionId: number | null) => s.book((c) => setCondition(c, { id, conditionId }));
const names = (s: Pieces): string[] => s.read(conditions).map((c) => c.name);
const idOf = (s: Pieces, name: string): number => s.read(conditions).find((c) => c.name === name)!.id;
const has = (s: Pieces, unit: number): string | null => s.read((db) => unitById(db, unit))!.condition?.name ?? null;

books('the list: a name of its own whatever the case, as long as that of a tag, and renamed or deleted with what the pieces have', async (s) => {
    assert.equal(await add(s, '  Test device '), 'Test device');
    for (const name of ['Broken', '=1+1', 'Nr; "x"', '<b>', 'Äußerlich']) await add(s, name);
    assert.deepEqual(names(s).toSorted(), ['<b>', '=1+1', 'Broken', 'Nr; "x"', 'Test device', 'Äußerlich'].toSorted());
    const saw = s.drill('Saw', 3), a = s.add(saw, 'A'), b = s.add(saw, 'B'), old = s.add(saw, 'OLD'), broken = idOf(s, 'Broken');
    for (const unit of [a, b, old]) await set(s, unit, broken);
    sql(s.file, "UPDATE ItemUnits SET RetiredAt = '2026-12-01 08:00:00' WHERE Id = ?", old);
    assert.deepEqual([...s.read(piecesByCondition)], [[broken, { active: 2, retired: 1 }]], 'a removed piece is counted apart: the question before deleting names both');
    // What an older release left on a consumable is on no page, so it is not counted, nor is its item listed
    const screws = s.consumable('Screws', 5);
    s.add(screws, 'S-1', { ConditionId: broken });
    assert.deepEqual([...s.read(piecesByCondition)], [[broken, { active: 2, retired: 1 }]]);
    assert.deepEqual([...await s.access.readPaged(itemsWithCondition)], [saw]);
    s.fresh();
    for (const [name, text] of [[null, 'Condition name is required.'], [' ', 'Condition name is required.'], ['broken', "A condition named 'broken' already exists."], ['äUSSERLICH', null], ['ÄUßERLICH', "A condition named 'ÄUßERLICH' already exists."]] as const)
        if (text !== null) await s.refuses(() => add(s, name), text);
    await s.refuses(() => s.book((c) => editCondition(c, broken, 'TEST DEVICE')), "A condition named 'TEST DEVICE' already exists.");
    await s.refuses(() => s.book((c) => editCondition(c, 999, 'New')), 'This condition no longer exists.');
    await s.refuses(() => s.book((c) => deleteCondition(c, 999)), 'This condition no longer exists.');
    // Its own name in another case is no other one
    await s.book((c) => editCondition(c, broken, 'BROKEN'));
    assert.deepEqual([has(s, a), names(s).includes('Broken')], ['BROKEN', false]);
    const before = rows(s.file, 'SELECT * FROM ItemUnits ORDER BY Id').map(({ ConditionId: _, ...row }) => row), item = s.item(saw), records = s.records(saw);
    await s.book((c) => deleteCondition(c, broken));
    assert.deepEqual([a, b, old].map((unit) => has(s, unit)), [null, null, null], 'also the one that was removed');
    assert.equal(s.read(piecesByCondition).size, 0);
    assert.deepEqual([rows(s.file, 'SELECT * FROM ItemUnits ORDER BY Id').map(({ ConditionId: _, ...row }) => row), s.item(saw), s.records(saw)], [before, item, records], 'nothing else about them changes');
    assert.equal(rows(s.file, 'SELECT count(*) AS n FROM ItemUnits WHERE ConditionId IS NOT NULL')[0]!['n'], 0);
    assert.deepEqual([...await s.access.readPaged(itemsWithCondition)], []);
});

books('at a piece: set, changed and cleared, each said once with the old and the new name; the same once more says nothing', async (s) => {
    await add(s, 'Broken');
    await add(s, 'Test device');
    const drill = s.drill('Drill', 3), a = s.add(drill, 'A'), [broken, test] = [idOf(s, 'Broken'), idOf(s, 'Test device')];
    s.fresh();
    const updated = s.item(drill)['UpdatedAt'];
    assert.deepEqual(await set(s, a, broken), { id: a, condition: { id: broken, name: 'Broken', color: null } });
    await set(s, a, broken);
    assert.deepEqual((await set(s, a, test)).condition?.name, 'Test device');
    assert.deepEqual(await set(s, a, null), { id: a, condition: null });
    await set(s, a, null);
    assert.deepEqual(s.logs().map((l) => [l['Action'], l['Details']]), [
        ['ConditionChanged', "Added condition 'Broken' to 'Drill (S/N A)'"], ['ConditionChanged', "Changed condition 'Broken' of 'Drill (S/N A)' to 'Test device'"],
        ['ConditionChanged', "Removed condition 'Test device' from 'Drill (S/N A)'"],
    ]);
    assert.deepEqual([s.messages(), s.item(drill)['UpdatedAt']], [[], updated], 'no webhook and no push');
    // One that is not there, a piece that is not, and one that is removed
    for (const id of [0, 999]) await s.refuses(() => set(s, a, id), 'This condition no longer exists.');
    await s.refuses(() => set(s, 999, broken), 'This serial number no longer exists.');
    const old = s.add(drill, 'OLD', { RetiredAt: '2026-12-01 08:00:00' });
    await assert.rejects(set(s, old, broken));
    assert.equal(has(s, old), null);
    // A piece an older release left on a consumable has none
    const screws = s.consumable('Screws', 5), left = s.add(screws, 'S-1');
    await assert.rejects(set(s, left, broken));
    // An Id that leads nowhere counts as none
    sql(s.file, 'UPDATE ItemUnits SET ConditionId = 999 WHERE Id = ?', a);
    assert.equal(has(s, a), null);
    assert.deepEqual([...await s.access.readPaged(itemsWithCondition)], []);
    s.fresh();
    await set(s, a, test);
    assert.deepEqual(s.details(), ["Added condition 'Test device' to 'Drill (S/N A)'"]);
});

installs('it stays through every booking of the piece, and no booking is refused or asks because of it', async (s) => {
    await add(s, 'Broken');
    const drill = s.drill('Drill', 3), shelf = s.shelf('Shelf B'), a = s.add(drill, 'A'), other = s.add(drill, 'B'), broken = idOf(s, 'Broken');
    await set(s, a, broken);
    const free = s.counters(drill);
    s.fresh();
    const stays = (what: string): void => assert.deepEqual([has(s, a), has(s, other)], ['Broken', null], what);
    const one = (more = {}): Parameters<Machines['move']>[0] => list([row(drill, 1, { unitId: a })], more);
    const record = (): number => Number(s.recordsOf(drill).at(-1)!['Id']);

    await s.out(drill, a, { by: 'Bob' });
    stays('handed out');
    const { record: returned } = await s.back(record());
    stays('back');
    await s.book((c) => reopen(c, { recordId: returned.id, checkedInAt: apiDate(returned.checkedInAt!), notes: null }));
    stays('the return undone');
    await s.back(record());
    await s.move(one({ to: 'Kim' }));
    stays('handed out in a list');
    await s.move(one({ locationId: s.returns }));
    stays('put into check');
    await s.move(one({ locationId: shelf }));
    stays('released onto a shelf');
    await s.place(drill, a, shelf);
    stays('moved');
    await s.into(s.laptop.ref, [row(drill, 1, { unitId: a })]);
    stays('installed');
    await s.back(record());
    stays('taken out');
    await s.lose(await s.out(drill, a, { by: 'Bob' }));
    stays('lost');
    await s.found(record());
    await s.back(record());
    stays('found');
    assert.deepEqual(s.counters(drill), free);
    // While it is out, in check and lost it can be set, too
    const states: string[] = [];
    for (const [state, go] of [['out', () => s.out(drill, a, { by: 'Bob' })], ['check', () => s.move(one({ locationId: s.returns }))], ['lost', () => s.lose(record())]] as const) {
        await go();
        await set(s, a, null);
        await set(s, a, broken);
        states.push(state);
        stays(state);
    }
    await s.found(record());
    await s.back(record());
    await s.book((c) => renameSerial(c, { id: a, serialNumber: 'A-2' }));
    stays('renamed');
    await s.book((c) => removeSerial(c, a, true));
    assert.equal(has(s, a), 'Broken', 'a piece that left the stock keeps it');
    const again = await s.book((c) => addSerial(c, { itemId: drill, serialNumber: 'a-2', raise: true }));
    assert.deepEqual([again.id, again.restored, (again.condition as { name: string }).name], [a, true, 'Broken'], 'and it comes back with it');
    await s.lose(await s.out(drill, a, { by: 'Bob' }));
    await s.writeOff(record());
    assert.equal(has(s, a), 'Broken', 'written off');
    assert.equal(states.length, 3);
    assert.ok(s.messages().every((message) => !JSON.stringify(message).toLowerCase().includes('condition')), 'no message says it');
});
