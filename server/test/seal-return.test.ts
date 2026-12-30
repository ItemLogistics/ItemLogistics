// A sealed piece comes back alone (#460, src/stock/seal-return.ts comeBack and the guards in seal-rules.ts): from a person or out of a machine, with an
// answer and without one, intact and broken, and where it goes then. The lists are in seal-lists.test.ts.
import assert from 'node:assert/strict';
import { reopen } from '../src/stock/reopen.ts';
import { markLost, checkIn } from '../src/stock/records.ts';
import { deleteLocation, renameLocation, setCheckPlace } from '../src/stock/locations.ts';
import { apiDate } from '../src/lib/answers.ts';
import { list, row } from './scan-helpers.ts';
import { rows, sql } from './stock-helpers.ts';
import { ASKED, C1, CHANGED_SEAL, NO_PLACE, OPEN, sealed, type Seals } from './seal-helpers.ts';

/** Two check places: the question names both, each with what is in check there. */
const places = (s: Seals, more: readonly { id: number; name: string; inCheck: number }[] = []) => [...more, { id: s.returns, name: 'Returns', inCheck: 0 }];

sealed('from a person: without an answer nothing is booked, and the question names the seal and the check places', async (s) => {
    const seal = await s.put(s.box, 'A-1'), record = await s.lent(s.box), bench = s.checkPlace('Bench');
    await s.intoCheck(s.part);
    assert.deepEqual(await s.asks(() => s.back(record)), { text: ASKED, ask: 'seal', seal: { id: seal, number: 'A-1', unitId: s.box.unit, places: [{ id: bench, name: 'Bench', inCheck: 0 }, { id: s.returns, name: 'Returns', inCheck: 1 }] } });
    assert.equal((await s.asks(() => s.book((c) => checkIn(c, record, null)))).ask, 'seal', 'no way around it');
    const { record: ended, inCheck } = await s.back(record, { sealId: seal, sealIntact: true, notes: 'fine' });
    assert.deepEqual([ended.id, ended.checkedInAt !== null, ended.notes, inCheck, s.where(s.box), s.state(s.box)], [record, true, 'fine', undefined, 'stock', 'intact']);
    assert.equal(s.row(seal)!['LookedAt'], ended.checkedInAt);
});

sealed('an answer counts for the seal it names alone: an ended one, one of another piece and one that does not exist book nothing', async (s) => {
    const other = s.machine('Tower', 'T1'), theirs = await s.put(other), first = await s.put(s.box);
    await s.open(first);
    const seal = await s.put(s.box), record = await s.lent(s.box);
    for (const sealId of [first, theirs, 999]) for (const sealIntact of [true, false]) assert.deepEqual(await s.asks(() => s.back(record, { sealId, sealIntact })), { text: CHANGED_SEAL });
    // Half an answer is none
    for (const half of [{ sealId: seal }, { sealIntact: true }, { sealIntact: false }]) assert.deepEqual(await s.asks(() => s.back(record, half)), { text: 'This page is out of date. Reload it and try again.' });
    await s.back(record, { sealId: seal, sealIntact: true });
});

sealed('broken: into check with the note on both records, not available; the same answer sent again books nothing', async (s) => {
    const seal = await s.put(s.box, 'A-1'), record = await s.lent(s.box), said = { sealId: seal, sealIntact: false, notes: 'torn' };
    const { record: ended, inCheck } = await s.back(record, said);
    assert.deepEqual([ended.id, ended.checkedInAt !== null, inCheck, s.where(s.box), s.state(s.box)], [record, true, { id: s.returns, name: 'Returns' }, 'In check: Returns', 'Broken']);
    assert.deepEqual(rows(s.file, 'SELECT Notes FROM CheckoutRecords ORDER BY Id').map((r) => r['Notes']), ['torn', 'torn']);
    assert.deepEqual([s.counters(s.box.item).checkedOut, s.logs().filter((l) => l['Action'] === 'SealBroken').map((l) => l['Details'])], [1, [`Seal 'A-1' of '${C1}' is broken`]]);
    await assert.rejects(() => s.lent(s.box));
    assert.deepEqual(await s.asks(() => s.back(record, said)), { text: 'This item is already checked in.' });
    // The release asks nothing, and what was broken stays shown
    const [check] = rows(s.file, 'SELECT max(Id) AS n FROM CheckoutRecords');
    await s.back(Number(check!['n']));
    assert.deepEqual([s.where(s.box), s.state(s.box)], ['stock', 'Broken']);
    // Not sealed: it is lent and comes back as it always did
    assert.equal((await s.back(await s.lent(s.box))).inCheck, undefined);
});

sealed('the clock of the server was set back since it was lent: broken is broken, alone and in a list', async (s) => {
    const seal = await s.put(s.box), record = await s.lent(s.box), other = s.machine('Tower', 'T1'), second = await s.put(other);
    await s.lent(other);
    s.later(-3_600_000);
    assert.deepEqual((await s.back(record, { sealId: seal, sealIntact: false })).inCheck, { id: s.returns, name: 'Returns' });
    await s.pieces([{ ...other, sealId: second, sealIntact: false }]);
    assert.deepEqual([s.where(s.box), s.where(other)], ['In check: Returns', 'In check: Returns']);
});

sealed('a colleague was faster: returned or marked as lost, the answer changes no seal', async (s) => {
    const seal = await s.put(s.box), record = await s.lent(s.box), said = { sealId: seal, sealIntact: false };
    await s.book((c) => markLost(c, record, null));
    assert.deepEqual(await s.asks(() => s.back(record, said)), { text: 'This item was marked lost and cannot be checked in.' });
    await s.found(record);
    assert.equal((await s.asks(() => s.back(record))).ask, 'seal', 'found again it is out as before');
    await s.back(record, { sealId: seal, sealIntact: true });
    assert.deepEqual(await s.asks(() => s.back(record, said)), { text: 'This item is already checked in.' });
    assert.equal(s.state(s.box), 'intact');
});

sealed('the check place of a broken one: chosen, the only one, one that is none any more, an ordinary shelf, and none', async (s) => {
    const seal = await s.put(s.box, 'A-1'), record = await s.lent(s.box), broken = { sealId: seal, sealIntact: false }, shelf = s.shelf('Shelf B'), bench = s.checkPlace('Bench');
    const choose = { text: `Choose a check place for ${C1}.`, ask: 'seal', seal: { id: seal, number: 'A-1', unitId: s.box.unit, places: places(s, [{ id: bench, name: 'Bench', inCheck: 0 }]) } };
    for (const sealPlaceId of [undefined, shelf, 999]) assert.deepEqual(await s.asks(() => s.back(record, { ...broken, sealPlaceId })), choose);
    sql(s.file, 'DELETE FROM CheckPlaces');
    assert.deepEqual(await s.asks(() => s.back(record, { ...broken, sealPlaceId: bench })), { text: NO_PLACE });
    sql(s.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (?), (?)', bench, s.returns);
    assert.deepEqual((await s.back(record, { ...broken, sealPlaceId: bench })).inCheck, { id: bench, name: 'Bench' });
    // One that was switched off meanwhile: the only one left takes it
    sql(s.file, 'DELETE FROM CheckPlaces WHERE LocationId = ?', s.returns);
    const other = s.machine('Tower', 'T1'), second = await s.put(other), lent = await s.lent(other);
    assert.deepEqual((await s.back(lent, { sealId: second, sealIntact: false, sealPlaceId: s.returns })).inCheck, { id: bench, name: 'Bench' });
});

sealed('the question counts the pieces that are in check now: all of a record, and none whose check is over', async (s) => {
    const seal = await s.put(s.box), record = await s.lent(s.box), drill = s.drill('Drill', 8);
    await s.back(await s.intoCheck(s.part));
    const inCheck = async (): Promise<number | undefined> => (await s.asks(() => s.back(record))).seal?.places?.[0]?.inCheck;
    assert.equal(await inCheck(), 0);
    await s.move(list([row(drill, 5)], { locationId: s.returns }));
    assert.equal(await inCheck(), 5);
    await s.back(record, { sealId: seal, sealIntact: true });
});

sealed('out of a machine: the same question, and into check when it is broken', async (s) => {
    const trolley = s.machine('Trolley', 'T1'), seal = await s.put(s.box), record = await s.into(s.box, trolley);
    assert.deepEqual((await s.asks(() => s.back(record))).text, ASKED);
    await s.back(record, { sealId: seal, sealIntact: true });
    assert.deepEqual([s.where(s.box), s.state(s.box)], ['stock', 'intact']);
    const again = await s.into(s.box, trolley);
    assert.deepEqual((await s.back(again, { sealId: seal, sealIntact: false, notes: 'cut' })).inCheck, { id: s.returns, name: 'Returns' });
    assert.deepEqual([s.where(s.box), s.state(s.box), rows(s.file, 'SELECT Notes FROM CheckoutRecords ORDER BY Id DESC LIMIT 2').map((r) => r['Notes'])], ['In check: Returns', 'Broken', ['cut', 'cut']]);
});

sealed('a loan without a number that gets the piece at its return is asked about it', async (s) => {
    const item = s.drill('Kit case', 3), unit = s.add(item, 'K1'), seal = await s.put({ unit }), record = await s.out(item), text = ASKED.replace(C1, 'Kit case (S/N K1)');
    assert.deepEqual((await s.asks(() => s.back(record, { unitId: unit }))).text, text);
    assert.deepEqual((await s.asks(() => s.back(record, { sealId: seal, sealIntact: true }))).text, 'This page is out of date. Reload it and try again.', 'an answer needs a piece');
    await s.back(record, { unitId: unit, sealId: seal, sealIntact: false });
    assert.deepEqual([s.where({ unit }), s.state({ unit }), rows(s.file, 'SELECT UnitId FROM CheckoutRecords WHERE Id = ?', record)[0]!['UnitId']], ['In check: Returns', 'Broken', unit]);
    // And one that says no piece stays as it was
    assert.equal((await s.back(await s.out(item))).inCheck, undefined);
});

sealed('opened while it was out: into check without a question; opened before it went out: as always', async (s) => {
    const seal = await s.put(s.box), record = await s.lent(s.box);
    await s.open(seal);
    assert.deepEqual(await s.asks(() => s.book((c) => checkIn(c, record, null))), { text: OPEN });
    assert.deepEqual((await s.back(record, { notes: 'was opened' })).inCheck, { id: s.returns, name: 'Returns' });
    assert.equal(s.where(s.box), 'In check: Returns');
    await s.back(Number(rows(s.file, 'SELECT max(Id) AS n FROM CheckoutRecords')[0]!['n']));
    assert.equal((await s.back(await s.lent(s.box))).inCheck, undefined);
    assert.equal(s.where(s.box), 'stock');
});

sealed('a release asks nothing, and an answer about what is in check is none of ours; an undone return asks again', async (s) => {
    const seal = await s.put(s.box), check = await s.intoCheck(s.box);
    assert.deepEqual((await s.asks(() => s.back(check, { sealId: seal, sealIntact: false }))).text, 'This page is out of date. Reload it and try again.');
    // A page that meant to bring it to a check place does not know that it is in one: that is no release
    for (const on of [false, true]) {
        s.turn(on);
        assert.deepEqual((await s.asks(() => s.back(check, { sealPlaceId: s.returns }))).text, 'This page is out of date. Reload it and try again.');
        assert.equal(s.where(s.box), 'In check: Returns');
    }
    await s.back(check);
    assert.equal(s.state(s.box), 'unchecked');
    const record = await s.lent(s.box), { record: ended } = await s.back(record, { sealId: seal, sealIntact: true });
    await s.book((c) => reopen(c, { recordId: record, checkedInAt: apiDate(ended.checkedInAt)!, notes: null, unlink: false }));
    assert.equal((await s.asks(() => s.back(record))).ask, 'seal');
    await s.back(record, { sealId: seal, sealIntact: false });
    const text = 'This check-in can no longer be undone.';
    const at = String(rows(s.file, 'SELECT CheckedInAt FROM CheckoutRecords WHERE Id = ?', record)[0]!['CheckedInAt']);
    assert.equal((await s.asks(() => s.book((c) => reopen(c, { recordId: record, checkedInAt: apiDate(at)!, notes: null, unlink: false })))).text, text);
});

sealed('with the module off nothing is asked, and an answer that was sent counts all the same', async (s) => {
    const seal = await s.put(s.box), first = await s.lent(s.box);
    s.turn(false);
    await s.back(first);
    assert.deepEqual([s.where(s.box), s.state(s.box)], ['stock', 'unchecked'], 'it came back without a look at it');
    await s.back(await s.lent(s.box), { sealId: seal, sealIntact: true });
    assert.equal(s.state(s.box), 'intact');
    await s.back(await s.lent(s.box), { sealId: seal, sealIntact: false });
    assert.deepEqual([s.where(s.box), s.state(s.box)], ['In check: Returns', 'Broken']);
});

sealed('the last check place stays while something is sealed, or an opened case is out', async (s) => {
    const shelf = s.shelf('Shelf A'), text = 'Sealed items need a check place. Add another one first.';
    const ways = [() => s.book((c) => setCheckPlace(c, s.returns, false, null)), () => s.book((c) => deleteLocation(c, s.returns, 0)), () => s.book((c) => renameLocation(c, s.returns, 'Shelf A', shelf))];
    const refused = async (): Promise<void> => { for (const way of ways) assert.deepEqual(await s.asks(way), { text }); };
    const seal = await s.put(s.box);
    await refused();
    const record = await s.lent(s.box);
    await s.open(seal);
    await refused();
    // An ordinary location, and one of two, go as they always did
    const third = s.shelf('Shelf C');
    await s.book((c) => deleteLocation(c, third, 0));
    const bench = s.checkPlace('Bench');
    await s.book((c) => setCheckPlace(c, s.returns, false, null));
    await s.book((c) => setCheckPlace(c, s.returns, true, null));
    await s.book((c) => deleteLocation(c, bench, 0));
    await refused();
    s.turn(false);
    await s.book((c) => setCheckPlace(c, s.returns, false, null));
    await s.book((c) => setCheckPlace(c, s.returns, true, null));
    s.turn(true);
    const { inCheck } = await s.back(record);
    assert.equal(inCheck?.id, s.returns);
    await s.back(Number(rows(s.file, 'SELECT max(Id) AS n FROM CheckoutRecords')[0]!['n']));
    // Nothing is sealed, and nothing that was is out
    await s.book((c) => renameLocation(c, s.returns, 'Shelf A', shelf));
});

sealed('the last check place may go while a case is out that was opened before, or while an opened one is set aside in an order', async (s) => {
    const off = async (): Promise<void> => { for (const on of [false, true]) await s.book((c) => setCheckPlace(c, s.returns, on, null)); };
    await s.open(await s.put(s.box));
    const record = await s.lent(s.box);
    await off();
    await s.back(record);
    // Opened in the order it never left the house
    const seal = await s.put(s.box), order = await s.make();
    await s.aside(order, s.box.item, 1, s.box.unit);
    await s.open(seal);
    await off();
    await s.cancel(order);
});
