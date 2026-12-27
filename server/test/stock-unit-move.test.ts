// Lists of scanned items with a row about one piece with a serial number (#10, src/stock/move-unit.ts): every state of the piece
// with every target, and the question whose piece it was; and rows without a serial number beside such pieces (move.ts, check.ts).
import assert from 'node:assert/strict';
import { checkOutKit } from '../src/modules/kits/kit-book.ts';
import { sendOut } from '../src/modules/maintenance/maintenance.ts';
import { RowRefused, type ScanRow } from '../src/stock/move.ts';
import type { ScanResult } from '../src/stock/scan-requests.ts';
import { list, row } from './scan-helpers.ts';
import { rows, sql } from './stock-helpers.ts';
import { AT } from './stock-read-helpers.ts';
import { books, cameBack, type Pieces } from './unit-helpers.ts';

/** A number given after everything in the test went out: the piece may have been out before. */
const LATER = { CreatedAt: '2026-12-16 08:00:00' };
const BOOKED = { rows: 1, kitsBack: [] };

const lists = (s: Pieces) => {
    const second = s.shelf('Second'), shelf = s.shelf('Shelf B');
    sql(s.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (?)', second);
    const to = (more: Parameters<typeof list>[1]) => (item: number, unitId: number | null = null, options: Partial<ScanRow> = {}): Promise<ScanResult> =>
        s.move(list([row(item, 1, { unitId, ...options })], more));
    return {
        second, shelf,
        toKim: to({ to: 'Kim' }), back: to({}), onto: to({ locationId: shelf }), intoCheck: to({ locationId: s.returns }), intoSecond: to({ locationId: second }),
        /** What is out: who has it, how many, and of which piece. */
        away: (item: number): unknown[] => s.recordsOf(item).filter((r) => r['CheckedInAt'] === null).map((r) => [r['CheckedOutBy'], r['Quantity'], r['UnitId']]),
        kitOf: async (item: number, quantity: number): Promise<void> => {
            const kit = s.kit(`Case ${item}`, [[item, 1]]);
            await s.book((c) => checkOutKit(c, { kitId: kit, quantity, checkedOutBy: 'Bea', clientId: null, notes: null, allowPartialFallback: false, jobNumber: null }));
        },
        maintain: (item: number, quantity: number) => s.book((c) => sendOut(c, { itemId: item, quantity, vendorId: null, notes: null })),
        /** The place of the item itself. */
        home: (item: number): unknown => s.item(item)['Location'],
        shelfOf: (unit: number): unknown => s.unit(unit)['LocationId'],
    };
};
const RETURNS = 'In check: Returns', SECOND = 'In check: Second';
const whose = (serial: string): string => `Some pieces of Drill are out without a serial number. Choose where S/N ${serial} was.`;
const EVERY = 'Every available piece of Drill has a serial number. Scan the serial number.';
const ONLY_NUMBERED = 'Only pieces of Drill with a serial number are out. Scan the serial number.';

books('a free piece, nothing else out: to a person, into check, onto a shelf; without a target it is not checked out', async (s) => {
    const l = lists(s), drill = s.drill('Drill', 3), a = s.add(drill, 'A');
    await s.refuses(() => l.back(drill, a), 'Drill (S/N A) is not checked out. Scan a shelf or enter who gets it.');
    assert.deepEqual(await l.onto(drill, a), BOOKED);
    assert.deepEqual([l.shelfOf(a), l.home(drill), l.away(drill)], [l.shelf, 'Shelf A', []], 'only the piece moves');
    assert.deepEqual(await l.toKim(drill, a), BOOKED);
    assert.deepEqual(l.away(drill), [['Kim', 1, a]]);
    await l.back(drill, a);
    s.fresh();
    await l.intoCheck(drill, a);
    assert.deepEqual([l.away(drill), s.counters(drill).checkedOut, s.messages()], [[[RETURNS, 1, a]], 1, []]);
    assert.deepEqual(s.details(), ["1x 'Drill (S/N A)' put into check at 'Returns'"]);
});

books('a piece that is out: refused for a person, else it comes back, into check or onto a shelf of its own', async (s) => {
    const l = lists(s), drill = s.drill('Drill', 3), a = s.add(drill, 'A');
    await s.out(drill, a, { by: 'Anna' });
    await s.refuses(() => l.toKim(drill, a), 'S/N A is already checked out to Anna.');
    s.fresh();
    await l.back(drill, a);
    assert.deepEqual([l.away(drill), s.counters(drill).checkedOut, l.shelfOf(a)], [[], 0, null]);
    assert.deepEqual(s.details(), ["'Anna' checked in 1x 'Drill (S/N A)'"]);
    // Nothing else is on the shelf, and the page asked for all of them: still only this one moves
    await s.out(drill, null, { quantity: 2 });
    await s.out(drill, a, { by: 'Anna' });
    await l.onto(drill, a, { moveAll: true });
    assert.deepEqual([l.shelfOf(a), l.home(drill), l.away(drill)], [l.shelf, 'Shelf A', [['Sam', 2, null]]]);
    await s.out(drill, a, { by: 'Anna' });
    s.fresh();
    await l.intoCheck(drill, a);
    assert.deepEqual([l.away(drill), s.counters(drill).checkedOut, l.shelfOf(a)], [[['Sam', 2, null], [RETURNS, 1, a]], 3, l.shelf]);
    assert.deepEqual(s.details(), ["'Anna' checked in 1x 'Drill (S/N A)'", "1x 'Drill (S/N A)' put into check at 'Returns'"]);
    assert.deepEqual(s.messages().at(-1), ['notice', 'batch', { pushes: [{ out: false, item: 'Drill (S/N A)', who: 'Anna', quantity: 1, check: 'Returns' }] }]);
});

books('a piece in check: refused for a person and at its place, else its mark moves, or it is released', async (s) => {
    const l = lists(s), drill = s.drill('Drill', 3), a = s.add(drill, 'A');
    await l.intoCheck(drill, a);
    await s.refuses(() => l.toKim(drill, a), 'S/N A is in check. Release it first.');
    await s.refuses(() => l.intoCheck(drill, a), 'Drill (S/N A) is already in check at Returns.');
    s.fresh();
    await l.intoSecond(drill, a);
    assert.deepEqual([l.away(drill), s.records(drill).length, s.counters(drill).checkedOut], [[[SECOND, 1, a]], 1, 1]);
    assert.deepEqual(rows(s.file, 'SELECT LocationId FROM CheckRecords'), [{ LocationId: l.second }]);
    await l.back(drill, a);
    assert.deepEqual([l.away(drill), l.shelfOf(a), s.messages()], [[], null, []]);
    assert.deepEqual(s.details(), ["1x 'Drill (S/N A)' put into check at 'Second'", "1x 'Drill (S/N A)' checked and back in stock"]);
    await l.intoCheck(drill, a);
    await l.onto(drill, a);
    assert.deepEqual([l.away(drill), l.shelfOf(a), l.home(drill)], [[], l.shelf, 'Shelf A']);
});

books('a lost piece is refused everywhere; so are a removed one, one of another item and one of no reusable item', async (s) => {
    const l = lists(s), drill = s.drill('Drill', 3), a = s.add(drill, 'A'), removed = s.add(drill, 'R', { RetiredAt: AT });
    const saw = s.reusable('Saw', 1), other = s.add(saw, 'X'), screws = s.reusable('Screws', 5), old = s.add(screws, 'OLD');
    sql(s.file, 'UPDATE InventoryItems SET ItemType = 0 WHERE Id = ?', screws);
    const record = await s.out(drill, a);
    await s.lose(record);
    for (const target of [l.toKim, l.back, l.onto, l.intoCheck]) {
        for (const recordId of [null, 0, record]) await s.refuses(() => target(drill, a, { recordId }), 'S/N A is marked as lost. Mark it as found first.');
        await s.refuses(() => target(drill, removed), 'S/N R was removed from this item.');
        for (const unit of [other, 999, 0]) await s.refuses(() => target(drill, unit), 'This serial number no longer exists.');
        await s.refuses(() => target(screws, old), 'This serial number no longer exists.');
    }
});

books('a list: a piece counts 1 and is in it once; one refused row saves nothing', async (s) => {
    const l = lists(s), drill = s.drill('Drill', 4), a = s.add(drill, 'A'), b = s.add(drill, 'B');
    const send = (...scanned: ScanRow[]) => s.move(list(scanned, { locationId: l.shelf }));
    const numbered = (unitId: number, quantity = 1): ScanRow => row(drill, quantity, { unitId });
    const at = async (n: number, booking: () => Promise<unknown>, text: string): Promise<void> => {
        await s.refuses(booking, text);
        const error = await booking().catch((e: unknown) => e);
        assert.equal(error instanceof RowRefused ? error.row : null, n);
    };
    await at(1, () => send(numbered(a), numbered(b, 2)), 'The quantity of a piece with a serial number is always 1.');
    await at(2, () => send(numbered(a), numbered(b), numbered(a)), 'S/N A is in the list twice.');
    await at(1, () => send(numbered(a), numbered(999), numbered(999)), 'This serial number no longer exists.');
    assert.deepEqual(await send(numbered(a), numbered(b), row(drill)), { rows: 3, kitsBack: [] });
    // Two pieces and one without a number, in one list to a person
    await s.move(list([numbered(a), row(drill, 2), numbered(b)], { to: 'Kim' }));
    assert.deepEqual(l.away(drill), [['Kim', 1, a], ['Kim', 2, null], ['Kim', 1, b]]);
});

books('mixed stock: a SKU row and a piece each book their own', async (s) => {
    const l = lists(s), drill = s.drill('Drill', 4), a = s.add(drill, 'A'), b = s.add(drill, 'B');
    await s.out(drill, a, { by: 'Anna' });
    await s.out(drill, null, { by: 'Ben' });
    // Ben is the only one with pieces without a number, so nobody is asked
    await l.back(drill);
    assert.deepEqual(l.away(drill), [['Anna', 1, a]]);
    await s.out(drill, null, { by: 'Ben' });
    await l.intoCheck(drill);
    assert.deepEqual(l.away(drill), [['Anna', 1, a], [RETURNS, 1, null]]);
    // Both into check at one place: two groups. The SKU releases the one without a number
    await l.intoCheck(drill, a);
    await l.back(drill);
    assert.deepEqual(l.away(drill), [[RETURNS, 1, a]]);
    // More than one person has pieces without a number
    await s.out(drill, null, { by: 'Ben' });
    await s.out(drill, null, { by: 'Cem' });
    await s.refuses(() => l.back(drill), 'Several people have Drill. Choose whose it is.');
    assert.equal(l.shelfOf(b), null);
});

books('two pieces in check at one place: exactly one is released, by its number or by its record', async (s) => {
    const l = lists(s), drill = s.drill('Drill', 4), a = s.add(drill, 'A'), b = s.add(drill, 'B');
    const recordOf = (unit: number): number => Number(s.recordsOf(drill).findLast((r) => r['UnitId'] === unit)!['Id']);
    await l.intoCheck(drill, a);
    await s.out(drill, b);
    // A record that is named stands for its piece
    await l.intoCheck(drill, null, { recordId: recordOf(b) });
    assert.deepEqual(l.away(drill), [[RETURNS, 1, a], [RETURNS, 1, b]]);
    for (const [unit, serial] of [[a, 'A'], [b, 'B']] as const) {
        await s.refuses(() => l.intoCheck(drill, unit), `Drill (S/N ${serial}) is already in check at Returns.`);
        await s.refuses(() => l.intoCheck(drill, null, { recordId: recordOf(unit) }), `Drill (S/N ${serial}) is already in check at Returns.`);
    }
    // A SKU row beside them takes from the shelf, and is not told apart from them
    await l.intoCheck(drill);
    assert.deepEqual(l.away(drill), [[RETURNS, 1, a], [RETURNS, 1, b], [RETURNS, 1, null]]);
    await l.back(drill, b);
    await l.back(drill, null, { recordId: recordOf(a) });
    assert.deepEqual(l.away(drill), [[RETURNS, 1, null]]);
    // Two of a record of one piece do not exist, and for a person the record means nothing, as ever
    const out = await s.out(drill, a);
    await s.refuses(() => l.back(drill, null, { recordId: out, quantity: 2 }), 'The quantity of a piece with a serial number is always 1.');
    await l.toKim(drill, null, { recordId: out });
    assert.deepEqual(l.away(drill).at(-1), ['Kim', 1, null]);
});

books('a numbered piece is out, others are on the shelf: a SKU row means those on the shelf', async (s) => {
    const l = lists(s), drill = s.drill('Drill', 3), a = s.add(drill, 'A');
    await s.out(drill, a);
    await s.refuses(() => l.back(drill), 'Drill is not checked out. Scan a shelf or enter who gets it.');
    await l.onto(drill);
    assert.deepEqual([l.home(drill), l.away(drill)], ['Shelf B', [['Sam', 1, a]]]);
    await s.refuses(() => l.intoCheck(drill, null, { quantity: 4 }), 'Only 2 available. Cannot check out 4.');
    await l.intoCheck(drill, null, { quantity: 2 });
    assert.deepEqual(l.away(drill), [['Sam', 1, a], [RETURNS, 2, null]]);
    await s.refuses(() => l.intoCheck(drill), 'Drill is already in check at Returns.');
});

books('every other piece has a number too: a SKU row asks for the serial number', async (s) => {
    const l = lists(s), drill = s.drill('Drill', 2), a = s.add(drill, 'A'), b = s.add(drill, 'B');
    // Nothing is out: the shelf is the new place of the item, as ever
    await s.refuses(() => l.back(drill), 'Drill is not checked out. Scan a shelf or enter who gets it.');
    await l.onto(drill);
    assert.equal(l.home(drill), 'Shelf B');
    await s.refuses(() => l.intoCheck(drill), EVERY);
    await s.out(drill, a);
    for (const target of [l.back, l.onto]) await s.refuses(() => target(drill), ONLY_NUMBERED);
    await s.refuses(() => l.intoCheck(drill), EVERY);
    await s.refuses(() => l.toKim(drill), EVERY);
    await l.intoCheck(drill, a);
    await s.refuses(() => l.back(drill), ONLY_NUMBERED);
    await s.out(drill, b);
    await s.refuses(() => l.intoCheck(drill), 'Only 0 available. Cannot check out 1.');
    // Some without a number, but too few
    const saw = s.drill('Saw', 3);
    s.add(saw, 'X');
    s.add(saw, 'Y');
    await s.refuses(() => l.intoCheck(saw, null, { quantity: 2 }), 'Only 1 available without a serial number. Scan the serial numbers of the others.');
});

books('others are out without a number since after the numbers: a piece was on the shelf, without a question', async (s) => {
    const l = lists(s), drill = s.drill('Drill', 10);
    const units = Array.from({ length: 7 }, (_, i) => s.add(drill, `A${i}`));
    await s.out(drill, null, { quantity: 3 });
    assert.equal((await s.move(list(units.map((unitId) => row(drill, 1, { unitId })), { locationId: l.shelf }))).rows, 7);
    assert.deepEqual([units.map(l.shelfOf), l.away(drill)], [units.map(() => l.shelf), [['Sam', 3, null]]]);
    await s.refuses(() => l.back(drill, units[0]!), 'Drill (S/N A0) is not checked out. Scan a shelf or enter who gets it.');
    await l.intoCheck(drill, units[0]!);
    await l.toKim(drill, units[1]!);
    assert.deepEqual(l.away(drill), [['Sam', 3, null], [RETURNS, 1, units[0]], ['Kim', 1, units[1]]]);
});

books('a piece that may have been out before it got its number: the row asks, and the answer is booked', async (s) => {
    const l = lists(s), drill = s.drill('Drill', 10);
    const anna = await s.out(drill, null, { by: 'Anna', quantity: 2 });
    const [a, b, c, d] = ['A', 'B', 'C', 'D'].map((serial) => s.add(drill, serial, LATER)) as [number, number, number, number];
    for (const target of [l.back, l.onto, l.intoCheck, l.toKim]) await s.refuses(() => target(drill, a), whose('A'));
    // From Anna: her record gives one piece to that of the number, which comes back
    s.fresh();
    await l.onto(drill, a, { recordId: anna });
    assert.deepEqual([l.away(drill), l.shelfOf(a), s.counters(drill).checkedOut], [[['Anna', 1, null]], l.shelf, 1]);
    assert.deepEqual(s.details(), ["'Drill (S/N A)' is the piece held by 'Anna'", "'Anna' checked in 1x 'Drill (S/N A)'",
        "'Drill (S/N A)' moved from 'Shelf A' to 'Shelf B'"]);
    // From the shelf
    await l.intoCheck(drill, b, { recordId: 0 });
    assert.deepEqual(l.away(drill), [['Anna', 1, null], [RETURNS, 1, b]]);
    await s.refuses(() => l.back(drill, c, { recordId: 0 }), 'Drill (S/N C) is not checked out. Scan a shelf or enter who gets it.');
    await l.onto(drill, c, { recordId: 0 });
    // Its own shelf settles it, and so does a loan of its own
    await s.refuses(() => l.back(drill, c), 'Drill (S/N C) is not checked out. Scan a shelf or enter who gets it.');
    await s.refuses(() => l.toKim(drill, d, { recordId: anna }), 'S/N D is already checked out to Anna.');
    await l.toKim(drill, d, { recordId: 0 });
    await l.back(drill, d);
    await l.intoCheck(drill, d);
    // The answer does not fit what is there
    await s.refuses(() => l.back(drill, a, { recordId: 999 }), 'This checkout of Drill is no longer open.');
    await s.refuses(() => l.back(drill, a, { recordId: anna }), cameBack('A'));
    const kim = await s.out(drill, a, { by: 'Kim' });
    await s.refuses(() => l.back(drill, c, { recordId: kim }), 'This checkout already has a serial number.');
    for (const recordId of [0, anna, 999]) await s.refuses(() => l.back(drill, a, { recordId }), 'S/N A is already checked out to Kim.');
    await l.back(drill, a, { recordId: kim });
    assert.deepEqual(l.away(drill), [['Anna', 1, null], [RETURNS, 1, b], [RETURNS, 1, d]]);
});

books('nothing on the shelf: the only group is taken, of several the row asks', async (s) => {
    const l = lists(s), drill = s.drill('Drill', 4);
    const anna = await s.out(drill, null, { by: 'Anna', quantity: 3 });
    const [a, b] = ['A', 'B'].map((serial) => s.add(drill, serial, LATER)) as [number, number];
    await s.out(drill, a, { recordId: 0 });
    await l.intoCheck(drill, b);
    assert.deepEqual(l.away(drill), [['Anna', 2, null], ['Sam', 1, a], [RETURNS, 1, b]]);
    const c = s.add(drill, 'C', LATER);
    await l.intoCheck(drill, null, { recordId: anna });
    for (const target of [l.back, l.onto, l.intoCheck]) await s.refuses(() => target(drill, c), whose('C'));
    // It was not on the shelf, as nothing is
    await s.refuses(() => l.onto(drill, c, { recordId: 0 }), 'S/N C cannot be handed out: nothing of Drill is available. Return the piece first.');
    // One of those in check without a number: there already, or released
    const held = Number(s.recordsOf(drill).at(-1)!['Id']);
    await s.refuses(() => l.intoCheck(drill, c, { recordId: held }), 'Drill (S/N C) is already in check at Returns.');
    await l.onto(drill, c, { recordId: held });
    assert.deepEqual([l.away(drill), l.shelfOf(c)], [[['Anna', 1, null], ['Sam', 1, a], [RETURNS, 1, b]], l.shelf]);
});

books('several of one group in check, all named by the same record: each is one of its pieces', async (s) => {
    const l = lists(s), drill = s.drill('Drill', 5);
    for (const by of ['Anna', 'Ben', 'Cem']) {
        await s.out(drill, null, { by });
        await l.intoCheck(drill);
    }
    const [first] = s.recordsOf(drill).filter((r) => r['CheckedInAt'] === null).map((r) => Number(r['Id'])) as [number];
    const units = ['A', 'B', 'C'].map((serial) => s.add(drill, serial, LATER));
    await s.move(list(units.map((unitId) => row(drill, 1, { unitId, recordId: first })), { locationId: l.second }));
    assert.deepEqual(l.away(drill).map((r) => (r as unknown[]).slice(0, 2)), Array(3).fill([SECOND, 1]));
    assert.deepEqual(new Set(l.away(drill).map((r) => (r as unknown[])[2])), new Set(units));
    // Of a group in check the piece is one that went in after it was last back
    const saw = s.drill('Saw', 2);
    await l.intoCheck(saw, null, { quantity: 1 });
    await s.move(list([row(saw, 1, { recordId: 0 })], { locationId: s.returns }));
    const x = s.add(saw, 'X', LATER);
    const [old, fresh] = s.recordsOf(saw).map((r) => Number(r['Id'])) as [number, number];
    sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = ?', AT, old);
    sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = ?', '2026-12-10 08:00:00', fresh);
    sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, UnitId) VALUES (?, 'Kim', 1, ?, '2026-12-01 08:00:00', 0, ?)`, saw, AT, x);
    await l.back(saw, x);
    assert.deepEqual(s.records(saw).slice(0, 2), [[old, 1, null, 'out'], [fresh, 1, x, 'back']]);
});

books('pieces taken by count: out of a kit the number comes back with it; from maintenance nothing goes into check', async (s) => {
    const l = lists(s), drill = s.drill('Drill', 2), a = s.add(drill, 'A'), b = s.add(drill, 'B');
    await l.kitOf(drill, 2);
    await s.refuses(() => l.toKim(drill, a), 'S/N A cannot be handed out: nothing of Drill is available. Return the piece first.');
    assert.deepEqual(await l.intoCheck(drill, a), BOOKED);
    const kit = Number(rows(s.file, "SELECT Id FROM InventoryItems WHERE lower(Name) LIKE lower('Case%')")[0]!['Id']);
    assert.deepEqual(await l.onto(drill, b), { rows: 1, kitsBack: [{ kitId: kit, name: `Case ${drill}` }] });
    assert.deepEqual([l.away(drill), l.shelfOf(b)], [[[RETURNS, 1, a]], l.shelf]);
    const pump = s.drill('Pump', 2), p = s.add(pump, 'P');
    await l.maintain(pump, 2);
    await s.refuses(() => l.intoCheck(pump, p), 'S/N P cannot be handed out: nothing of Pump is available.');
    await s.refuses(() => l.back(pump, p), 'Pump (S/N P) is not checked out. Scan a shelf or enter who gets it.');
    await l.onto(pump, p);
    assert.equal(l.shelfOf(p), l.shelf);
});

books('a record whose number was removed counts as one without a number', async (s) => {
    const l = lists(s), drill = s.drill('Drill', 3), a = s.add(drill, 'A'), old = s.add(drill, 'OLD');
    await l.intoCheck(drill, old);
    sql(s.file, 'UPDATE ItemUnits SET RetiredAt = ? WHERE Id = ?', AT, old);
    await l.intoCheck(drill, null, { recordId: 0 });
    assert.deepEqual(s.counts(drill), [1, 0, 2]);
    await l.back(drill, null, { quantity: 2 });
    assert.deepEqual([l.away(drill), s.counts(drill)], [[], [1, 2, 0]]);
    assert.equal(l.shelfOf(a), null);
});

books('the same list sent again gets its answer, and books nothing twice', async (s) => {
    const l = lists(s), drill = s.drill('Drill', 3), a = s.add(drill, 'A');
    await s.out(drill, a);
    const back = list([row(drill, 1, { unitId: a })], { locationId: l.shelf });
    const answers = await Promise.all([1, 2, 3].map(() => s.move(back)));
    assert.deepEqual([answers, s.counters(drill).checkedOut, l.shelfOf(a)], [[BOOKED, BOOKED, BOOKED], 0, l.shelf]);
    // Ten lists for one piece: one gets it
    const taken = await Promise.allSettled(Array.from({ length: 10 }, () => l.toKim(drill, a)));
    assert.equal(taken.filter((r) => r.status === 'fulfilled').length, 1);
    assert.deepEqual(l.away(drill), [['Kim', 1, a]]);
});

/** A piece without a number of each of these people is put into check at Returns; the Ids of their records, the oldest first. */
const held = async (s: Pieces, item: number, people: readonly string[]): Promise<number[]> => {
    for (const by of people) {
        await s.out(item, null, { by });
        await s.check(item);
    }
    return s.recordsOf(item).filter((r) => r['CheckedInAt'] === null).map((r) => Number(r['Id']));
};

books('a SKU row and a piece from one group in check, both named by its oldest record: booked in either order', async (s) => {
    const l = lists(s);
    for (const locationId of [null, l.shelf, l.second]) for (const pieceFirst of [false, true]) {
        const drill = s.drill('Drill', 3), [oldest] = await held(s, drill, ['Anna', 'Ben', 'Cem']) as [number], a = s.add(drill, `A${drill}`, LATER);
        const scanned = [row(drill, 1, { recordId: oldest }), row(drill, 1, { unitId: a, recordId: oldest })];
        assert.deepEqual(await s.move(list(pieceFirst ? scanned.toReversed() : scanned, { locationId })), { rows: 2, kitsBack: [] });
        const left = l.away(drill) as unknown[][];
        assert.deepEqual(left.filter(([who]) => who === RETURNS), [[RETURNS, 1, null]]);
        assert.deepEqual(left.filter(([who]) => who === SECOND).map((r) => r[2]).sort(), locationId === l.second ? [a, null].sort() : []);
        assert.equal(l.shelfOf(a), locationId === l.shelf ? l.shelf : null);
    }
    // More rows than pieces there: refused for that, also when the first row only moved them to another place
    const saw = s.drill('Saw', 3), [only] = await held(s, saw, ['Anna']) as [number], x = s.add(saw, 'X', LATER);
    const both = [row(saw, 1, { recordId: only }), row(saw, 1, { unitId: x, recordId: only })];
    for (const locationId of [null, l.second]) for (const scanned of [both, both.toReversed()])
        await s.refuses(() => s.move(list(scanned, { locationId })), 'Only 1 in check at Returns.');
});

books('of a group in check, a record of a piece whose number was removed is the last to get another one', async (s) => {
    const l = lists(s), drill = s.drill('Drill', 4), x = s.add(drill, 'X');
    await l.intoCheck(drill, x);
    const old = Number(s.recordsOf(drill)[0]!['Id']);
    s.add(drill, 'Z');
    sql(s.file, 'UPDATE ItemUnits SET RetiredAt = ? WHERE Id = ?', AT, x);
    await l.intoCheck(drill, null, { recordId: 0 });
    const plain = Number(s.recordsOf(drill)[1]!['Id']), y = s.add(drill, 'Y', LATER);
    await l.back(drill, y, { recordId: old });
    assert.deepEqual(s.records(drill), [[old, 1, x, 'out'], [plain, 1, y, 'back']]);
});

books('two pieces of one group in check, one of which fits only one record: each gets its own in either order', async (s) => {
    const l = lists(s);
    for (const locationId of [null, l.shelf, l.second]) for (const wideFirst of [false, true]) {
        // R1 is that of a removed number, so it is the last choice; X came back after R1 began, so only R2 can be its own
        const drill = s.drill('Drill', 4), old = s.add(drill, `OLD${drill}`);
        await l.intoCheck(drill, old);
        const x = s.add(drill, `X${drill}`), y = s.add(drill, `Y${drill}`, LATER);
        await l.intoCheck(drill, null, { recordId: 0 });
        const [r1, r2] = s.recordsOf(drill).map((r) => Number(r['Id'])) as [number, number];
        sql(s.file, 'UPDATE ItemUnits SET RetiredAt = ? WHERE Id = ?', AT, old);
        sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = ?', AT, r1);
        sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = ?', '2026-12-10 08:00:00', r2);
        sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, UnitId) VALUES (?, 'Kim', 1, ?, '2026-12-05 08:00:00', 0, ?)`, drill, AT, x);
        const both = [y, x].map((unitId) => row(drill, 1, { unitId, recordId: r1 }));
        assert.equal((await s.move(list(wideFirst ? both : both.toReversed(), { locationId }))).rows, 2);
        assert.deepEqual(s.records(drill).filter((r) => r[0] === r1 || r[0] === r2).map((r) => [r[0], r[2]]), [[r1, y], [r2, x]]);
        assert.deepEqual(l.away(drill).map((r) => (r as unknown[])[0]), locationId === l.second ? [SECOND, SECOND] : []);
    }
});

books('what a row put into check is no choice for a later row of the list: booked in either order', async (s) => {
    const l = lists(s);
    for (const pieceFirst of [false, true]) {
        const drill = s.drill('Drill', 2);
        await s.out(drill, null, { by: 'Anna', quantity: 2 });
        const a = s.add(drill, `A${drill}`, LATER), scanned = [row(drill), row(drill, 1, { unitId: a })];
        await s.move(list(pieceFirst ? scanned.toReversed() : scanned, { locationId: s.returns }));
        assert.deepEqual(new Set(l.away(drill).map((r) => JSON.stringify(r))), new Set([[RETURNS, 1, null], [RETURNS, 1, a]].map((r) => JSON.stringify(r))));
    }
    // Both rows mean the only one Anna has: the one without a number is too much in either order, and not taken from somewhere else
    for (const pieceFirst of [false, true]) {
        const saw = s.drill('Saw', 1);
        await s.out(saw, null, { by: 'Anna' });
        const x = s.add(saw, `X${saw}`, LATER), scanned = [row(saw), row(saw, 1, { unitId: x })];
        const error = await s.move(list(pieceFirst ? scanned.toReversed() : scanned, { locationId: l.second })).catch((e: unknown) => e);
        assert.ok(error instanceof RowRefused && error.row === (pieceFirst ? 1 : 0), String(error));
        assert.deepEqual(l.away(saw), [['Anna', 1, null]]);
    }
});

books('a piece that came back since the only loan began was on the shelf, also when nothing is available', async (s) => {
    const l = lists(s), drill = s.drill('Drill', 3), a = s.add(drill, 'A');
    await s.out(drill, null, { by: 'Anna' });
    await s.back(await s.out(drill, a));
    await l.maintain(drill, 2);
    await s.refuses(() => l.back(drill, a), 'Drill (S/N A) is not checked out. Scan a shelf or enter who gets it.');
    await l.onto(drill, a);
    assert.deepEqual([l.shelfOf(a), l.away(drill)], [l.shelf, [['Anna', 1, null]]]);
});

books('what was on the shelf is decided before the list: every piece of a kit comes back in one list', async (s) => {
    const l = lists(s);
    for (const locationId of [null, l.shelf, s.returns]) {
        const drill = s.drill('Drill', 2), units = [s.add(drill, `A${drill}`), s.add(drill, `B${drill}`)];
        await l.kitOf(drill, 2);
        const answer = await s.move(list(units.map((unitId) => row(drill, 1, { unitId })), { locationId }));
        assert.deepEqual([answer.rows, answer.kitsBack.map((k) => k.name)], [2, [`Case ${drill}`]]);
        assert.deepEqual(l.away(drill), locationId === s.returns ? units.map((unit) => [RETURNS, 1, unit]) : []);
    }
    const drill = s.drill('Drill', 2), anna = await s.out(drill, null, { by: 'Anna', quantity: 2 }), a = s.add(drill, 'A'), b = s.add(drill, 'B');
    await s.refuses(() => s.move(list([row(drill, 1, { unitId: a, recordId: anna }), row(drill, 1, { unitId: b, recordId: 0 })], { locationId: l.shelf })),
        'S/N B cannot be handed out: nothing of Drill is available. Return the piece first.');
    // Nothing was on the shelf, so the scanned one is the new place of the item, whichever row comes first
    for (const pieceFirst of [false, true]) {
        const saw = s.drill('Saw', 2), x = s.add(saw, `X${saw}`);
        await s.out(saw, x);
        await s.out(saw, null, { by: 'Ben' });
        const scanned = [row(saw), row(saw, 1, { unitId: x })];
        await s.move(list(pieceFirst ? scanned.toReversed() : scanned, { locationId: l.shelf }));
        assert.deepEqual([l.away(saw), l.home(saw), l.shelfOf(x)], [[], 'Shelf B', null]);
    }
});

books('a record of a numbered piece stands for the piece: in the list twice, or ended since', async (s) => {
    const l = lists(s), drill = s.drill('Drill', 3), a = s.add(drill, 'A'), record = await s.out(drill, a);
    const byUnit = row(drill, 1, { unitId: a }), byRecord = row(drill, 1, { recordId: record });
    for (const scanned of [[byUnit, byRecord], [byRecord, byUnit], [byRecord, byRecord]]) for (const locationId of [null, l.shelf, s.returns])
        await s.refuses(() => s.move(list(scanned, { locationId })), 'S/N A is in the list twice.');
    // For a person the record means nothing: the piece, and one without a number
    await s.back(record);
    await s.move(list([byUnit, byRecord], { to: 'Kim' }));
    assert.deepEqual(l.away(drill), [['Kim', 1, a], ['Kim', 1, null]]);
    // Somebody else returned it just before: the pieces nobody scanned stay where they are
    const saw = s.drill('Saw', 3), x = s.add(saw, 'X'), ended = await s.out(saw, x);
    await s.back(ended);
    for (const target of [l.back, l.onto, l.intoCheck]) await s.refuses(() => target(saw, null, { recordId: ended }), 'This checkout of Saw is no longer open.');
    // Every piece has a number: a SKU row asks also after the row of the one that was out
    const pump = s.drill('Pump', 2), p = s.add(pump, 'P');
    s.add(pump, 'Q');
    await s.out(pump, p);
    for (const scanned of [[row(pump), row(pump, 1, { unitId: p })], [row(pump, 1, { unitId: p }), row(pump)]])
        await s.refuses(() => s.move(list(scanned, { locationId: l.shelf })), ONLY_NUMBERED.replace('Drill', 'Pump'));
});

books('only numbered pieces are on the shelf: a SKU row into check means the pieces without a number that are in check', async (s) => {
    const l = lists(s), drill = s.drill('Drill', 2);
    await l.intoCheck(drill);
    const a = s.add(drill, 'A');
    assert.deepEqual(s.counts(drill), [1, 0, 1]);
    await s.refuses(() => l.intoCheck(drill), 'Drill is already in check at Returns.');
    await l.intoSecond(drill);
    assert.deepEqual([l.away(drill), l.shelfOf(a)], [[[SECOND, 1, null]], null]);
});

books('a list to a client: the loan of the piece has the client and the job number', async (s) => {
    const drill = s.drill('Drill', 2), a = s.add(drill, 'A');
    sql(s.file, "INSERT INTO Clients (Id, FirstName, LastName, CreatedAt, UpdatedAt) VALUES (5, 'Ada', 'Example', ?, ?)", AT, AT);
    await s.move(list([row(drill, 1, { unitId: a })], { clientId: 5, jobNumber: 'J-7' }));
    assert.deepEqual(s.recordsOf(drill).map((r) => [r['CheckedOutBy'], r['ClientId'], r['JobNumber'], r['UnitId']]), [['Ada Example', 5, 'J-7', a]]);
});

books('the record in check keeps the number that was removed while the piece was out', async (s) => {
    const l = lists(s), drill = s.drill('Drill', 3), a = s.add(drill, 'A');
    await s.out(drill, a);
    sql(s.file, 'UPDATE ItemUnits SET RetiredAt = ? WHERE Id = ?', AT, a);
    s.fresh();
    await l.intoCheck(drill);
    assert.deepEqual(l.away(drill), [[RETURNS, 1, a]]);
    assert.deepEqual(s.details(), ["'Sam' checked in 1x 'Drill (S/N A)'", "1x 'Drill (S/N A)' put into check at 'Returns'"]);
});
