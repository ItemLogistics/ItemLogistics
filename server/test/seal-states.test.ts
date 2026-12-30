// What the seal of a piece is worth now (#460, src/stock/seal-read.ts): worked out from the checkout records, so that it is right also after a release
// that knows no seals, or this one with the module off (turn), moved the piece or opened it.
import assert from 'node:assert/strict';
import { sealByNumber } from '../src/stock/seal-read.ts';
import { addSerial, removeSerial } from '../src/stock/unit-edit.ts';
import { list, row } from './scan-helpers.ts';
import { sealed, type Seals } from './seal-helpers.ts';
import { rows, sql } from './stock-helpers.ts';

const lastRecord = (s: Seals): number => Number(rows(s.file, 'SELECT max(Id) AS n FROM CheckoutRecords')[0]!['n']);

sealed('none, intact, opened, sealed again and broken', async (s) => {
    assert.equal(s.state(s.box), null);
    const first = await s.put(s.box);
    assert.equal(s.state(s.box), 'intact');
    await s.open(first);
    assert.equal(s.state(s.box), 'Opened');
    const second = await s.put(s.box);
    assert.equal(s.state(s.box), 'intact');
    await s.look(second, false);
    assert.equal(s.state(s.box), 'Broken');
});

sealed('a loan that ended without a look at the seal: not checked, until somebody looks; while it is out, and lost, as before', async (s) => {
    const seal = await s.put(s.box), record = await s.lent(s.box);
    assert.equal(s.state(s.box), 'intact');
    await s.lose(record);
    assert.equal(s.state(s.box), 'intact', 'a lost one did not come back');
    await s.found(record);
    s.turn(false);
    await s.back(record);
    s.turn(true);
    assert.equal(s.state(s.box), 'unchecked');
    await s.look(seal, true);
    assert.equal(s.state(s.box), 'intact');
});

sealed('a check: sealed in it and released is intact, put into it and released is not checked', async (s) => {
    const check = await s.intoCheck(s.box), seal = await s.put(s.box);
    await s.back(check);
    assert.equal(s.state(s.box), 'intact');
    const again = await s.intoCheck(s.box);
    assert.equal(s.state(s.box), 'intact');
    await s.back(again);
    assert.equal(s.state(s.box), 'unchecked');
    // Looked at while it is in check, and then released
    const third = await s.intoCheck(s.box);
    await s.look(seal, true);
    await s.back(third);
    assert.equal(s.state(s.box), 'intact');
});

sealed('released without a new seal the broken one stays shown', async (s) => {
    const seal = await s.put(s.box);
    await s.look(seal, false);
    await s.back(lastRecord(s));
    assert.deepEqual([s.where(s.box), s.state(s.box)], ['stock', 'Broken']);
});

sealed('a prepared order never left the house: put back, cancelled and handed over it is intact; a check at a place that is gone counts', async (s) => {
    const seal = await s.put(s.box), { item, unit } = s.box, line = { itemId: item, unitId: unit, quantity: 1 }, first = await s.make();
    await s.aside(first, item, 1, unit);
    await s.putBack(first, line);
    assert.equal(s.state(s.box), 'intact');
    await s.aside(first, item, 1, unit);
    await s.cancel(first);
    assert.equal(s.state(s.box), 'intact');
    const second = await s.make();
    await s.aside(second, item, 1, unit);
    await s.hand(second);
    assert.deepEqual([s.where(s.box), s.state(s.box)], ['Miller', 'intact']);
    await s.back(lastRecord(s), { sealId: seal, sealIntact: true });
    const bench = s.checkPlace('Bench');
    await s.pieces([s.box], { locationId: bench });
    await s.back(lastRecord(s));
    sql(s.file, 'UPDATE CheckRecords SET LocationId = NULL WHERE LocationId = ?', bench);
    assert.equal(s.state(s.box), 'unchecked');
});

sealed('in a machine that was lent and came back, also two deep: not checked, until it is looked at in there; put in after that: intact', async (s) => {
    const trolley = s.machine('Trolley', 'W1'), van = s.machine('Van', 'V1'), seal = await s.put(s.box), late = s.machine('Bag', 'B1');
    await s.put(late);
    await s.into(s.box, trolley);
    await s.into(trolley, van);
    const trip = await s.lent(van);
    assert.equal(s.state(s.box), 'intact');
    assert.match((await s.asks(() => s.look(seal, true))).text, /Sam/);
    await s.back(trip);
    assert.equal(s.state(s.box), 'unchecked');
    await s.into(late, trolley);
    assert.equal(s.state(late), 'intact', 'it was not in there');
    await s.look(seal, true);
    assert.equal(s.state(s.box), 'intact');
    // The machine around it comes out of the one it is in: that is a return of it too
    await s.back(Number(rows(s.file, 'SELECT Id FROM CheckoutRecords WHERE UnitId = ? AND CheckedInAt IS NULL', trolley.unit)[0]!['Id']));
    assert.deepEqual([s.state(s.box), s.state(late)], ['unchecked', 'unchecked']);
});

sealed('something inside went in or came out while nobody asked, at any depth: not checked; a consumable is not seen', async (s) => {
    const server = s.machine('Server', 'S1'), deep = await s.into(s.part, server);
    await s.into(server, s.box);
    const seal = await s.put(s.box), screws = s.consumable('Screws', 5);
    s.turn(false);
    await s.move(list([row(screws, 1)], { intoUnitId: s.box.unit }));
    assert.equal(s.state(s.box), 'intact', 'the guide says so: a consumable makes no checkout record');
    await s.back(deep);
    assert.equal(s.state(s.box), 'unchecked');
    s.turn(true);
    await s.look(seal, true);
    s.turn(false);
    await s.into(s.part, server);
    assert.equal(s.state(s.box), 'unchecked');
});

sealed('removed: none and no longer valid; brought back it has none either, and can be sealed again', async (s) => {
    const first = await s.put(s.box, 'A-1'), said = (): unknown => s.read((db) => { const found = sealByNumber(db, ' a-1 '); return found === null ? null : [found.seal.id, found.piece.id, found.valid]; });
    assert.deepEqual(said(), [first, s.box.unit, true]);
    await s.book((c) => removeSerial(c, s.box.unit, false));
    assert.deepEqual([s.state(s.box), said()], [null, [first, s.box.unit, false]]);
    const text = 'This seal number is no longer valid.';
    for (const what of [() => s.look(first, true), () => s.open(first), () => s.afterAll(first), () => s.wrong(first)]) assert.deepEqual(await s.asks(what), { text });
    const back = await s.book((c) => addSerial(c, { itemId: s.box.item, serialNumber: 'C1' }));
    assert.equal(back.id, s.box.unit);
    assert.deepEqual([s.state(s.box), said()], [null, [first, s.box.unit, false]]);
    assert.equal((await s.asks(() => s.put(s.box, 'A-1'))).text, 'A-1 was used before. Every seal needs a new number.');
    await s.put(s.box, 'A-2');
    assert.deepEqual([s.state(s.box), s.row(first)!['Outcome'], said()], ['intact', 'Opened', [first, s.box.unit, false]]);
});
