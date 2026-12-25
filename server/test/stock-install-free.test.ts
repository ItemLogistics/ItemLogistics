// Which of the free pieces with a serial number come from the shelf when a list installs them (#11, divide in src/stock/move-unit.ts), while
// others of their item are out without a number: what certainly is another piece is no room for one that can only be out, and the
// order of the rows makes no difference. The same look at a return, which asks instead.
import assert from 'node:assert/strict';
import { canBeThere, certainlyThere, freePieces, maybeInKit, maybeOut, unitById } from '../src/stock/units.ts';
import { itemById } from '../src/stock/item-row.ts';
import { hasPlace } from '../src/stock/machines.ts';
import type { ScanRow } from '../src/stock/move.ts';
import { list, row } from './scan-helpers.ts';
import { installs, L, told, type Fixture } from './machine-helpers.ts';
import { sql } from './stock-helpers.ts';

interface Piece { readonly item: number; readonly unit: number }
const EARLY = '2026-12-01 08:00:00', NUMBERED = '2026-12-05 08:00:00', LATER = '2026-12-10 08:00:00';
const orders = <X>(of: readonly X[]): X[][] => (of.length < 2 ? [[...of]] : of.flatMap((x, i) => orders(of.filter((_, j) => j !== i)).map((rest) => [x, ...rest])));

/** An item of which these people have some without a number since before its pieces got theirs. */
async function fans(s: Fixture, name: string, quantity: number, serials: readonly string[], loans: readonly (readonly [by: string, quantity: number])[]): Promise<{ item: number; loans: number[]; pieces: Piece[] }> {
    const item = s.drill(name, quantity), ids: number[] = [];
    for (const [by, many] of loans) ids.push(await s.out(item, null, { by, quantity: many }));
    for (const id of ids) sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = ?', EARLY, id);
    return { item, loans: ids, pieces: serials.map((serial) => ({ item, unit: s.add(item, `${name}-${serial}`, { CreatedAt: NUMBERED }) })) };
}
/** Lent and back since: so it is on the shelf. */
const wasOut = async (s: Fixture, { item, unit }: Piece): Promise<unknown> => s.back(await s.out(item, unit, { by: 'Kim' }));
/** Who has what of an item: holder, piece and quantity of the open records, in any order of them. */
const open = (s: Fixture, item: number): unknown[] => s.recordsOf(item).filter((r) => r['CheckedInAt'] === null).map((r) => [r['CheckedOutBy'], r['UnitId'], r['Quantity']].join(' ')).sort();

installs('F1 is on the shelf, so F2 can only be the one Sam has: both in either order, and F2 alone', async (s) => {
    for (const [i, rows] of [[0, 1], [1, 0], [1]].entries()) {
        const { item, loans: [sam], pieces } = await fans(s, `Fan ${i}`, 2, ['F1', 'F2'], [['Sam', 1]]);
        await wasOut(s, pieces[0]!);
        await s.into(s.laptop.ref, rows.map((n) => s.piece(pieces[n]!)));
        const record = s.recordsOf(item).find((r) => r['Id'] === sam)!;
        assert.deepEqual([record['UnitId'], record['CheckedInAt'] !== null], [pieces[1]!.unit, true], 'the loan of Sam has ended');
        assert.deepEqual(open(s, item), rows.map((n) => `${L} ${pieces[n]!.unit} 1`).sort());
    }
});

installs('the order of the rows makes no difference: what needs the shelf gets it', async (s) => {
    let n = 0;
    /** What is open after each order of these rows. */
    const results = async (quantity: number, serials: readonly string[], loans: Parameters<typeof fans>[4], rowsOf: (f: Awaited<ReturnType<typeof fans>>) => ScanRow[], before: (f: Awaited<ReturnType<typeof fans>>) => Promise<unknown>): Promise<Set<string>> => {
        const seen = new Set<string>();
        for (const order of orders(rowsOf(await fans(s, `None ${++n}`, quantity, serials, loans)).map((_, i) => i))) {
            const f = await fans(s, `Item ${++n}`, quantity, serials, loans), rows = rowsOf(f);
            await before(f);
            let refused = '';
            await s.into(s.laptop.ref, order.map((i) => rows[i]!)).catch((e: Error) => { refused = e.message; });
            const name = (text: unknown): string => f.pieces.reduce((x, { unit }, i) => x.replace(` ${unit} `, ` #${i + 1} `), String(text));
            seen.add(JSON.stringify([refused.replaceAll(`Item ${n}`, 'Item'), open(s, f.item).map(name).sort()]));
        }
        return seen;
    };
    const all = (f: { pieces: Piece[] }): ScanRow[] => f.pieces.map((p) => s.piece(p)), nothing = async (): Promise<void> => undefined;
    const inside = (...pieces: number[]): string[] => pieces.map((i) => `${L} #${i} 1`);
    // The first came back before Bea took hers, so only she can have it; the other one can be with both, so it gets the shelf
    assert.deepEqual([...await results(3, ['1', '2'], [['Sam', 1], ['Bea', 1]], all, async ({ item, loans, pieces }) => {
        await wasOut(s, pieces[0]!);
        sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = ?', '2027-01-01 08:00:00', loans[1]!);
        sql(s.file, 'UPDATE ItemUnits SET CreatedAt = ? WHERE InventoryItemId = ?', '2027-01-02 08:00:00', item);
    })], [JSON.stringify(['', [...inside(1, 2), 'Sam  1']])]);
    // Three pieces, two of them with Sam: the shelf for one, his loan for the others
    assert.deepEqual([...await results(3, ['1', '2', '3'], [['Sam', 2]], all, nothing)], [JSON.stringify(['', inside(1, 2, 3)])]);
    // One row says that its piece was on the shelf: then the other one was not
    assert.deepEqual([...await results(2, ['1', '2'], [['Sam', 1]], ({ pieces }) => [s.piece(pieces[0]!), s.piece(pieces[1]!, 0)], nothing)], [JSON.stringify(['', inside(1, 2)])]);
    // One without a number beside them is from the shelf, or from Sam, but no numbered piece is left without a place
    assert.equal((await results(4, ['1', '2'], [['Sam', 1]], (f) => [...all(f), row(f.item)], ({ pieces }) => wasOut(s, pieces[0]!))).size, 1);
    // F2 is with Sam or Bea, and nothing on the shelf can be it: asked in any order
    assert.deepEqual([...await results(3, ['1', '2'], [['Sam', 1], ['Bea', 1]], all, ({ pieces }) => wasOut(s, pieces[0]!))].map((x) => (JSON.parse(x) as string[])[0]),
        ['Some pieces of Item are out without a serial number. Choose where S/N Item-2 was.']);
});

installs('a row that says its piece was on the shelf uses up that room: the other piece is from the loan', async (s) => {
    for (const swap of [false, true]) {
        // A is on the shelf, beside one other piece: that is B, as its row says
        const { item, loans: [sam], pieces: [a, b, c] } = await fans(s, `Fan ${swap}`, 4, ['A', 'B', 'C'], [['Sam', 2]]);
        await wasOut(s, a!);
        await s.into(s.laptop.ref, [s.piece(b!, 0), s.piece(c!)][swap ? 'reverse' : 'slice']());
        assert.deepEqual(open(s, item), [`${L} ${b!.unit} 1`, `${L} ${c!.unit} 1`, 'Sam  1'].sort());
        assert.deepEqual(s.recordsOf(item).filter((r) => r['UnitId'] === c!.unit).map((r) => [r['CheckedOutBy'], r['CheckedInAt'] !== null]), [['Sam', true], [L, false]]);
        assert.equal(s.recordsOf(item).find((r) => r['Id'] === sam)!['UnitId'], null);
    }
});

installs('one of a kit is lost, and it is not known which: F1 may be it, so F2 is on the shelf and the loan of Sam stays', async (s) => {
    for (const shelf of [false, true]) {
        const { item, loans: [sam], pieces: [f1, f2] } = await fans(s, `Fan ${shelf}`, 3, ['F1', 'F2'], [['Sam', 1]]);
        if (shelf) await s.place(item, f1!.unit, s.shelf('Shelf B'));
        else await wasOut(s, f1!);
        s.kitOut(`Case ${shelf}`, [item]);
        const part = Number(s.recordsOf(item).at(-1)!['Id']);
        sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = ?', '2027-02-01 08:00:00', part);
        await s.lose(part);
        s.fresh();
        await s.into(s.laptop.ref, [s.piece(f2!)]);
        const record = s.recordsOf(item).find((r) => r['Id'] === sam)!;
        assert.deepEqual([record['UnitId'], record['CheckedInAt'], s.counters(item).checkedOut], [null, null, 2]);
        assert.deepEqual(open(s, item), ['Sam  1', `${L} ${f2!.unit} 1`].sort());
        assert.deepEqual(s.messages().filter((m) => (m as unknown[])[1] === 'item.checkin'), []);
    }
});

installs('one in maintenance: it is not known which, so the shelf has room as long as there are more places than certain pieces', async (s) => {
    const inService = (item: number): void => sql(s.file, 'UPDATE InventoryItems SET OutForMaintenanceCount = 1 WHERE Id = ?', item);
    for (const swap of [false, true]) {
        // Of F1 and F2 one is in maintenance and one on the shelf, so F3 is with Sam
        const { item, pieces: [f1, f2, f3] } = await fans(s, `Fan ${swap}`, 3, ['F1', 'F2', 'F3'], [['Sam', 1]]);
        for (const piece of [f1!, f2!]) await wasOut(s, piece);
        inService(item);
        await s.into(s.laptop.ref, [f3!, f1!].map((p) => s.piece(p))[swap ? 'reverse' : 'slice']());
        assert.deepEqual(open(s, item), [f1!, f3!].map(({ unit }) => `${L} ${unit} 1`).sort());
        await s.refuses(() => s.into(s.laptop.ref, [s.piece(f2!)]), `S/N Fan ${swap}-F2 cannot be handed out: nothing of Fan ${swap} is available.`);
        // F1 may be in maintenance, and F2 on the shelf
        const { item: saw, loans: [sam], pieces: [g1, g2] } = await fans(s, `Saw ${swap}`, 3, ['G1', 'G2', 'G3'], [['Sam', 1]]);
        await wasOut(s, g1!);
        inService(saw);
        await s.into(s.laptop.ref, [s.piece(g2!)]);
        assert.deepEqual(s.recordsOf(saw).find((r) => r['Id'] === sam)!['CheckedInAt'], null);
    }
    sql(s.file, 'UPDATE InventoryItems SET OutForMaintenanceCount = 0');
});

installs('a kit took one by count after they got their numbers: the one that came back since is not it', async (s) => {
    for (const swap of [false, true]) {
        const { item, pieces: [f1, f2] } = await fans(s, `Fan ${swap}`, 2, ['F1', 'F2'], []), { kit } = s.kitOut(`Case ${swap}`, [item]);
        sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE InventoryItemId = ?', LATER, item);
        await wasOut(s, f1!);
        assert.deepEqual(await s.into(s.laptop.ref, (swap ? [f2!] : [f2!, f1!]).map((p) => s.piece(p))), { rows: swap ? 1 : 2, kitsBack: [{ kitId: kit, name: `Case ${swap}` }] });
        assert.equal(told(s, item).filter((r) => (r as unknown[])[3] === 'open').length, swap ? 1 : 2);
    }
});

installs('what is in this machine already is not taken from the shelf either; a machine whose place is certainly taken has none', async (s) => {
    const dock = s.drill('Dock', 2);
    await s.into(s.laptop.ref, [row(dock)]);
    sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE InventoryItemId = ?', EARLY, dock);
    const [d1, d2] = ['D1', 'D2'].map((serial) => ({ item: dock, unit: s.add(dock, serial, { CreatedAt: NUMBERED }) }));
    await wasOut(s, d1!);
    await s.refuses(() => s.into(s.laptop.ref, [s.piece(d2!)]), `Dock (S/N D2) is already installed in ${L}.`);
    // D1 lies on the shelf, so D2 is the one in the laptop
    await s.refuses(() => s.into({ kind: 'own', id: d2!.unit }, [s.piece(s.laptop)]), `${L} cannot be installed in Dock (S/N D2), because Dock (S/N D2) is inside ${L}.`);
    await s.into({ kind: 'own', id: d1!.unit }, [s.piece(s.laptop)]);
    assert.equal(s.read((db) => hasPlace(db, { kind: 'own', id: d2!.unit })), true);
});

installs('which pieces are certainly there: the same rules as for a single one', async (s) => {
    const { item, pieces } = await fans(s, 'Fan', 9, ['back', 'open', 'shelf', 'said', 'lent', 'lost', 'new'], [['Sam', 1]]);
    const [back, , shelf, said, lent, lost, fresh] = pieces.map((p) => p.unit) as [number, number, number, number, number, number, number];
    await wasOut(s, pieces[0]!);
    await s.place(item, shelf, s.shelf('Shelf B'));
    sql(s.file, `INSERT INTO ActivityLogs (Username, Action, EntityType, EntityId, Details, Timestamp) VALUES ('alex', 'UnitAdded', 'InventoryItem', ?, ?, ?)`, item,
        "Added serial number 'Fan-said' to 'Fan', which was not checked out", NUMBERED);
    await s.out(item, lent);
    await s.lose(await s.out(item, lost));
    sql(s.file, 'UPDATE ItemUnits SET CreatedAt = ? WHERE Id = ?', '2026-11-01 08:00:00', fresh);
    const look = (): number[] => s.read((db) => {
        const there = certainlyThere(db, item);
        for (const { id } of freePieces(db, item)) {
            const piece = unitById(db, id)!;
            assert.equal(there.has(id), !maybeOut(db, piece) && !maybeInKit(db, piece), piece.serialNumber);
            assert.equal(canBeThere(db, itemById(db, item)!, piece), true, 'more is there than that');
        }
        return [...there].sort((a, b) => a - b);
    });
    assert.deepEqual(look(), [back, shelf, said, fresh].sort((a, b) => a - b));
    s.kitOut('Case', [item]);
    sql(s.file, "UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE CheckedOutBy = 'Bea'", LATER);
    assert.deepEqual(look(), [back]);
    // The piece of the kit is lost now: it can still be any of the same ones
    const part = Number(s.recordsOf(item).find((r) => r['CheckedOutBy'] === 'Bea')!['Id']);
    await s.lose(part);
    assert.deepEqual(s.read((db) => [...certainlyThere(db, item)]), [back]);
});

installs('a return and a loan: the first asks as long as something is on the shelf, in any order; the second is as it was', async (s) => {
    const { item, loans: [sam], pieces: [f1, f2] } = await fans(s, 'Fan', 2, ['F1', 'F2'], [['Sam', 1]]), to = { locationId: s.shelf('Shelf B') };
    await wasOut(s, f1!);
    const where = 'Some pieces of Fan are out without a serial number. Choose where S/N Fan-F2 was.';
    for (const rows of [[f2!], [f1!, f2!], [f2!, f1!]]) await s.refuses(() => s.move(list(rows.map((p) => s.piece(p)), to)), where);
    for (const rows of orders([s.piece(f1!), s.piece(f2!, sam)])) {
        await s.move(list(rows, to));
        assert.deepEqual([open(s, item), s.unit(f1!.unit)['LocationId'], s.unit(f2!.unit)['LocationId']], [[], to.locationId, to.locationId]);
        sql(s.file, 'UPDATE CheckoutRecords SET CheckedInAt = NULL, UnitId = NULL WHERE Id = ?', sam!);
        sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = 1 WHERE Id = ?', item);
        sql(s.file, 'UPDATE ItemUnits SET LocationId = NULL WHERE Id = ?', f2!.unit);
    }
    await s.move(list([s.piece(f1!)], { to: 'Ada' }));
    await s.refuses(() => s.move(list([s.piece(f2!)], { to: 'Ada' })), 'S/N Fan-F2 cannot be handed out: nothing of Fan is available. Return the piece first.');
});
