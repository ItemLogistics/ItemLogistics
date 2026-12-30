// One decision about something in check (#462, stock/review.ts), on both databases (any-db.ts): what each of them writes and leaves alone, with
// pieces with a number, some of a group and machines with parts inside, what is refused and writes nothing, two people at once, and the same request again.
import assert from 'node:assert/strict';
import { reopen } from '../src/stock/reopen.ts';
import { setCondition } from '../src/stock/unit-condition.ts';
import { unitById } from '../src/stock/units.ts';
import { groupsOf, installs } from './machine-helpers.ts';
import { withOrdersOf } from './order-helpers.ts';
import { later, reviews, type Reviews, type Waiting } from './review-helpers.ts';
import { rows, sql } from './stock-helpers.ts';

const GONE = 'No longer in check.', CHANGED = 'This entry was changed in the meantime. Open it again.', OLD = 'This page is out of date. Reload it and try again.';
const nothing = 'Choose a condition or a check place, or write a note.';
const conditionOf = (s: Reviews, unit: number): string | null => s.read((db) => unitById(db, unit))!.condition?.name ?? null;
const actions = (s: Reviews): string[] => s.logs().map((l) => String(l['Action']));

/** A piece A of an item in check, with a condition, and two check places. */
async function one(s: Reviews) {
    const drill = s.drill('Drill', 9), a = s.add(drill, 'A'), bench = s.at('Bench'), broken = await s.condition('Broken', s.returns);
    await s.hold(drill, 1, { unit: a });
    return { drill, a, bench, broken, entry: (): Waiting => s.one(drill) };
}

installs('OK: back in stock at its usual place, the condition and the note stay, and the answer is that of a return', async (fixture) => {
    const s = reviews(fixture), { drill, a, broken } = await one(s);
    await s.give(a, broken);
    s.note(s.one(drill).recordId, 'Dropped');
    s.fresh();
    const said = await s.decide(s.one(drill)) as Record<string, unknown>;
    assert.deepEqual([said['itemName'], said['quantity'], said['checkedInAt'], said['notes'], (said['unit'] as { serialNumber: string }).serialNumber], ['Drill', 1, '2026-12-15T12:00:00.000Z', 'Dropped', 'A']);
    assert.deepEqual([s.all(drill).total, s.available(drill), conditionOf(s, a), actions(s)], [0, 9, 'Broken', ['CheckDone']]);
    // It can be undone like any other release
    await s.book((c) => reopen(c, { recordId: Number(said['id']), checkedInAt: String(said['checkedInAt']), notes: 'Dropped' }));
    assert.deepEqual([s.one(drill).unit!.serialNumber, s.available(drill)], ['A', 8]);
});

installs('OK without the condition: both in one booking', async (fixture) => {
    const s = reviews(fixture), { drill, a, broken, entry } = await one(s);
    await s.give(a, broken);
    s.fresh();
    await s.decide(entry(), { removeCondition: true });
    assert.deepEqual([s.available(drill), conditionOf(s, a), actions(s).toSorted()], [9, null, ['CheckDone', 'ConditionChanged']]);
});

installs('Not OK: in check and never available, wherever its condition is kept', async (fixture) => {
    const s = reviews(fixture), { drill, a, bench, broken, entry } = await one(s), shelf = s.shelf('Shelf B'), gone = s.at('Gone');
    const [loan, device, old] = [await s.condition('Loan only', shelf), await s.condition('Test device'), await s.condition('Old', gone)];
    await s.drop(gone);
    const since = entry().since, record = entry().recordId;
    for (const [condition, name] of [[broken, 'Broken'], [loan, 'Loan only'], [device, 'Test device'], [old, 'Old']] as const) {
        const said = await s.decide(entry(), { result: 'bad', conditionId: condition });
        assert.deepEqual(said, { recordId: record, place: { id: s.returns, name: 'Returns' }, condition: { id: condition, name, color: null }, notes: null }, name);
        assert.deepEqual([entry().place!.name, entry().since, entry().recordId, conditionOf(s, a), s.available(drill)], ['Returns', since, record, name, 8], name);
    }
    // A shelf is no place for it
    const all = entry();
    await s.refuses(() => s.decide(all, { result: 'bad', locationId: shelf }), "'Shelf B' is no longer a check place. Scan its label again.");
    await s.refuses(() => s.decide(all, { result: 'bad', locationId: 999 }), 'This location no longer exists.');
    // The place it is at moves nothing; another one does, and it is the same record since the same time
    s.fresh();
    await s.decide(entry(), { result: 'bad', locationId: s.returns });
    assert.deepEqual(actions(s), []);
    const moved = await s.decide(entry(), { result: 'bad', locationId: bench, notes: ' Fan is loud ' }) as { notes: string; recordId: number };
    assert.deepEqual([moved.notes, moved.recordId, entry().place!.name, entry().since, actions(s)], ['Fan is loud', record, 'Bench', since, ['CheckStart']]);
    // The condition is taken away, and it stays
    const cleared = await s.decide(entry(), { result: 'bad', removeCondition: true }) as { condition: unknown };
    assert.deepEqual([cleared.condition, conditionOf(s, a), s.available(drill), entry().place!.name], [null, null, 8, 'Bench']);
});

installs('a note comes below what is there, and never in place of it; as long as it may be', async (fixture) => {
    const s = reviews(fixture), { entry } = await one(s);
    await s.decide(entry(), { result: 'bad', notes: 'First' });
    await s.decide(entry(), { result: 'bad', notes: 'Second' });
    assert.equal(entry().notes, 'First\nSecond');
    const now = entry();
    await s.refuses(() => s.decide(now, { result: 'bad', notes: 'x'.repeat(501) }), 'The notes can have at most 500 characters.');
    // 1499, a line break and 500 are just what fits
    s.note(now.recordId, 'y'.repeat(1_500));
    const more = entry();
    await s.refuses(() => s.decide(more, { result: 'bad', notes: 'x'.repeat(500) }), 'The notes can have at most 2000 characters.');
    s.note(now.recordId, 'y'.repeat(1_499));
    await s.decide(entry(), { result: 'bad', notes: 'x'.repeat(500) });
    assert.equal(entry().notes!.length, 2_000);
});

installs('3 of 8 across two records: as many as were said go, and the rest stays', async (fixture) => {
    const s = reviews(fixture), drill = s.drill('Drill', 20), bench = s.at('Bench');
    const fill = async (item: number): Promise<void> => {
        await s.hold(item, 2);
        const kim = await s.out(item, null, { by: 'Kim', quantity: 6 });
        await s.hold(item, 6, { record: kim, minutes: 5 });
    };
    await fill(drill);
    assert.deepEqual([s.one(drill).quantity, s.inCheck(drill)], [8, [[2, 'Returns', null], [6, 'Returns', null]]]);
    const three = await s.decide(s.one(drill), { quantity: 3 }) as Record<string, unknown>;
    assert.deepEqual([three['quantity'], s.one(drill).quantity, s.available(drill), s.inCheck(drill)], [3, 5, 15, [[5, 'Returns', null]]]);
    // One record ended and another was split for it: undone, all three are in check again
    await s.book((c) => reopen(c, { recordId: Number(three['id']), checkedInAt: String(three['checkedInAt']), notes: three['notes'] as string | null }));
    assert.deepEqual([s.one(drill).quantity, s.available(drill), s.one(drill).place!.name], [8, 12, 'Returns']);
    // Only what was released with it: not what was released before or after
    const [first, second] = [await s.decide(s.one(drill), { quantity: 2 }, later(1)) as Record<string, unknown>, await s.decide(s.one(drill), { quantity: 4 }, later(2)) as Record<string, unknown>];
    assert.equal(s.one(drill).quantity, 2);
    await s.book((c) => reopen(c, { recordId: Number(first['id']), checkedInAt: String(first['checkedInAt']), notes: null }), later(3));
    assert.deepEqual([second['quantity'], s.one(drill).quantity, s.available(drill)], [4, 4, 16]);

    const saw = s.drill('Saw', 20);
    await fill(saw);
    const said = await s.decide(s.one(saw), { result: 'bad', quantity: 3, locationId: bench, notes: 'Blunt' }) as { place: unknown; notes: string };
    assert.deepEqual([said.place, said.notes], [{ id: bench, name: 'Bench' }, 'Blunt']);
    assert.deepEqual([s.available(saw), s.inCheck(saw)], [12, [[2, 'Bench', 'Blunt'], [5, 'Returns', null], [1, 'Bench', null]]]);
    // Without a move it goes to the oldest of the group, whatever number was said
    const back = s.all(saw).entries.find((e) => e.place!.name === 'Returns')!;
    await s.decide(back, { result: 'bad', quantity: 1, notes: 'Look again' });
    assert.deepEqual(s.inCheck(saw)[1], [5, 'Returns', 'Look again']);
    // More than there are
    const all = s.all(saw).entries.find((e) => e.place!.name === 'Bench')!;
    await s.refuses(() => s.decide(all, { quantity: 4 }), 'Only 3 in check at Bench.');
    // Any record of the entry names all of it
    const cap = s.drill('Cap', 20);
    await fill(cap);
    await s.send(s.body(s.one(cap), { recordId: Number(s.recordsOf(cap).at(-1)!['Id']), quantity: 8 }));
    assert.deepEqual([s.all(cap).total, s.available(cap)], [0, 20]);
});

installs('some of several are OK: a note stays with the others, as it can be about them', async (fixture) => {
    const s = reviews(fixture), cable = s.drill('Cable', 20), kim = await s.out(cable, null, { by: 'Kim', quantity: 6 });
    await s.hold(cable, 2, { record: 0 });
    await s.hold(cable, 6, { record: kim, minutes: 5 });
    await s.decide(s.one(cable), { result: 'bad', notes: '3 have a bent plug' });
    assert.deepEqual(s.inCheck(cable), [[2, 'Returns', '3 have a bent plug'], [6, 'Returns', null]]);
    const said = await s.decide(s.one(cable), { quantity: 5 }, later(10)) as Record<string, unknown>;
    assert.deepEqual([said['quantity'], said['notes'], s.one(cable).notes, s.inCheck(cable)], [5, null, '3 have a bent plug', [[2, 'Returns', '3 have a bent plug'], [1, 'Returns', null]]]);
    // Undone, it is as it was
    await s.book((c) => reopen(c, { recordId: Number(said['id']), checkedInAt: String(said['checkedInAt']), notes: null }), later(11));
    assert.deepEqual([s.one(cable).quantity, s.one(cable).notes], [8, '3 have a bent plug']);
    // More than those without a note: what is left has it still
    await s.decide(s.one(cable), { quantity: 7 });
    assert.deepEqual([s.one(cable).quantity, s.one(cable).notes, s.available(cable)], [1, '3 have a bent plug', 19]);
    await s.decide(s.one(cable));
    assert.deepEqual([s.all(cable).total, s.available(cable)], [0, 20]);
});

installs('a machine with parts inside is decided as one, and its parts stay inside', async (fixture) => {
    const s = reviews(fixture), { laptop, ram } = s, bench = s.at('Bench'), board = s.drill('Board', 2), b1 = s.add(board, 'B-1'), broken = await s.condition('Broken');
    s.install(ram, laptop.ref, { quantity: 2 });
    s.install(board, laptop.ref, { unit: b1 });
    const inside = (): unknown[] => [ram, board].flatMap((item) => groupsOf(s, item).map((g) => [g.quantity, g.machine]));
    const parts = inside(), free = [s.available(ram), s.available(board)];
    // From a client, so it was out with its parts
    s.client(7, 'C-7', 'Miller', null);
    s.lend(laptop.item, laptop.unit, 'Miller', 7);
    await s.hold(laptop.item, 1, { unit: laptop.unit, minutes: 1 });
    assert.deepEqual([s.all().entries.map((e) => [e.name, e.parts, e.from])], [[['Laptop', 3, 'Miller']]]);
    await s.decide(s.one(laptop.item), { result: 'bad', conditionId: broken, locationId: bench, notes: 'No picture' });
    assert.deepEqual([s.one(laptop.item).parts, s.one(laptop.item).place!.name, s.one(laptop.item).from, inside()], [3, 'Bench', 'Miller', parts]);
    await s.decide(s.one(laptop.item), { removeCondition: true });
    assert.deepEqual([s.all().total, inside(), [s.available(ram), s.available(board)], s.available(laptop.item)], [0, parts, free, 1]);
});

installs('at a check place that was deleted: it can be released, and moved to another one', async (fixture) => {
    const s = reviews(fixture), drill = s.drill('Drill', 9), a = s.add(drill, 'A'), old = s.at('Old');
    await s.hold(drill, 2, { place: old });
    await s.hold(drill, 1, { unit: a, place: old, minutes: 1 });
    await s.drop(old);
    const [pieces, numbered] = s.all(drill).entries as [Waiting, Waiting];
    assert.deepEqual([pieces.place, numbered.place], [null, null]);
    assert.deepEqual(await s.decide(numbered, { result: 'bad', notes: 'Where?' }), { recordId: numbered.recordId, place: null, condition: null, notes: 'Where?' });
    await s.decide(pieces, { quantity: 1 });
    await s.decide(s.all(drill).entries[0]!, { result: 'bad', locationId: s.returns });
    assert.deepEqual(s.all(drill).entries.map((e) => [e.quantity, e.place?.name ?? null]), [[1, 'Returns'], [1, null]]);
    // The place it goes to can be gone too, while the page still shows it
    sql(s.file, 'DELETE FROM CheckPlaces');
    const left = s.all(drill).entries.find((e) => e.place === null)!;
    await s.refuses(() => s.decide(left, { result: 'bad', locationId: s.returns }), "'Returns' is no longer a check place. Scan its label again.");
});

installs('two people: what one of them decided, moved or wrote is not decided again by what the other one still sees', async (fixture) => {
    const s = reviews(fixture), { drill, a, bench, broken, entry } = await one(s);
    const seen = entry();
    await s.give(a, broken);
    await s.refuses(() => s.decide(seen), CHANGED);
    await s.refuses(() => s.decide(seen, { result: 'bad', notes: 'x' }), CHANGED);
    await s.give(a, null);
    await s.decide(entry(), { result: 'bad', locationId: bench });
    await s.refuses(() => s.decide(seen), CHANGED);
    await s.decide(entry(), { result: 'bad', locationId: s.returns });
    await s.decide(entry(), { result: 'bad', notes: 'Fan' });
    await s.refuses(() => s.decide(seen), CHANGED);
    const now = entry();
    await s.decide(now);
    await s.refuses(() => s.decide(now), GONE);
    // Handed out since, and lost
    const record = await s.out(drill, a, { by: 'Kim' });
    await s.refuses(() => s.decide({ ...now, recordId: record }), GONE);
    await s.refuses(() => s.decide({ ...now, recordId: 999 }), GONE);

    // How many there are is not part of it: two people release pieces of one group one after the other
    const saw = s.drill('Saw', 9);
    await s.hold(saw, 5);
    const both = s.one(saw);
    await s.decide(both, { quantity: 2 });
    await s.decide(both, { quantity: 2 });
    await s.refuses(() => s.decide(both, { quantity: 2 }), 'Only 1 in check at Returns.');
    assert.equal(s.one(saw).quantity, 1);
    // More came to it: only the number that was said goes
    await s.hold(saw, 3, { record: 0, minutes: 1 });
    await s.decide(both, { quantity: 1 });
    assert.equal(s.one(saw).quantity, 3);
});

installs('the same request again books nothing and gets the same answer; its id for something else is refused', async (fixture) => {
    const s = reviews(fixture), saw = s.drill('Saw', 9);
    await s.hold(saw, 5);
    const input = s.body(s.one(saw), { quantity: 2 }), said = await s.send(input), before = s.everything();
    assert.deepEqual(await s.send(input), said);
    assert.deepEqual(await s.send({ ...input, quantity: 1 }), said, 'the id says which request it is');
    assert.equal(s.everything(), before);
    const note = s.body(s.one(saw), { result: 'bad', notes: 'Blunt' }), noted = await s.send(note, later(1));
    assert.deepEqual(await s.send(note, later(2)), noted);
    assert.equal(s.one(saw).notes, 'Blunt', 'written once');
    const { drill, entry } = await one(s);
    await s.refuses(() => s.send(s.body(entry(), { requestId: input.requestId })), 'The request has no valid id.');
    for (const id of [null, ' ', 'x'.repeat(101)]) await s.refuses(() => s.send(s.body(entry(), { requestId: id })), 'The request has no valid id.');
    assert.equal(s.available(drill), 8);
    // Both at once: one books, the other one has its answer or is told that it is gone
    const last = s.body(entry(), {}), [x, y] = await Promise.all([s.send(last), s.send(last)]);
    assert.deepEqual(x, y);
    assert.equal(s.available(drill), 9);
});

installs('what no page sends, or does not fit, is refused and writes nothing', async (fixture) => {
    const s = reviews(fixture), { a, bench, broken, entry } = await one(s), saw = s.drill('Saw', 9);
    await s.give(a, broken);
    await s.hold(saw, 2);
    const numbered = entry(), pieces = s.one(saw);
    for (const more of [{ quantity: 0 }, { quantity: -1 }, { quantity: 1_000_001 }, { recordId: 0 }, { conditionId: 0 }, { locationId: -4 }, { result: null }, { result: 'OK' }, { result: 'lost' }])
        await s.refuses(() => s.decide(numbered, more), 'The request is not valid.');
    for (const more of [{ conditionId: broken }, { locationId: bench }, { notes: 'x' }]) await s.refuses(() => s.decide(numbered, more), OLD);
    await s.refuses(() => s.decide(numbered, { result: 'bad', conditionId: broken, removeCondition: true }), OLD);
    for (const more of [{ removeCondition: true }, { result: 'bad', conditionId: broken }, { result: 'bad', removeCondition: true }]) await s.refuses(() => s.decide(pieces, more), OLD);
    for (const entry of [numbered, pieces]) for (const notes of [null, '', '  \n']) await s.refuses(() => s.decide(entry, { result: 'bad', notes }), nothing);
    await s.refuses(() => s.decide(numbered, { result: 'bad', conditionId: 999, notes: 'x' }), 'This condition no longer exists.');
    // The note is written last: with one that is too long the condition and the move are not kept either
    s.note(numbered.recordId, 'y'.repeat(1_990));
    const long = entry();
    await s.refuses(() => s.decide(long, { result: 'bad', removeCondition: true, locationId: bench, notes: 'far too long' }), 'The notes can have at most 2000 characters.');
});

installs('nothing of a prepared order can be decided about, and what left it with an older release can', async (fixture) => {
    const s = reviews(fixture), orders = withOrdersOf(s), saw = s.drill('Saw', 9), a = s.add(saw, 'A'), order = await orders.make();
    await orders.aside(order, saw, 2);
    await orders.aside(order, saw, 1, a);
    const records = s.recordsOf(saw).map((r) => Number(r['Id'])), input = { recordId: 0, itemId: saw, name: 'Saw', quantity: 1, place: null, since: '', settled: false, location: null, notes: null };
    for (const recordId of records) for (const more of [{}, { result: 'bad', notes: 'x' }, { result: 'bad', locationId: s.returns }])
        await orders.refused(() => s.decide({ ...input, recordId }, more), GONE);
    orders.fits();
});

installs('an item with only numbered pieces, one free and one without a condition: exactly the named piece is meant', async (fixture) => {
    const s = reviews(fixture), pc = s.drill('PC', 3), [a, b, c] = ['A', 'B', 'C'].map((n) => s.add(pc, n)) as [number, number, number];
    for (const unit of [a, b]) await s.hold(pc, 1, { unit });
    const [first, second] = s.all(pc).entries as [Waiting, Waiting];
    await s.refuses(() => s.decide(first, { quantity: 2 }), 'Only 1 in check at Returns.');
    await s.decide(second);
    assert.deepEqual([s.one(pc).unit!.id, s.available(pc)], [a, 2]);
    assert.deepEqual(rows(s.file, 'SELECT UnitId FROM CheckoutRecords WHERE CheckedInAt IS NULL').map((r) => Number(r['UnitId'])), [a]);
    await s.book((change) => setCondition(change, { id: c, conditionId: null }));
});
