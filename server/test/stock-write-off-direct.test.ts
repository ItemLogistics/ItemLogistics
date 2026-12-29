// Writing off without "lost" (#455, src/stock/write-off.ts writeOffInCheck and writeOffFromShelf): a free piece with a serial number, and pieces in check.
// What it does to the rows, the counters, the log and the webhook, what is refused with nothing written, and that twice at once is once.
// Every test ends with counters that are those of the records (books). What other pages show of it is in stock-write-off-readers.test.ts.
import assert from 'node:assert/strict';
import { apiDate } from '../src/lib/answers.ts';
import { checkOutKit } from '../src/modules/kits/kit-book.ts';
import { sendOut } from '../src/modules/maintenance/maintenance.ts';
import { Question } from '../src/stock/change.ts';
import type { RecordRow } from '../src/stock/dto.ts';
import { checkIn, checkOut } from '../src/stock/records.ts';
import { reopen } from '../src/stock/reopen.ts';
import { removeSerial } from '../src/stock/unit-edit.ts';
import { writeOffFromShelf, writeOffInCheck, type FromCheck } from '../src/stock/write-off.ts';
import { installs } from './machine-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { NOW } from './signin-helpers.ts';
import { NOW_TEXT, sql } from './stock-helpers.ts';
import { AT } from './stock-read-helpers.ts';
import { books, cameBack, type Pieces } from './unit-helpers.ts';

const LATER = NOW + 60_000, LATER_TEXT = '2026-12-15 12:01:00';
const CHANGED = 'What is in check of Drill has changed in the meantime. Look at it again, then write it off.';
const NO = 'This check-in can no longer be undone.';
const GONE = 'This was written off. If it turned up again, raise the quantity of the item.';

/** Written off a minute after everything else, as a real one is never at the time of the booking before. */
const shelf = (s: Pieces, unitId: number, recordId: number | null = null, notes: string | null = null) => s.book((c) => writeOffFromShelf(c, { unitId, recordId, notes }), { now: LATER });
const check = (s: Pieces, recordId: number, quantity: number, inCheck: number, more: Partial<FromCheck> = {}) =>
    s.book((c) => writeOffInCheck(c, { recordId, quantity, notes: null, placeId: s.returns, inCheck, ...more }), { now: LATER });
const last = (s: Pieces, item: number): number => Number(s.recordsOf(item).at(-1)!['Id']);
/** Id, quantity, piece, who, and whether it was written off without being lost. */
const told = (s: Pieces, item: number): unknown[] => s.recordsOf(item).map((r) => [r['Id'], r['Quantity'], r['UnitId'], r['CheckedOutBy'],
    r['WrittenOffAt'] === null ? r['CheckedInAt'] === null ? 'open' : 'back' : r['WrittenOffAt'] === r['CheckedInAt'] ? 'direct' : 'lost']);

books('a free piece leaves with its number, on a record of its own for nobody', async (s) => {
    const drill = s.reusable('Drill', 3), a = s.add(drill, 'A', { AssetNumber: 'I-1' }), b = s.add(drill, 'B');
    const { record } = await shelf(s, a, null, 'motor burnt out');
    assert.deepEqual(s.recordsOf(drill).map((r) => ({ ...r })), [{
        Id: record.id, InventoryItemId: drill, CheckedOutBy: '', Quantity: 1, CheckedOutAt: LATER_TEXT, CheckedInAt: LATER_TEXT, IsLost: 0, Notes: 'motor burnt out', ClientId: null, JobNumber: null,
        WrittenOffAt: LATER_TEXT, WrittenOffBy: 'alex', KitCheckoutId: null, UnitId: a, InstalledInUnitId: null, InstalledInClientMachineId: null, ComesBack: null, InstalledForClientId: null, ServiceId: null,
    }]);
    assert.deepEqual([s.counters(drill), s.counts(drill)], [{ quantity: 2, checkedOut: 0, lost: 0 }, [1, 1, 0]]);
    assert.deepEqual([s.unit(a), s.unit(b)['RetiredAt']], [{ LocationId: null, RetiredAt: LATER_TEXT, LeftStock: 1 }, null]);
    assert.deepEqual(s.logs().map((l) => [l['Action'], l['Details']]), [['WriteOff', "1x 'Drill (S/N A)' written off from the shelf, quantity is now 2"]]);
    const [[, name, payload] = []] = s.messages() as [unknown, string, Record<string, unknown>][];
    assert.deepEqual([name, payload!['direct'], 'inCheck' in payload!, payload!['serialNumber'], payload!['checkedOutBy']], ['item.writtenoff', true, false, 'A', '']);
    await s.refuses(() => shelf(s, a), 'S/N A was removed from this item.');
    await s.refuses(() => s.found(record.id), GONE);
    await s.refuses(() => s.back(record.id), GONE);
    await s.refuses(() => s.writeOff(record.id), GONE);
});

books('a numbered piece in check leaves from its check place, and its record keeps that', async (s) => {
    const drill = s.reusable('Drill', 2), a = s.add(drill, 'A'), b = s.add(drill, 'B');
    await s.move(list([row(drill, 1, { unitId: a }), row(drill, 1, { unitId: b })], { locationId: s.returns }));
    s.fresh();
    const [first, second] = s.recordsOf(drill).map((r) => Number(r['Id'])) as [number, number];
    const { record } = await check(s, first, 1, 1, { notes: 'cracked' });
    assert.deepEqual([record.id, record.unit, record.notes], [first, { id: a, serialNumber: 'A' }, 'cracked']);
    assert.deepEqual(told(s, drill), [[first, 1, a, 'In check: Returns', 'direct'], [second, 1, b, 'In check: Returns', 'open']]);
    assert.deepEqual([s.counters(drill), s.counts(drill), s.unit(a)], [{ quantity: 1, checkedOut: 1, lost: 0 }, [1, 0, 0], { LocationId: null, RetiredAt: LATER_TEXT, LeftStock: 1 }]);
    assert.deepEqual(s.details(), ["1x 'Drill (S/N A)' written off from check at 'Returns', quantity is now 1"]);
    const [[, name, payload] = []] = s.messages() as [unknown, string, Record<string, unknown>][];
    assert.deepEqual([name, payload!['direct'], payload!['inCheck']], ['item.writtenoff', true, 'Returns']);
    await s.refuses(() => check(s, first, 1, 1), GONE);
});

books('some of those in check without a number leave, the rest stays there', async (s) => {
    const drill = s.reusable('Drill', 10);
    await s.check(drill, 4);
    const first = last(s, drill);
    await check(s, first, 1, 4);
    assert.deepEqual(told(s, drill).map((r) => (r as unknown[]).slice(1)), [[3, null, 'In check: Returns', 'open'], [1, null, 'In check: Returns', 'direct']]);
    assert.deepEqual(s.counters(drill), { quantity: 9, checkedOut: 3, lost: 0 });
    // More than one record of the same place: they are one group, and one line and one event say it
    await s.check(drill, 2);
    s.fresh();
    await check(s, first, 4, 5, { notes: 'all broken' });
    assert.deepEqual(s.counters(drill), { quantity: 5, checkedOut: 1, lost: 0 });
    assert.deepEqual([s.details(), s.messages().length], [["4x 'Drill' written off from check at 'Returns', quantity is now 5"], 1]);
    // The note is on each of the records that ended by it
    assert.deepEqual(s.recordsOf(drill).filter((r) => r['Notes'] !== null).reduce((sum, r) => sum + Number(r['Quantity']), 0), 4);
    const open = Number(s.recordsOf(drill).find((r) => r['CheckedInAt'] === null)!['Id']);
    await s.refuses(() => check(s, open, 2, 1), 'Only 1 in check at Returns.');
    assert.notEqual(last(s, drill), open);
    await s.refuses(() => check(s, last(s, drill), 1, 1), GONE);
});

books('what changed since the page was drawn is refused: the number there, the place, and that it is there at all', async (s) => {
    const drill = s.reusable('Drill', 10), other = s.shelf('Repair');
    sql(s.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (?)', other);
    await s.check(drill, 4);
    const first = last(s, drill);
    await s.refuses(() => check(s, first, 1, 3), CHANGED);
    await s.refuses(() => check(s, first, 1, 5), CHANGED);
    await s.refuses(() => check(s, first, 1, 4, { placeId: other }), CHANGED);
    await s.refuses(() => check(s, first, 1, 4, { placeId: null }), CHANGED);
    await s.refuses(() => check(s, first, 0, 4), 'Quantity must be at least 1.');
    await s.back(first);
    await s.refuses(() => check(s, first, 1, 4), 'This item is already checked in.');
});

books('two requests at once write off once: from the shelf, numbered in check, and in part', async (s) => {
    const drill = s.reusable('Drill', 10), a = s.add(drill, 'A'), b = s.add(drill, 'B'), twice = async (one: () => Promise<unknown>): Promise<string[]> =>
        (await Promise.allSettled([one(), one()])).map((r) => (r.status === 'fulfilled' ? 'booked' : (r.reason as Error).message)).sort();
    assert.deepEqual(await twice(() => shelf(s, a)), ['S/N A was removed from this item.', 'booked']);
    await s.move(list([row(drill, 1, { unitId: b })], { locationId: s.returns }));
    const numbered = last(s, drill);
    assert.deepEqual(await twice(() => check(s, numbered, 1, 1)), [GONE, 'booked']);
    await s.check(drill, 3);
    const some = last(s, drill);
    assert.deepEqual(await twice(() => check(s, some, 1, 3)), [CHANGED, 'booked']);
    assert.deepEqual(s.counters(drill), { quantity: 7, checkedOut: 2, lost: 0 });
});

books('who has it brings it back first, and what is lost or in check is written off there', async (s) => {
    const drill = s.reusable('Drill', 5), a = s.add(drill, 'A'), lent = await s.out(drill, a), some = await s.out(drill, null, { by: 'Kim', quantity: 2 });
    await s.refuses(() => shelf(s, a), 'S/N A is checked out to Sam. It has to come back before it can be written off.');
    await s.refuses(() => check(s, lent, 1, 1), 'Drill (S/N A) is checked out to Sam. It has to come back before it can be written off.');
    await s.refuses(() => check(s, some, 1, 2), 'Drill is checked out to Kim. It has to come back before it can be written off.');
    await s.lose(lent);
    await s.refuses(() => shelf(s, a), 'S/N A is marked as lost. It is written off with the lost pieces of the item.');
    await s.refuses(() => check(s, lent, 1, 1), 'This item is already marked lost.');
    await s.found(lent);
    await s.move(list([row(drill, 1, { unitId: a })], { locationId: s.returns }));
    await s.refuses(() => shelf(s, a), 'S/N A is in check now. Look at it again, then write it off.');
});

installs('a machine with parts in it stays, and a part comes out first', async (s) => {
    const { laptop, ram } = s;
    await s.move(list([row(ram, 1)], { intoUnitId: laptop.unit }));
    const part = last(s, ram);
    await s.refuses(() => check(s, part, 1, 1), 'RAM is installed in Laptop (S/N L1). It has to be taken out before it can be written off.');
    const refused = 'part is still installed in Laptop (S/N L1). Take it out first.';
    await s.refuses(() => shelf(s, laptop.unit), `1 ${refused}`);
    await s.move(list([row(laptop.item, 1, { unitId: laptop.unit })], { locationId: s.returns }));
    const checked = last(s, laptop.item);
    await s.refuses(() => check(s, checked, 1, 1), `1 ${refused}`);
    await s.back(part);
    await check(s, checked, 1, 1);
    s.sound();
});

installs('a numbered part in a machine is refused by its number', async (s) => {
    const { laptop, ram } = s, r = s.add(ram, 'R1');
    await s.move(list([row(ram, 1, { unitId: r })], { intoUnitId: laptop.unit }));
    await s.refuses(() => shelf(s, r), 'S/N R1 is installed in Laptop (S/N L1). It has to be taken out before it can be written off.');
});

books('nothing available, as a kit or the maintenance took it by count: refused until it comes back', async (s) => {
    const refused = (name: string): string => `S/N A cannot be written off: nothing of ${name} is available. What is out with a kit or in maintenance has to come back first.`;
    const drill = s.reusable('Drill', 1), a = s.add(drill, 'A'), kit = s.reusable('Set', 0);
    sql(s.file, 'UPDATE InventoryItems SET ItemType = 2 WHERE Id = ?', kit);
    sql(s.file, 'INSERT INTO KitComponents (KitItemId, ComponentItemId, Quantity) VALUES (?, ?, 1)', kit, drill);
    await s.book((c) => checkOutKit(c, { kitId: kit, quantity: 1, checkedOutBy: 'Sam', clientId: null, notes: null, allowPartialFallback: false, jobNumber: null }));
    await s.refuses(() => shelf(s, a), refused('Drill'));
    const pump = s.reusable('Pump', 1), p = s.add(pump, 'A');
    await s.book((c) => sendOut(c, { itemId: pump, quantity: 1, vendorId: null, notes: null }));
    await s.refuses(() => shelf(s, p), refused('Pump'));
});

books('not certain whether it is on the shelf: asked as for a checkout, and 0 says that it was', async (s) => {
    const drill = s.reusable('Drill', 2);
    await s.out(drill);
    const a = s.add(drill, 'A');
    s.add(drill, 'B');
    const asked = await shelf(s, a).then(() => 'booked', (e: Error) => e.message);
    assert.equal(asked, "Some pieces of Drill are out without a serial number. Choose where S/N A was.");
    await s.refuses(() => shelf(s, a), asked);
    const { record } = await shelf(s, a, 0);
    assert.deepEqual([record.unit?.id, s.counters(drill)], [a, { quantity: 1, checkedOut: 1, lost: 0 }]);
});

books('in check without a number while a free one may be it: asked which, named it leaves alone, 0 leaves every number', async (s) => {
    const drill = s.reusable('Drill', 4);
    await s.check(drill, 2);
    const a = s.add(drill, 'A'), first = last(s, drill), which = async (inCheck: number, quantity: number): Promise<unknown> =>
        check(s, first, quantity, inCheck).then(() => 'booked', (e: Question) => [e.message, e.which?.pieces.map(({ id }) => id), e.which?.must]);
    s.fresh();
    assert.deepEqual(await which(2, 1), ["What is written off may have a serial number. Say first which one it is. With 'None of these, or not known' all serial numbers stay in the list.", [a], false]);
    assert.deepEqual([s.counters(drill), s.details()], [{ quantity: 4, checkedOut: 2, lost: 0 }, []]);
    await s.refuses(() => check(s, first, 2, 2, { unitId: a }), 'The quantity of a piece with a serial number is always 1.');
    await check(s, first, 1, 2, { unitId: 0 });
    assert.deepEqual([s.counters(drill), s.unit(a)['RetiredAt']], [{ quantity: 3, checkedOut: 1, lost: 0 }, null]);
    const open = Number(s.recordsOf(drill).find((r) => r['CheckedInAt'] === null)!['Id']);
    await check(s, open, 1, 1, { unitId: a });
    assert.deepEqual([s.counters(drill), s.unit(a)['LeftStock']], [{ quantity: 2, checkedOut: 0, lost: 0 }, 1]);
});

books('never more numbers than pieces: one of them must be named then', async (s) => {
    const drill = s.reusable('Drill', 2);
    await s.check(drill, 1);
    const a = s.add(drill, 'A'), b = s.add(drill, 'B'), first = last(s, drill);
    const e = await check(s, first, 1, 1, { unitId: 0 }).then(() => null, (error: Question) => error);
    assert.deepEqual([e?.message, e?.which?.must, e?.which?.pieces.map(({ id }) => id)],
        ['This cannot be written off without a serial number: more pieces would have one than are left. Say first which piece it is.', true, [a, b]]);
    await check(s, first, 1, 1, { unitId: b });
    assert.deepEqual([s.counters(drill), s.counts(drill), s.unit(a)['RetiredAt']], [{ quantity: 1, checkedOut: 0, lost: 0 }, [1, 0, 0], null]);
});

books('which piece it is: one that came back after the check began is not offered, and what by the bookings can be in check comes first', async (s) => {
    const drill = s.reusable('Drill', 3);
    await s.check(drill, 1);
    const first = last(s, drill), a = s.add(drill, 'A');
    await s.back(await s.out(drill, a, { recordId: 0 }));
    await s.refuses(() => check(s, first, 1, 1, { unitId: a }), cameBack('A'));
    await check(s, first, 1, 1);
    assert.deepEqual([s.counters(drill), s.unit(a)['RetiredAt']], [{ quantity: 2, checkedOut: 0, lost: 0 }, null]);
    // A piece with a shelf of its own is there by the bookings. It can be named all the same, but last
    const saw = s.reusable('Saw', 5);
    await s.check(saw, 1);
    const own = s.add(saw, 'A', { LocationId: s.shelf('Own'), CreatedAt: LATER_TEXT }), likely = s.add(saw, 'B', { CreatedAt: LATER_TEXT });
    assert.deepEqual([own, likely].map((unit) => s.canBe(unit).records), [[], [last(s, saw)]]);
    const asked = await check(s, last(s, saw), 1, 1).then(() => null, (error: Question) => error);
    assert.deepEqual(asked?.which?.pieces.map(({ id }) => id), [likely, own]);
});

books('a note that is on the record in check already stays when nothing is written with the write-off, and gives way to a new one', async (s) => {
    const drill = s.reusable('Drill', 5);
    for (const [notes, wanted] of [[null, 'makes a noise'], ['burnt out', 'burnt out']] as const) {
        await s.check(drill, 1);
        const record = last(s, drill);
        sql(s.file, "UPDATE CheckoutRecords SET Notes = 'makes a noise' WHERE Id = ?", record);
        const { record: gone } = await check(s, record, 1, 1, { notes });
        assert.deepEqual([gone.notes, s.recordsOf(drill).at(-1)!['Notes']], [wanted, wanted]);
    }
});

books('a check place that is gone: the pieces are written off all the same, and nothing is made up', async (s) => {
    const drill = s.reusable('Drill', 2);
    await s.check(drill, 1);
    sql(s.file, 'UPDATE CheckRecords SET LocationId = NULL');
    s.fresh();
    await check(s, last(s, drill), 1, 1, { placeId: null });
    assert.deepEqual(s.details(), ["1x 'Drill' written off from check, quantity is now 1"]);
    assert.equal((s.messages()[0]![2] as { inCheck?: unknown }).inCheck, null);
});

books('a number that comes back to the item has its condition and its additional number still, and a write-off cannot be undone as a return', async (s) => {
    const drill = s.reusable('Drill', 2), a = s.add(drill, 'A', { AssetNumber: 'I-1' });
    sql(s.file, "INSERT INTO Conditions (Id, Name) VALUES (1, 'Broken')");
    sql(s.file, 'UPDATE ItemUnits SET ConditionId = 1 WHERE Id = ?', a);
    await s.move(list([row(drill, 1, { unitId: a })], { locationId: s.returns }));
    const { record } = await check(s, last(s, drill), 1, 1);
    assert.deepEqual(s.read((db) => ({ ...db.prepare('SELECT AssetNumber, ConditionId, RetiredAt FROM ItemUnits').get() })), { AssetNumber: 'I-1', ConditionId: 1, RetiredAt: LATER_TEXT });
    await s.refuses(() => s.book((c) => reopen(c, { recordId: record.id, checkedInAt: apiDate(record.checkedInAt!), notes: null }), { now: LATER }), NO);
});

/** Bookings a second after each other: a return and a checkout at the same time would be one move, which is never undone. */
function inTurn(s: Pieces) {
    let now = NOW;
    const next = () => ({ now: now += 1000 });
    return {
        next,
        lend: async (itemId: number, unitId: number | null = null): Promise<number> => (await s.book((c) => checkOut(c, { itemId, checkedOutBy: 'Sam', quantity: 1, notes: null, unitId }), next())).record.id,
        intoCheck: async (itemId: number, quantity: number, unitId: number | null = null): Promise<number> => (await s.move(list([row(itemId, quantity, { unitId })], { locationId: s.returns }), next()), last(s, itemId)),
        back: async (record: number, unitId: number | null = null): Promise<RecordRow> => (await s.book((c) => checkIn(c, record, null, { unitId }), next())).record,
        writeOff: (unitId: number) => s.book((c) => writeOffFromShelf(c, { unitId, recordId: null, notes: null }), next()),
        undo: ({ id, checkedInAt }: RecordRow, unlink = false) => s.book((c) => reopen(c, { recordId: id, checkedInAt: apiDate(checkedInAt!), notes: null, unlink }), next()),
    };
}

books('the return from before is not undone after its piece was written off, also not with another piece in its place', async (s) => {
    const drill = s.reusable('Drill', 9), { next, lend, intoCheck, back, writeOff, undo } = inTurn(s);
    const [a, b, d, e] = ['A', 'B', 'D', 'E'].map((serial) => s.add(drill, serial)) as [number, number, number, number];
    // Lent and back, and released from check: each can be undone until its piece is written off
    for (const [unit, open] of [[a, await lend(drill, a)], [b, await intoCheck(drill, 1, b)]] as const) {
        await undo(await back(open));
        const again = await back(open);
        await writeOff(unit);
        assert.ok(s.counts(drill)[1]! > 0, 'pieces without a number are on the shelf');
        await s.refuses(() => undo(again), NO);
    }
    // The return said which piece it was, so it was that one, also when it would not be named any more
    const plain = await lend(drill), c = s.add(drill, 'C', { CreatedAt: LATER_TEXT }), named = await back(plain, c);
    await writeOff(c);
    for (const unlink of [false, true]) await s.refuses(() => undo(named, unlink), NO);
    // The same when the edit window said that the piece is gone. If only its number was removed, it is there still
    const gone = await back(await lend(drill, d)), kept = await back(await lend(drill, e));
    await s.book((change) => removeSerial(change, d, true), next());
    await s.refuses(() => undo(gone), NO);
    await s.book((change) => removeSerial(change, e, false), next());
    assert.deepEqual(s.counters(drill), { quantity: 5, checkedOut: 0, lost: 0 });
    await undo(kept);
    assert.deepEqual(s.counters(drill), { quantity: 5, checkedOut: 1, lost: 0 });
});

books('released at the same time as others: these come back into check without the piece that was written off since', async (s) => {
    const drill = s.reusable('Drill', 5), a = s.add(drill, 'A'), { next, intoCheck, writeOff, undo } = inTurn(s);
    const some = await intoCheck(drill, 2), numbered = await intoCheck(drill, 1, a);
    const { record } = await s.book((c) => { checkIn(c, numbered, null); return checkIn(c, some, null); }, next());
    await writeOff(a);
    await undo(record);
    assert.deepEqual(told(s, drill).slice(0, 2), [[some, 2, null, 'In check: Returns', 'open'], [numbered, 1, a, 'In check: Returns', 'back']]);
    assert.deepEqual(s.counters(drill), { quantity: 4, checkedOut: 2, lost: 0 });
});

books('lost and then written off is as it was: who lost it is said, and it is not marked as direct', async (s) => {
    const drill = s.reusable('Drill', 2), record = await s.out(drill);
    await s.lose(record);
    s.fresh();
    await s.book((c) => writeOffInCheck(c, { recordId: record, quantity: 1, notes: null, placeId: null, inCheck: 1 })).then(() => assert.fail(), () => undefined);
    await s.writeOff(record);
    assert.deepEqual(s.details(), ["1x 'Drill' written off (lost by 'Sam'), quantity is now 1"]);
    assert.ok(!('direct' in (s.messages()[0]![2] as object)));
    assert.equal(s.recordsOf(drill)[0]!['CheckedInAt'], NOW_TEXT);
    assert.ok(AT < NOW_TEXT);
});
