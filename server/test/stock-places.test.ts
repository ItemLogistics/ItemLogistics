// Where a free piece with a serial number is, while others of its item are out without a number (#11, src/stock/unit-places.ts): it is
// booked without a question only when it is there in every way the item can be put together. The random items are in
// stock-places-random.test.ts, this file has the cases by name.
import assert from 'node:assert/strict';
import { moveUnit } from '../src/stock/move-unit.ts';
import { itemStatus } from '../src/stock/status.ts';
import { checkOut } from '../src/stock/records.ts';
import { itemUnits } from '../src/stock/unit-status.ts';
import { numberMachine } from '../src/stock/unit-edit.ts';
import { installs, L, T, type Fixture } from './machine-helpers.ts';
import type { ScanList, ScanRow } from '../src/stock/move.ts';
import { list, row } from './scan-helpers.ts';
import { rows, sql } from './stock-helpers.ts';

const RETURNS = 'In check: Returns';
const day = (n: number): string => `2026-12-${String(n).padStart(2, '0')} 08:00:00`;
const asks = (serial: string, item = 'Fan'): string => `Some pieces of ${item} are out without a serial number. Choose where S/N ${serial} was.`;
const began = (s: Fixture, record: number, n: number): void => sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = ?', day(n), record);
/** Who has pieces of an item, and which. */
const open = (s: Fixture, item: number): string[] => s.recordsOf(item).filter((r) => r['CheckedInAt'] === null).map((r) => `${r['CheckedOutBy']} ${r['Quantity']} ${r['UnitId'] ?? '-'}`).sort();
/** Every order of some rows. */
const orders = <X>(of: readonly X[]): X[][] => (of.length < 2 ? [[...of]] : of.flatMap((x, i) => orders(of.filter((_, k) => k !== i)).map((rest) => [x, ...rest])));

/** One fan went into a machine before C1 got its number, Sam took one after it, and C2, which got its number last, is with Kim. */
async function example(s: Fixture, ref: Fixture['laptop']['ref'], text: string) {
    const fan = s.drill('Fan', 3), part = s.install(fan, ref, { text });
    began(s, part, 3);
    const c1 = s.add(fan, 'C1', { CreatedAt: day(5) }), sam = await s.out(fan);
    began(s, sam, 7);
    const c2 = s.add(fan, 'C2', { CreatedAt: day(8) });
    s.lend(fan, c2, 'Kim');
    return { fan, sam, part, c1 };
}

installs('C1 can only be the one in the laptop, as Sam took his after it got its number and has it still: his loan stays', async (s) => {
    const { fan, sam, part, c1 } = await example(s, s.laptop.ref, L), was = open(s, fan), one = s.piece({ item: fan, unit: c1 });
    assert.deepEqual(s.canBe(c1), { there: false, records: [part], lost: [] });
    await s.refuses(() => s.into(s.laptop.ref, [one]), `Fan (S/N C1) is already installed in ${L}.`);
    await s.refuses(() => s.move(list([one], { to: 'Ada' })), 'S/N C1 cannot be handed out: nothing of Fan is available. Return the piece first.');
    assert.deepEqual(open(s, fan), was);
    // Out of the laptop, by itself
    await s.move(list([one]));
    assert.deepEqual([s.records(fan).filter(([id]) => id === sam || id === part)], [[[part, 1, c1, 'back'], [sam, 1, null, 'out']]]);
});

installs('the same with the machine of a client: what stays with her is never taken without a question', async (s) => {
    s.client(4, 'K-4', 'Ada', 'Miller');
    const pc = s.clientMachine(4, 'PC', 'P1'), { fan, sam, part, c1 } = await example(s, pc, 'PC (S/N P1)');
    assert.deepEqual(s.canBe(c1).records, [part]);
    for (const target of [{ intoUnitId: s.laptop.unit }, {}, { locationId: s.returns }, { locationId: s.shelf('Shelf B') }])
        await s.refuses(() => s.move(list([s.piece({ item: fan, unit: c1 })], target)), asks('C1'));
    // Into that machine it is no question: it is in there
    await s.refuses(() => s.into(pc, [s.piece({ item: fan, unit: c1 })]), 'Fan (S/N C1) is already installed in PC (S/N P1).');
    await s.into(s.laptop.ref, [s.piece({ item: fan, unit: c1 }, part)]);
    assert.deepEqual(s.records(fan).slice(0, 2), [[part, 1, c1, 'back'], [sam, 1, null, 'out']]);
});

installs('a hand-out and another shelf say that a piece is there: asked when it may not be, refused when it is not', async (s) => {
    const shelf = s.shelf('Shelf B'), other = s.shelf('Shelf C'), fan = s.drill('Fan', 3), sam = await s.out(fan);
    began(s, sam, 1);
    const [c1, c2] = ['C1', 'C2'].map((serial) => s.add(fan, serial, { CreatedAt: day(5) })) as [number, number];
    const take = (unitId: number, recordId: number | null = null) => s.book((c) => checkOut(c, { itemId: fan, checkedOutBy: 'Kim', quantity: 1, notes: null, unitId, recordId }));
    const move = (unitId: number) => s.book((c) => moveUnit(c, fan, unitId, shelf));
    for (const booking of [() => take(c1), () => move(c1)]) await s.refuses(booking, asks('C1'));
    await s.refuses(() => take(c1, sam), 'S/N C1 is already checked out to Sam.');
    await s.refuses(() => take(c1, 999), 'This checkout of Fan is no longer open.');
    await take(c1, 0);
    assert.deepEqual(open(s, fan), [`Kim 1 ${c1}`, 'Sam 1 -']);
    // Still one without a number and C2, and one of them is with Sam. Once it is numbered and there, C2 is his
    await s.refuses(() => take(c2), asks('C2'));
    const c3 = s.add(fan, 'C3', { CreatedAt: day(20) });
    s.place(fan, c3, shelf);
    assert.deepEqual([s.canBe(c2), s.canBe(c3)], [{ there: false, records: [sam], lost: [] }, { there: true, records: [], lost: [] }]);
    for (const booking of [() => take(c2), () => move(c2)]) await s.refuses(booking, 'S/N C2 is already checked out to Sam.');
    await take(c3);
    // A shelf of its own says that it is there, so another one is no question
    const drill = s.drill('Drill', 2);
    began(s, await s.out(drill), 1);
    const d1 = s.add(drill, 'D1', { CreatedAt: day(5), LocationId: shelf });
    await s.book((c) => moveUnit(c, drill, d1, other));
    await s.book((c) => checkOut(c, { itemId: drill, checkedOutBy: 'Kim', quantity: 1, notes: null, unitId: d1 }));
});

installs('what the pages get: every place of a piece that is not certainly on the shelf, else nothing', async (s) => {
    const fan = s.drill('Fan', 4), sam = await s.out(fan), lost = await s.out(fan, null, { by: 'Bea' });
    for (const record of [sam, lost]) began(s, record, 1);
    await s.lose(lost);
    const c1 = s.add(fan, 'C1', { CreatedAt: day(5) }), c2 = s.add(fan, 'C2', { CreatedAt: day(5) });
    await s.back(await s.out(fan, c2, { recordId: 0 }));
    const seen = (unit: number) => s.read((db) => {
        const { unit: card } = JSON.parse(JSON.stringify(itemStatus(db, fan, 'number', unit))) as { unit: { maybeOut: boolean; canBe?: unknown } };
        const { pieces } = JSON.parse(JSON.stringify(itemUnits(db, fan))) as { pieces: { id: number; canBe?: unknown }[] };
        assert.deepEqual(pieces.find(({ id }) => id === unit)!.canBe, card.canBe);
        return [card.maybeOut, card.canBe];
    });
    assert.deepEqual([seen(c1), seen(c2)], [[true, { there: true, records: [sam], lost: true }], [false, undefined]]);
    await s.out(fan, c1, { recordId: 0 });
    assert.deepEqual(seen(c1), [false, undefined]);
});

installs('rows without a number beside pieces: they leave the record a piece is on, and the order makes no difference', async (s) => {
    // Two in check, one of them C1, and one with Sam; the row without a number takes the other one
    for (const [n, scanned] of orders([0, 1]).entries()) {
        const fan = s.drill(`Fan ${n}`, 2);
        began(s, await s.out(fan, null, { by: 'Ann' }), 1);
        began(s, await s.out(fan, null, { by: 'Ann' }), 9);
        await s.check(fan, 1, Number(s.recordsOf(fan)[0]!['Id']));
        await s.check(fan, 1, Number(s.recordsOf(fan)[1]!['Id']));
        const [old, late] = s.recordsOf(fan).filter((r) => r['CheckedInAt'] === null).map((r) => Number(r['Id'])) as [number, number];
        began(s, old, 1);
        began(s, late, 9);
        const c1 = s.add(fan, `C1-${n}`, { CreatedAt: day(5) }), rowsOf = [row(fan, 1), row(fan, 1, { unitId: c1 })];
        assert.deepEqual([open(s, fan), s.canBe(c1).records], [[`${RETURNS} 1 -`, `${RETURNS} 1 -`], [old]]);
        await s.move(list(scanned.map((i) => rowsOf[i]!)));
        assert.deepEqual(s.records(fan).filter(([id]) => id === old || id === late), [[old, 1, c1, 'back'], [late, 1, null, 'back']]);
    }
    // The answer of one row can be all that another one needs
    for (const [n, scanned] of orders([0, 1, 2]).entries()) {
        const hub = s.drill(`Hub ${n}`, 3);
        began(s, await s.out(hub), 1);
        const [h1, h2, h3] = [1, 2, 3].map((i) => s.add(hub, `H${n}-${i}`, { CreatedAt: day(5) })) as [number, number, number];
        const rowsOf = [row(hub, 1, { unitId: h1, recordId: 0 }), row(hub, 1, { unitId: h2, recordId: 0 }), row(hub, 1, { unitId: h3 })];
        await s.refuses(() => s.into(s.laptop.ref, scanned.map((i) => ({ ...rowsOf[i]!, recordId: i === 0 ? 0 : null }))), asks(`H${n}-${scanned.find((i) => i > 0)! + 1}`, `Hub ${n}`));
        await s.into(s.laptop.ref, scanned.map((i) => rowsOf[i]!));
        assert.deepEqual(open(s, hub), [h1, h2, h3].map((id) => `${L} 1 ${id}`).sort());
        assert.equal(s.records(hub)[0]![2], h3, 'the one Sam had');
    }
});

/** The record a booking made or changed last. */
const newest = (s: Fixture, item: number): number => Math.max(...s.recordsOf(item).map((r) => Number(r['Id'])));
/** What came to the record: it is open, or the piece it ended with. */
const became = (s: Fixture, item: number, record: number): unknown => { const r = s.recordsOf(item).find((x) => Number(x['Id']) === record)!; return r['CheckedInAt'] === null ? 'open' : r['UnitId']; };
/** Kim had the piece and brought it back: it is on the shelf. */
const wasOut = async (s: Fixture, fan: number, unit: number): Promise<unknown> => s.back(await s.out(fan, unit, { by: 'Kim', recordId: 0 }));

installs('of the records in one check place the one ends that no other piece needs, and in a machine too', async (s) => {
    for (const place of ['check', 'laptop']) for (const said of ['first', 'last']) {
        const fan = s.drill(`Fan ${place} ${said}`, 4), put = async (n: number): Promise<number> => {
            if (place === 'check') await s.check(fan, 1, 0);
            else await s.into(s.laptop.ref, [row(fan, 1, { recordId: 0 })]);
            began(s, newest(s, fan), n);
            return newest(s, fan);
        };
        const one = await put(1);
        await s.into(s.other.ref, [row(fan)]);
        const tower = newest(s, fan);
        began(s, tower, 2);
        const c1 = s.add(fan, `${fan}-C1`, { CreatedAt: day(3) }), three = await put(4);
        const [c2, c3] = [2, 3].map((n) => s.add(fan, `${fan}-C${n}`, { CreatedAt: day(5) })) as [number, number];
        await wasOut(s, fan, c3);
        assert.deepEqual([c1, c2].map((id) => s.canBe(id).records), [[one, tower], [one, tower, three]]);
        // Only C2 can be the one from day 4, so that is what its answer means, whichever record of the place it names
        await s.move(list([row(fan, 1, { unitId: c2, recordId: said === 'first' ? one : three })]));
        assert.deepEqual([one, tower, three].map((id) => became(s, fan, id)), ['open', 'open', c2]);
        assert.deepEqual(s.canBe(c1).records, [one, tower], 'C1 may still be there');
        await s.refuses(() => s.move(list([row(fan, 1, { unitId: c1 })])), asks(`${fan}-C1`, `Fan ${place} ${said}`));
    }
});

installs('the record about a piece whose number was removed ends only when no other one can', async (s) => {
    const fan = s.drill('Fan', 5), old = s.add(fan, 'OLD', { CreatedAt: day(1) }), records: number[] = [], tower = s.install(fan, s.other.ref);
    began(s, tower, 2);
    for (const n of [1, 4, 5]) {
        await s.check(fan, 1, 0);
        records.push(newest(s, fan));
        began(s, records.at(-1)!, n);
    }
    sql(s.file, 'UPDATE ItemUnits SET RetiredAt = ? WHERE Id = ?', day(5), old);
    sql(s.file, 'UPDATE CheckoutRecords SET UnitId = ? WHERE Id = ?', old, records[2]!);
    const c2 = s.add(fan, 'C2', { CreatedAt: day(3) }), [c1, c3] = [1, 3].map((n) => s.add(fan, `C${n}`, { CreatedAt: day(6) })) as [number, number];
    await wasOut(s, fan, c3);
    assert.deepEqual([c1, c2].map((id) => s.canBe(id).records.toSorted((a, b) => a - b)), [[tower, ...records], [tower, records[0]]]);
    // C2 may be on the first, and the last says where OLD is
    await s.move(list([row(fan, 1, { unitId: c1, recordId: records[0]! })]));
    assert.deepEqual(records.map((id) => became(s, fan, id)), ['open', c1, 'open']);
});

installs('a row without a number leaves the record a piece is on that is not in the list; the one that is named goes when it can', async (s) => {
    for (const target of [{}, { locationId: s.returns }, { intoUnitId: s.other.unit }]) {
        const fan = s.drill(`Fan ${JSON.stringify(target)}`, 3), old = s.install(fan, s.laptop.ref);
        began(s, old, 3);
        const c1 = s.add(fan, `${fan}-C1`, { CreatedAt: day(5) }), late = s.install(fan, s.laptop.ref);
        began(s, late, 7);
        await wasOut(s, fan, s.add(fan, `${fan}-C2`, { CreatedAt: day(8) }));
        assert.deepEqual(s.canBe(c1), { there: false, records: [old], lost: [] });
        await s.move(list([row(fan, 1, { recordId: old })], target));
        assert.deepEqual([became(s, fan, old), became(s, fan, late)], ['open', null]);
        // A shelf does not say which pieces came there, so then C1 can be one of them as well; else it is still in the laptop, and nowhere else
        const shelf = Object.keys(target).length === 0;
        assert.deepEqual(s.canBe(c1), { there: shelf, records: [old], lost: [] });
        await s.refuses(() => s.move(list([row(fan, 1, { unitId: c1 })], { to: 'Kim' })), shelf ? asks(`${fan}-C1`, `Fan ${JSON.stringify(target)}`) : `S/N ${fan}-C1 is installed in ${L}. Take it out first.`);
    }
    const fan = s.drill('Free', 3), [one, two] = [1, 2].map((n) => { const id = s.install(fan, s.laptop.ref); began(s, id, n); return id; }) as [number, number];
    await s.move(list([row(fan, 1, { recordId: two })]));
    assert.deepEqual([became(s, fan, one), became(s, fan, two)], ['open', null]);
});

installs('a loan or a kit part that goes on into check or a machine by SKU: a piece that may be the one is not certain after it', async (s) => {
    for (const [n, into] of [{ locationId: s.returns }, { intoUnitId: s.laptop.unit }].entries()) for (const kit of [true, false]) {
        const name = `Fan ${n} ${kit}`, fan = s.drill(name, 2);
        if (kit) s.kitOut(`Case ${name}`, [fan]);
        else await s.out(fan);
        const loan = newest(s, fan), c1 = s.add(fan, `${fan}-C1`, { CreatedAt: day(kit ? 1 : 5) });
        began(s, loan, kit ? 3 : 1);
        assert.deepEqual(s.canBe(c1), { there: true, records: [loan], lost: [] });
        // Twice, as it is no more certain after the second time
        for (const target of [into, { intoUnitId: s.other.unit }]) {
            await s.move(list([row(fan, 1, { recordId: newest(s, fan) })], target));
            assert.deepEqual(s.canBe(c1), { there: true, records: [newest(s, fan)], lost: [] });
        }
        await s.refuses(() => s.move(list([row(fan, 1, { unitId: c1 })], { to: 'Kim' })), asks(`${fan}-C1`, name));
        await s.move(list([row(fan, 1, { recordId: newest(s, fan) })]));
        assert.deepEqual(s.canBe(c1), { there: true, records: [], lost: [] }, 'both are on the shelf');
        // From the shelf by SKU, later, it is one without a number
        await s.check(fan, 1, 0);
        began(s, newest(s, fan), 7);
        assert.deepEqual(s.canBe(c1), { there: true, records: [], lost: [] });
    }
});

installs('a row without a number says where a piece is not: booked in either order, or asked in either order', async (s) => {
    const results = async (quantity: number, scanned: (fan: number, sam: number, c1: number) => ScanRow[], target: Partial<ScanList>, inCheck = false): Promise<unknown[]> => {
        const seen: unknown[] = [];
        for (const swap of [false, true]) {
            const fan = s.drill('Fan', quantity);
            if (inCheck) for (const n of [1, 9]) {
                await s.check(fan, 1, 0);
                began(s, newest(s, fan), n);
            } else began(s, await s.out(fan), 1);
            const sam = Math.min(...s.recordsOf(fan).map((r) => Number(r['Id']))), c1 = s.add(fan, `C${fan}`, { CreatedAt: day(5) }), rowsOf = scanned(fan, sam, c1);
            const refused = await s.move(list(swap ? rowsOf.toReversed() : rowsOf, target)).then(() => null, (e: Error) => e.message);
            seen.push(refused?.replace(`C${fan}`, 'C1') ?? open(s, fan).map((text) => text.replace(`${c1}`, 'C1')));
        }
        assert.deepEqual(seen[0], seen[1], 'the order makes no difference');
        return seen[0] as unknown[];
    };
    const bySku = (from: 'there' | 'sam') => (fan: number, sam: number, c1: number): ScanRow[] => [row(fan, 1, { recordId: from === 'there' ? 0 : sam }), row(fan, 1, { unitId: c1 })];
    // The one on the shelf has no number, so C1 is the one Sam has; the same when its row says so, and the other way round
    for (const [target, holder] of [[{ intoUnitId: s.laptop.unit }, L], [{ locationId: s.returns }, RETURNS]] as const) {
        assert.deepEqual(await results(2, bySku('there'), target), [`${holder} 1 -`, `${holder} 1 C1`]);
        assert.deepEqual(await results(2, (fan, sam, c1) => [row(fan, 1, { recordId: 0 }), row(fan, 1, { unitId: c1, recordId: sam })], target), [`${holder} 1 -`, `${holder} 1 C1`]);
        assert.deepEqual(await results(2, bySku('sam'), target), [`${holder} 1 -`, `${holder} 1 C1`]);
        assert.equal(await results(3, bySku('there'), target), asks('C1'));
    }
    // To a person the record of a row without a number means nothing
    assert.equal(await results(3, bySku('sam'), { to: 'Kim' }), asks('C1'));
    // One of two in check: nobody knows which of them it was
    assert.equal(await results(3, bySku('sam'), { intoUnitId: s.laptop.unit }, true), asks('C1'));
    // Onto a shelf the row that names the shelf is about the place of the item, and takes no piece
    const shelf = s.shelf('Shelf B');
    for (const swap of [false, true]) {
        const fan = s.drill('Hub', 2);
        began(s, s.install(fan, s.laptop.ref), 1);
        const c1 = s.add(fan, `H${fan}`, { CreatedAt: day(5) }), rowsOf = [row(fan, 1, { recordId: 0 }), row(fan, 1, { unitId: c1 })];
        await s.refuses(() => s.move(list(swap ? rowsOf.toReversed() : rowsOf, { locationId: shelf })), asks(`H${fan}`, 'Hub'));
    }
});

installs('two pieces from one check place: each gets the same record in either order', async (s) => {
    const seen = new Set<string>();
    for (const swap of [false, true]) {
        const fan = s.drill('Fan', 2), records: number[] = [];
        for (const n of [1, 2]) {
            await s.check(fan, 1, 0);
            records.push(newest(s, fan));
            began(s, records.at(-1)!, n);
        }
        const units = [1, 2].map((n) => s.add(fan, `${fan}-${n}`, { CreatedAt: day(5) })), scanned = units.map((unitId) => row(fan, 1, { unitId }));
        await s.move(list(swap ? scanned.toReversed() : scanned));
        seen.add(records.map((id) => units.indexOf(Number(became(s, fan, id)))).join());
    }
    assert.equal(seen.size, 1);
});

installs('a piece that can only be the lost one is not taken from the shelf, though another one is there', async (s) => {
    const fan = s.drill('Fan', 2), lost = await s.out(fan);
    began(s, lost, 1);
    await s.lose(lost);
    const [c1, c2] = [1, 2].map((n) => s.add(fan, `C${n}`, { CreatedAt: day(5) })) as [number, number];
    await wasOut(s, fan, c1);
    assert.deepEqual(s.canBe(c2), { there: false, records: [], lost: [lost] });
    const text = 'S/N C2 is marked as lost. Mark it as found first.', other = s.shelf('Shelf C');
    for (const target of [{ intoUnitId: s.laptop.unit }, { locationId: s.shelf('Shelf B') }, { locationId: s.returns }, { to: 'Kim' }, {}])
        await s.refuses(() => s.move(list([row(fan, 1, { unitId: c2 })], target)), text);
    await s.refuses(() => s.book((c) => moveUnit(c, fan, c2, other)), text);
});

installs('a number entered for a machine: only where one without a number can be, on the record no other piece needs, and said once with any number', async (s) => {
    const enter = (itemId: number, number: string, recordId: number | null = null) => s.book((c) => numberMachine(c, { itemId, number, recordId }));
    // Sam took the one without a number, so the kit has F1: the new number is that of Sam's, and nothing is asked
    const fan = s.drill('Fan', 2), f1 = s.add(fan, 'F1', { CreatedAt: day(1) }), sam = await s.out(fan, null, { by: 'Sam' });
    began(s, sam, 2);
    s.kitOut('Case', [fan]);
    const part = newest(s, fan);
    began(s, part, 3);
    assert.deepEqual(s.canBe(f1), { there: false, records: [part], lost: [] });
    const f2 = await enter(fan, 'F2');
    assert.deepEqual([became(s, fan, part), s.records(fan).find(([record]) => record === sam)?.[2]], ['open', f2.id]);
    // Two in check, and C1 can only be on the older one: the new number gets the other
    const hub = s.drill('Hub', 3), records: number[] = [];
    await s.check(hub, 1, 0);
    records.push(newest(s, hub));
    began(s, records[0]!, 1);
    const c1 = s.add(hub, 'C1', { CreatedAt: day(3) });
    await s.check(hub, 1, 0);
    records.push(newest(s, hub));
    began(s, records[1]!, 4);
    const { id } = await enter(hub, 'C2', records[0]!);
    assert.deepEqual([s.records(hub).map(([record, , unit]) => [record, unit]), s.canBe(c1).records], [[[records[0], null], [records[1], id]], [records[0]]]);
    // Not asked again, also when the number has quotes in it like the text around it
    for (const serial of ['PLAIN', "A' to 'B"]) {
        const saw = s.drill('Saw', 3), loan = await s.out(saw);
        began(s, loan, 1);
        const found = await enter(saw, serial, 0);
        assert.deepEqual(s.canBe(found.id), { there: true, records: [], lost: [] }, serial);
    }
});

installs('another shelf for a piece of an item that is gone is refused as for the item itself', async (s) => {
    await s.refuses(() => s.book((c) => moveUnit(c, 9999, 1, s.returns)), 'Item 9999 not found.');
});
