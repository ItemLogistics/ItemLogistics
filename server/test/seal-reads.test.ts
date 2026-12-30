// The seal of a piece (#460) in what the app reads: the status of the item and its list of pieces, the search by scan, and the overview. What the routes
// of the module answer is in seal-routes.test.ts, what a state means in seal-states.test.ts.
import assert from 'node:assert/strict';
import { dashboardSummary } from '../src/modules/dashboard/summary.ts';
import { deleteItem } from '../src/stock/item-delete.ts';
import { scanned } from '../src/stock/list.ts';
import { itemStatus } from '../src/stock/status.ts';
import { addSerial, removeSerial } from '../src/stock/unit-edit.ts';
import { itemUnits } from '../src/stock/unit-status.ts';
import { waiting } from '../src/stock/waiting.ts';
import { accessTo } from './any-db.ts';
import { sealed, type Seals } from './seal-helpers.ts';
import { english, sql, watched } from './stock-helpers.ts';

/** What is read, as the page gets it. */
type Read = any;
const asking = (s: Seals) => ({ texts: { lang: 'en' as const, t: english }, now: s.clock.now });
const status = (s: Seals): Read => s.read((db) => itemStatus(db, s.box.item, 'number', s.box.unit, asking(s)));
const pieces = (s: Seals): Read => s.read((db) => itemUnits(db, s.box.item, asking(s)));
/** What a code finds: the name, the serial number and what it says about the seal it is the number of. */
const found = (s: Seals, code: string): unknown[] => (s.read((db) => scanned(db, code, true)) as Read).items.map((r: Read) => [r.name, r.unit?.serialNumber ?? null, r.bySeal ?? null]);
const add = (s: Seals, serialNumber: string) => s.book((c) => addSerial(c, { itemId: s.box.item, serialNumber }));

sealed('a piece without a seal, and every piece while the module is off: nothing is said', async (s) => {
    assert.deepEqual(['seal' in status(s).unit, 'seal' in pieces(s).pieces[0]], [false, false]);
    await s.put(s.box, 'A-1');
    assert.deepEqual([status(s).unit.seal.number, pieces(s).pieces[0].seal.number, found(s, 'A-1').length], ['A-1', 'A-1', 1]);
    s.turn(false);
    assert.deepEqual(['seal' in status(s).unit, 'seal' in pieces(s).pieces[0], found(s, 'A-1'), JSON.stringify(s.read((db) => scanned(db, 'C1', true))).includes('seal')], [false, false, [], false]);
});

sealed('the card and the list of pieces say the same, also what can be taken back, and for how long', async (s) => {
    const id = await s.put(s.box, 'A-1'), both = (): Read => { assert.deepEqual(status(s).unit.seal, pieces(s).pieces[0].seal); return status(s).unit.seal; };
    assert.deepEqual([both().state, both().canTakeBack, 'endedAt' in both(), 'mustCheck' in both()], ['intact', true, false, false], 'the number was just typed');
    s.later(11 * 60_000);
    assert.equal(both().canTakeBack, undefined);
    await s.look(id, false);
    assert.deepEqual([both().state, both().outcome, both().canTakeBack], ['broken', 'Broken', true]);
    s.later(11 * 60_000);
    assert.equal(both().canTakeBack, undefined);
});

sealed('a case whose seal was opened while it was away goes into check: said on the piece and on its record', async (s) => {
    const id = await s.put(s.box), record = await s.lent(s.box), said = (): unknown[] => [status(s).unit.seal.mustCheck, status(s).activeCheckouts.find((r: Read) => r.id === record)?.mustCheck];
    assert.deepEqual(said(), [undefined, undefined]);
    await s.open(id);
    assert.deepEqual(said(), [true, true]);
    await s.back(record);
    const [open] = status(s).activeCheckouts;
    assert.deepEqual([s.where(s.box), status(s).unit.seal.mustCheck, open.mustCheck], ['In check: Returns', undefined, undefined], 'in check it is there already');
});

sealed('a scan of a seal number: the one that is on it, one of before, none, and in other letters', async (s) => {
    const first = await s.put(s.box, 'Seal-1');
    assert.deepEqual([found(s, 'Seal-1'), found(s, 'SEAL-1'), found(s, 'SEAL-2')], [[['Case', 'C1', { number: 'Seal-1', valid: true }]], [['Case', 'C1', { number: 'Seal-1', valid: true }]], []]);
    await s.open(first);
    await s.put(s.box, 'Seal-2');
    assert.deepEqual([found(s, 'Seal-1'), found(s, 'Seal-2')], [[['Case', 'C1', { number: 'Seal-1', valid: false }]], [['Case', 'C1', { number: 'Seal-2', valid: true }]]]);
    assert.deepEqual(found(s, 'C1'), [['Case', 'C1', null]], 'its serial number says nothing about a number of a seal');
});

sealed('a number that is an SKU added later finds that first, and the case behind it', async (s) => {
    await s.put(s.box, 'S-9');
    const twin = s.drill('Twin', 1);
    sql(s.file, "UPDATE InventoryItems SET SKU = 'S-9' WHERE Id = ?", twin);
    assert.deepEqual(found(s, 'S-9'), [['Twin', null, null], ['Case', 'C1', { number: 'S-9', valid: true }]]);
});

sealed('a removed piece, one that was brought back, and a deleted item', async (s) => {
    await s.put(s.box, 'A-1');
    await s.book((c) => removeSerial(c, s.box.unit, false));
    assert.deepEqual([found(s, 'A-1'), 'seal' in status(s).unit], [[['Case', 'C1', { number: 'A-1', valid: false }]], false]);
    const twin = s.drill('Twin', 1);
    sql(s.file, "UPDATE InventoryItems SET SKU = 'A-1' WHERE Id = ?", twin);
    assert.deepEqual(found(s, 'A-1'), [['Twin', null, null]], 'a removed piece only when the code stands for nothing else');
    sql(s.file, "UPDATE InventoryItems SET SKU = 'T' WHERE Id = ?", twin);
    await add(s, 'C1');
    assert.deepEqual([found(s, 'A-1'), status(s).unit.seal?.state], [[['Case', 'C1', { number: 'A-1', valid: false }]], undefined]);
    await s.book((c) => deleteItem(c, s.box.item));
    assert.deepEqual(found(s, 'A-1'), []);
});

sealed('the overview: what is in check with a seal that ended says how, a sealed case and a new seal say nothing', async (s) => {
    const read = async (): Promise<unknown[]> => (await dashboardSummary(accessTo(s.file), { now: s.clock.now, zone: 'UTC', hosted: false, maintenance: false, unknown: 'Unknown' })).inCheck.rows.map((r) => [r.serial, r.seal]);
    const id = await s.put(s.box, 'A-1');
    await s.look(id, false);
    assert.deepEqual(await read(), [['C1', 'Broken']]);
    s.turn(false);
    assert.deepEqual(await read(), [['C1', undefined]]);
    s.turn(true);
    const next = await s.put(s.box, 'A-2');
    assert.deepEqual(await read(), [['C1', undefined]]);
    await s.open(next);
    assert.deepEqual(await read(), [['C1', 'Opened']]);
});

sealed('what waits in check says the seal of each piece, with what can be taken back, in one more statement for all of them', async (s) => {
    const [one, two, three] = [s.box, s.machine('Tower', 'T1'), s.machine('Plain', 'P1')], seal = await s.put(one, 'A-1');
    const seals = (): unknown[] => (s.read((db) => waiting(db, null, s.clock.now)) as Read).entries.map(({ unit }: Read) => [unit.serialNumber, unit.seal?.number ?? null, unit.seal?.state ?? null, unit.seal?.outcome ?? null, unit.seal?.canTakeBack ?? null]);
    await s.back(await s.lent(one), { unitId: one.unit, sealId: seal, sealIntact: false });
    await s.put(two, 'B-1');
    await s.intoCheck(two);
    await s.intoCheck(three);
    assert.deepEqual(seals(), [['C1', 'A-1', 'broken', 'Broken', true], ['T1', 'B-1', 'intact', null, null], ['P1', null, null, null, null]]);
    // Refilled and sealed again it still waits, until somebody releases it
    await s.put(one, 'A-2');
    assert.deepEqual(seals()[0], ['C1', 'A-2', 'intact', null, true], 'the number can be taken back');
    s.later(11 * 60_000);
    assert.deepEqual([seals()[0], s.where(one)], [['C1', 'A-2', 'intact', null, null], 'In check: Returns']);
    const statements = (): number => s.read((db) => { const seen = watched(db); waiting(seen.db, null, s.clock.now); return seen.statements.length; }), on = statements();
    s.turn(false);
    assert.deepEqual([on - statements(), JSON.stringify(s.read((db) => waiting(db, null, s.clock.now))).includes('seal')], [1, false]);
});

sealed('5,000 pieces, a third of them sealed: one more statement for all of them', async (s) => {
    const many = 5_000, first = 10_000;
    for (let from = 1; from <= many; from += 500) {
        const values = Array.from({ length: 500 }, (_, i) => `(${first + from + i}, ${s.box.item}, 'M${from + i}', 'M${from + i}', '2026-01-01 00:00:00')`);
        sql(s.file, `INSERT INTO ItemUnits (Id, InventoryItemId, SerialNumber, SerialKey, CreatedAt) VALUES ${values.join()}`);
    }
    sql(s.file, 'UPDATE InventoryItems SET Quantity = ? WHERE Id = ?', many + 1, s.box.item);
    sql(s.file, `INSERT INTO Seals (UnitId, Number, NumberKey, SealedAt, SealedBy, LookedAt, LookedBy, TouchedAt) SELECT Id, 'X' || Id, 'X' || Id, '2026-01-02 00:00:00', 'x', '2026-01-02 00:00:00', 'x', NULL
        FROM ItemUnits WHERE Id > ${first} AND Id % 3 = 0`);
    const statements = (): readonly [number, number] => s.read((db) => {
        const seen = watched(db), list = itemUnits(seen.db, s.box.item, asking(s)) as Read;
        return [seen.statements.length, list.pieces.filter((p: Read) => p.seal).length];
    });
    const [on, marked] = statements();
    s.turn(false);
    const [off, none] = statements();
    assert.deepEqual([on - off, marked > 1_600, none], [1, true, 0]);
});
