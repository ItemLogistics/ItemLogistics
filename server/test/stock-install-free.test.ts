// Where the free pieces with a serial number come from when a list installs them (#11, src/stock/unit-places.ts), while others of their
// item are out without a number: what certainly is another piece is no room for one that can only be out, and the order of the rows
// makes no difference. A piece that can be from two places is asked for, and nothing is booked.
import assert from 'node:assert/strict';
import { availableOf, itemById } from '../src/stock/item-row.ts';
import { hasPlace } from '../src/stock/install.ts';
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
const wasOut = async (s: Fixture, { item, unit }: Piece): Promise<unknown> => s.back(await s.out(item, unit, { by: 'Kim', recordId: 0 }));
const asks = (name: string, serial: string): string => `Some pieces of ${name} are out without a serial number. Choose where S/N ${name}-${serial} was.`;
/** Who has what of an item: holder, piece and quantity of the open records, in any order of them. */
const open = (s: Fixture, item: number): unknown[] => s.recordsOf(item).filter((r) => r['CheckedInAt'] === null).map((r) => [r['CheckedOutBy'], r['UnitId'], r['Quantity']].join(' ')).sort();

const itemAvailable = (s: Fixture, item: number): number => s.read((db) => availableOf(itemById(db, item)!));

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

installs('the order of the rows makes no difference', async (s) => {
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
    /** Refused with the question for one of the pieces, and what is out is as it was. */
    const asked = (seen: Set<string>, still: string[]): void => {
        for (const [message, now] of [...seen].map((x) => JSON.parse(x) as [string, string[]])) {
            assert.match(message, /^Some pieces of Item are out without a serial number\. Choose where S\/N Item-\d was\.$/);
            assert.deepEqual(now, still);
        }
    };
    // The first came back before Bea took hers, so only she can have it, or it is there; the other one can be with both, or there
    asked(await results(3, ['1', '2'], [['Sam', 1], ['Bea', 1]], all, async ({ item, loans, pieces }) => {
        await wasOut(s, pieces[0]!);
        sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = ?', '2027-01-01 08:00:00', loans[1]!);
        sql(s.file, 'UPDATE ItemUnits SET CreatedAt = ? WHERE InventoryItemId = ?', '2027-01-02 08:00:00', item);
    }), ['Bea  1', 'Sam  1']);
    // Three pieces, two of them with Sam: any of them can be the one on the shelf. When one row says it, the others are his
    asked(await results(3, ['1', '2', '3'], [['Sam', 2]], all, nothing), ['Sam  2']);
    assert.deepEqual([...await results(3, ['1', '2', '3'], [['Sam', 2]], ({ pieces: [one, two, three] }) => [s.piece(one!), s.piece(two!, 0), s.piece(three!)], nothing)], [JSON.stringify(['', inside(1, 2, 3)])]);
    // One row says that its piece was on the shelf: then the other one was not
    assert.deepEqual([...await results(2, ['1', '2'], [['Sam', 1]], ({ pieces }) => [s.piece(pieces[0]!), s.piece(pieces[1]!, 0)], nothing)], [JSON.stringify(['', inside(1, 2)])]);
    // One without a number beside them does not say where the numbered pieces are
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

installs('one of a kit is lost, and it is not known which: F1 may be it, so F2 is with Sam or on the shelf, and the loan of Sam stays', async (s) => {
    for (const shelf of [false, true]) {
        const { item, loans: [sam], pieces: [f1, f2] } = await fans(s, `Fan ${shelf}`, 3, ['F1', 'F2'], [['Sam', 1]]);
        if (shelf) await s.place(item, f1!.unit, s.shelf('Shelf B'));
        else await wasOut(s, f1!);
        s.kitOut(`Case ${shelf}`, [item]);
        const part = Number(s.recordsOf(item).at(-1)!['Id']);
        sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = ?', '2027-02-01 08:00:00', part);
        await s.lose(part);
        await s.refuses(() => s.into(s.laptop.ref, [s.piece(f2!)]), asks(`Fan ${shelf}`, 'F2'));
        await s.into(s.laptop.ref, [s.piece(f2!, 0)]);
        const record = s.recordsOf(item).find((r) => r['Id'] === sam)!;
        assert.deepEqual([record['UnitId'], record['CheckedInAt'], s.counters(item).checkedOut], [null, null, 2]);
        assert.deepEqual(open(s, item), ['Sam  1', `${L} ${f2!.unit} 1`].sort());
    }
});

installs('of the pieces that may be the one of a kit only one is it: the others are on the shelf, so F3 can only be the one Sam has. F1 may be it, so it asks', async (s) => {
    for (const lost of [true, false]) for (const more of [0, 1]) for (const [n, order] of [[2], [0, 2], [2, 0], [0, 1, 2], [2, 1, 0]].entries()) {
        const name = `Fan ${lost}-${more}-${n}`, serials = ['F1', 'F2', 'F3', 'F4'].slice(0, 3 + more);
        const { item, loans: [sam], pieces } = await fans(s, name, 3 + more, serials, [['Sam', 1]]), [f1, f2, f3, f4] = pieces;
        for (const piece of [f1!, f2!, ...(more ? [f4!] : [])]) await wasOut(s, piece);
        s.kitOut(`Case ${name}`, [item]);
        const part = Number(s.recordsOf(item).at(-1)!['Id']);
        sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = ?', '2027-02-01 08:00:00', part);
        if (lost) await s.lose(part);
        assert.deepEqual([f1!, f2!, f3!].map(({ unit }) => s.canBe(unit).there), [true, true, false]);
        const into = s.into(s.laptop.ref, order.map((i) => s.piece(pieces[i]!)));
        if (order.length > 1) {
            await assert.rejects(into, { message: asks(name, order.find((i) => i !== 2) === 0 ? 'F1' : 'F2') });
            continue;
        }
        await into;
        const record = s.recordsOf(item).find((r) => r['Id'] === sam)!;
        assert.deepEqual([record['UnitId'], record['CheckedInAt'] !== null], [f3!.unit, true], `${name}: the loan of Sam has ended`);
        assert.deepEqual(open(s, item), [`${L} ${f3!.unit} 1`, ...(lost ? [] : ['Bea  1'])].sort(), name);
        assert.equal(itemAvailable(s, item), 1 + more, name);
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
        // G1 may be in maintenance, and G2 on the shelf or with Sam
        const { item: saw, loans: [sam], pieces: [g1, g2] } = await fans(s, `Saw ${swap}`, 3, ['G1', 'G2', 'G3'], [['Sam', 1]]);
        await wasOut(s, g1!);
        inService(saw);
        await s.refuses(() => s.into(s.laptop.ref, [s.piece(g2!)]), asks(`Saw ${swap}`, 'G2'));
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
    assert.equal(s.read((db) => hasPlace(db, { kind: 'own', id: d2!.unit }, true)), true);
});

installs('which pieces are certainly there: the same rules as for a single one', async (s) => {
    const { item, pieces } = await fans(s, 'Fan', 9, ['back', 'open', 'shelf', 'said', 'lent', 'lost', 'new'], [['Sam', 1]]);
    const [back, , shelf, said, lent, lost, fresh] = pieces.map((p) => p.unit) as [number, number, number, number, number, number, number];
    await wasOut(s, pieces[0]!);
    await s.place(item, shelf, s.shelf('Shelf B'));
    sql(s.file, `INSERT INTO ActivityLogs (Username, Action, EntityType, EntityId, Details, Timestamp) VALUES ('alex', 'UnitAdded', 'InventoryItem', ?, ?, ?)`, item,
        "Added serial number 'Fan-said' to 'Fan', which was not checked out", NUMBERED);
    await s.out(item, lent, { recordId: 0 });
    await s.lose(await s.out(item, lost, { recordId: 0 }));
    sql(s.file, 'UPDATE ItemUnits SET CreatedAt = ? WHERE Id = ?', '2026-11-01 08:00:00', fresh);
    const look = (): number[] => {
        const free = pieces.map((p) => p.unit).filter((id) => id !== lent && id !== lost);
        for (const id of free) assert.equal(s.canBe(id).there, true, 'more is there than that');
        return free.filter((id) => !s.maybeOut(id));
    };
    assert.deepEqual(look(), [back, shelf, said, fresh]);
    s.kitOut('Case', [item]);
    sql(s.file, "UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE CheckedOutBy = 'Bea'", LATER);
    assert.deepEqual(look(), [back]);
    // The piece of the kit is lost now: it can still be any of the same ones
    const part = Number(s.recordsOf(item).find((r) => r['CheckedOutBy'] === 'Bea')!['Id']);
    await s.lose(part);
    assert.deepEqual(look(), [back]);
    assert.deepEqual(s.canBe(said), { there: true, records: [], lost: [part] });
});

installs('a return and a loan: what is certain in any order, and an answer that is', async (s) => {
    const { item, loans: [sam], pieces: [f1, f2] } = await fans(s, 'Fan', 2, ['F1', 'F2'], [['Sam', 1]]), to = { locationId: s.shelf('Shelf B') };
    await wasOut(s, f1!);
    await s.refuses(() => s.move(list([s.piece(f2!)], { to: 'Ada' })), 'S/N Fan-F2 is already checked out to Sam.');
    for (const rows of [undefined, null, sam!].flatMap((said) => orders([...(said === undefined ? [] : [s.piece(f1!)]), s.piece(f2!, said ?? null)]))) {
        await s.move(list(rows, to));
        assert.deepEqual([open(s, item), s.unit(f1!.unit)['LocationId'], s.unit(f2!.unit)['LocationId']], [[], rows.length > 1 ? to.locationId : null, to.locationId]);
        sql(s.file, 'UPDATE CheckoutRecords SET CheckedInAt = NULL, UnitId = NULL WHERE Id = ?', sam!);
        sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = 1 WHERE Id = ?', item);
        sql(s.file, 'UPDATE ItemUnits SET LocationId = NULL WHERE InventoryItemId = ?', item);
    }
    await s.move(list([s.piece(f1!)], { to: 'Ada' }));
    await s.refuses(() => s.move(list([s.piece(f2!)], { to: 'Ada' })), 'S/N Fan-F2 cannot be handed out: nothing of Fan is available. Return the piece first.');
});

const SINCE = '2027-02-01 08:00:00';
/** A kit takes this many of an item by count, after they got their numbers; the Id of the record. */
function inKit(s: Fixture, item: number, name: string, quantity = 1): number {
    s.kitOut(`Case ${name}`, [item], quantity);
    const part = Number(s.recordsOf(item).at(-1)!['Id']);
    sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = ?', SINCE, part);
    return part;
}
/** The number the record got, as its place in the pieces, and whether it has ended. */
const ended = (s: Fixture, item: number, record: number | undefined, pieces: readonly Piece[]): unknown => {
    const r = s.recordsOf(item).find((x) => x['Id'] === record)!;
    return r['CheckedInAt'] === null ? 'open' : pieces.findIndex((p) => p.unit === r['UnitId']) + 1;
};

installs('not from the kit, but with one of two people: it asks, and books nothing', async (s) => {
    for (const [i, order] of [[0, 2], [2, 0]].entries()) {
        const { item, loans, pieces } = await fans(s, `Fan ${i}`, 4, ['F1', 'F2', 'F3'], [['Sam', 1], ['Tom', 1]]);
        for (const piece of pieces.slice(0, 2)) await wasOut(s, piece);
        const part = inKit(s, item, `${i}`);
        await s.refuses(() => s.into(s.laptop.ref, order.map((n) => s.piece(pieces[n]!))), asks(`Fan ${i}`, order[0] === 0 ? 'F1' : 'F3'));
        assert.deepEqual([...loans, part].map((id) => ended(s, item, id, pieces)), ['open', 'open', 'open']);
    }
    // Without a kit, and when a row names Sam for another one, only Tom is left
    const { item, loans, pieces } = await fans(s, 'Saw', 3, ['F1', 'F2', 'F3'], [['Sam', 1], ['Tom', 1]]);
    await wasOut(s, pieces[0]!);
    await s.refuses(() => s.into(s.laptop.ref, [s.piece(pieces[2]!)]), asks('Saw', 'F3'));
    await s.into(s.laptop.ref, [s.piece(pieces[1]!, loans[0]!), s.piece(pieces[2]!)]);
    assert.deepEqual([...loans.map((id) => ended(s, item, id, pieces)), itemAvailable(s, item)], [2, 3, 1]);
});

installs('two are out with a kit and nothing is on the shelf: F3 may be in the kit, so it asks', async (s) => {
    const { item, loans: [sam], pieces } = await fans(s, 'Fan', 3, ['F1', 'F2', 'F3'], [['Sam', 1]]);
    await wasOut(s, pieces[0]!);
    const part = inKit(s, item, 'one', 2);
    await s.refuses(() => s.into(s.laptop.ref, [s.piece(pieces[2]!)]), asks('Fan', 'F3'));
    assert.deepEqual([ended(s, item, sam, pieces), ended(s, item, part, pieces)], ['open', 'open']);
});

installs('a row names the kit for F1: then that is used up, and F3 can only be the one Sam has', async (s) => {
    for (const [i, others] of [[], [1]].entries()) for (const swap of [false, true]) {
        const name = `Fan ${i}${swap}`, { item, loans: [sam], pieces } = await fans(s, name, 3, ['F1', 'F2', 'F3'], [['Sam', 1]]);
        for (const piece of pieces.slice(0, 2)) await wasOut(s, piece);
        const part = inKit(s, item, name), rows = [s.piece(pieces[0]!, part), ...others.map((n) => s.piece(pieces[n]!)), s.piece(pieces[2]!)];
        await s.into(s.laptop.ref, swap ? rows.reverse() : rows);
        assert.deepEqual([ended(s, item, sam, pieces), ended(s, item, part, pieces), itemAvailable(s, item)], [3, 1, 1 - i], name);
    }
    // The kit has two of them: F3 may be the other one
    const { item, loans: [sam], pieces } = await fans(s, 'Saw', 4, ['F1', 'F2', 'F3'], [['Sam', 1]]);
    await wasOut(s, pieces[0]!);
    const part = inKit(s, item, 'Saw', 2);
    await s.out(item, pieces[1]!.unit, { by: 'Kim', recordId: 0 });
    await s.refuses(() => s.into(s.laptop.ref, [s.piece(pieces[0]!, part), s.piece(pieces[2]!)]), asks('Saw', 'F3'));
    assert.equal(ended(s, item, sam, pieces), 'open');
});

installs('two of a kit are lost: of F1, F2 and F4 one is there, so F3 is the one Sam has; with another place on the shelf it asks', async (s) => {
    for (const more of [0, 1]) {
        const { item, loans: [sam], pieces } = await fans(s, `Fan ${more}`, 4 + more, ['F1', 'F2', 'F3', 'F4'], [['Sam', 1]]);
        for (const n of [0, 1, 3]) await wasOut(s, pieces[n]!);
        await s.lose(inKit(s, item, `${more}`, 2));
        if (more) await s.refuses(() => s.into(s.laptop.ref, [s.piece(pieces[2]!)]), asks('Fan 1', 'F3'));
        else await s.into(s.laptop.ref, [s.piece(pieces[2]!)]);
        assert.deepEqual([ended(s, item, sam, pieces), itemAvailable(s, item)], more ? ['open', 2] : [3, 1]);
    }
    // Only F1 and F2 came back, and both can be the lost ones: then F3 is on the shelf, or with Sam
    const { item, loans: [sam], pieces } = await fans(s, 'Saw', 4, ['F1', 'F2', 'F3'], [['Sam', 1]]);
    for (const n of [0, 1]) await wasOut(s, pieces[n]!);
    await s.lose(inKit(s, item, 'Saw', 2));
    await s.refuses(() => s.into(s.laptop.ref, [s.piece(pieces[2]!)]), asks('Saw', 'F3'));
    assert.deepEqual([ended(s, item, sam, pieces), itemAvailable(s, item)], ['open', 1]);
});

installs('one lost on a loan from before the numbers: F1 and F2 may be it, but only one of them is', async (s) => {
    const { item, loans: [sam, tom], pieces } = await fans(s, 'Fan', 3, ['F1', 'F2', 'F3'], [['Sam', 1], ['Tom', 1]]);
    // Sam had his before the others came back, Tom after that; all of it was before they got their numbers
    sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = ?', '2026-12-03 08:00:00', tom!);
    for (const piece of pieces.slice(0, 2)) sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, UnitId)
        VALUES (?, 'Kim', 1, ?, ?, 0, ?)`, item, EARLY, '2026-12-02 08:00:00', piece.unit);
    await s.lose(tom!);
    assert.deepEqual(pieces.map((p) => s.canBe(p.unit)), [...[1, 2].map(() => ({ there: true, records: [], lost: [tom] })), { there: false, records: [sam], lost: [] }]);
    await s.into(s.laptop.ref, [s.piece(pieces[2]!)]);
    assert.deepEqual([ended(s, item, sam, pieces), itemAvailable(s, item)], [3, 1]);
});

/** One of an item is in the laptop since before its pieces got their numbers. */
const oneInside = (s: Fixture, item: number): void => sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = ?', EARLY, s.install(item, s.laptop.ref));

installs('not from the kit, so it is the one that is in this machine already; the kit keeps its part', async (s) => {
    const { item, pieces } = await fans(s, 'Fan', 3, ['F1', 'F2', 'F3'], []);
    oneInside(s, item);
    for (const piece of pieces.slice(0, 2)) await wasOut(s, piece);
    const part = inKit(s, item, 'Fan');
    await s.refuses(() => s.into(s.laptop.ref, [s.piece(pieces[2]!)]), `Fan (S/N Fan-F3) is already installed in ${L}.`);
    assert.deepEqual([ended(s, item, part, pieces), itemAvailable(s, item)], ['open', 1]);
});

installs('not from the kit, nor the one Sam took after F1 got its number: it is in this machine already, and his loan stays', async (s) => {
    const { item, pieces: [f1] } = await fans(s, 'Fan', 3, ['F1'], []);
    oneInside(s, item);
    const sam = await s.out(item);
    sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = ?', '2026-12-07 08:00:00', sam);
    await wasOut(s, { item, unit: s.add(item, 'Fan-F2', { CreatedAt: LATER }) });
    const part = inKit(s, item, 'Fan');
    await s.refuses(() => s.into(s.laptop.ref, [s.piece(f1!)]), `Fan (S/N Fan-F1) is already installed in ${L}.`);
    assert.deepEqual([ended(s, item, sam, []), ended(s, item, part, []), itemAvailable(s, item)], ['open', 'open', 0]);
});

installs('not from the kit, but with a client in another machine, where it stays: never taken from there unasked', async (s) => {
    s.client(3, null, 'Ada', null);
    const pc = s.clientMachine(3, 'PC', 'P1');
    for (const here of [false, true]) {
        const name = `Fan ${here}`, { item, pieces } = await fans(s, name, here ? 4 : 3, ['F1', 'F2', 'F3'], []);
        const there = s.install(item, pc);
        sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = ?', EARLY, there);
        if (here) oneInside(s, item);
        for (const piece of pieces.slice(0, 2)) await wasOut(s, piece);
        const part = inKit(s, item, name);
        await s.refuses(() => s.into(s.laptop.ref, [s.piece(pieces[2]!)]), asks(name, 'F3'));
        assert.deepEqual([ended(s, item, there, pieces), ended(s, item, part, pieces), itemAvailable(s, item)], ['open', 'open', 1]);
    }
});

installs('several of a list may be the one of the kit: it asks, whatever the order; the answer for one says it of the other, also with one in maintenance', async (s) => {
    for (const service of [0, 1]) for (const swap of [false, true]) {
        const name = `Fan ${service}${swap}`, { item, pieces } = await fans(s, name, 3, service ? ['F1', 'F2'] : ['F1', 'F2', 'F3'], []);
        const part = inKit(s, item, name);
        await wasOut(s, pieces[service ? 0 : 2]!);
        // F3 is there since the kit went out, or F1 came back before it did
        if (!service) sql(s.file, 'UPDATE CheckoutRecords SET CheckedInAt = ? WHERE UnitId = ?', '2027-03-01 08:00:00', pieces[2]!.unit);
        sql(s.file, 'UPDATE InventoryItems SET OutForMaintenanceCount = ? WHERE Id = ?', service, item);
        const rows = pieces.slice(0, 2).map((p) => s.piece(p));
        await assert.rejects(s.into(s.laptop.ref, swap ? rows.toReversed() : rows), { message: asks(name, swap ? 'F2' : 'F1') });
        rows[1] = s.piece(pieces[1]!, service ? part : 0);
        await s.into(s.laptop.ref, swap ? rows.reverse() : rows);
        assert.deepEqual([ended(s, item, part, pieces), itemAvailable(s, item)], [service ? 2 : 1, 1 - service], name);
        sql(s.file, 'UPDATE InventoryItems SET OutForMaintenanceCount = 0');
    }
});

installs('F1 may be in the later kit, and F3 was with Sam or in one of the kits, so it asks', async (s) => {
    const { item, loans: [sam], pieces } = await fans(s, 'Fan', 5, ['F1', 'F2', 'F3', 'F4'], [['Sam', 1]]), older = inKit(s, item, 'older');
    sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = ?', EARLY, older);
    for (const n of [0, 1, 3]) await wasOut(s, pieces[n]!);
    const part = inKit(s, item, 'later');
    sql(s.file, 'UPDATE CheckoutRecords SET CheckedInAt = ? WHERE UnitId = ?', '2027-03-01 08:00:00', pieces[3]!.unit);
    for (const order of orders([0, 2, 3])) await s.refuses(() => s.into(s.laptop.ref, order.map((n) => s.piece(pieces[n]!))), asks('Fan', order.find((n) => n < 3)! === 0 ? 'F1' : 'F3'));
    assert.deepEqual([sam, older, part].map((id) => ended(s, item, id, pieces)), ['open', 'open', 'open']);
});
