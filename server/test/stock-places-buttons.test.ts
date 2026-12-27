// The buttons on a record keep to the rule of the lists (#11, src/stock/groups.ts): nobody can tell the records in one check place or
// machine apart, so a button on one of them means the place, and the record ends that no other numbered piece needs. A person's loan is
// never taken for another one, and a lost piece is not written off without its number when only a numbered one can be it. The lists are
// in stock-places.test.ts, whole stories in stock-places-story.test.ts.
import assert from 'node:assert/strict';
import { apiDate } from '../src/lib/answers.ts';
import { storedHolder } from '../src/stock/check-places.ts';
import { renameLocation } from '../src/stock/locations.ts';
import { addSerial, numberMachine } from '../src/stock/unit-edit.ts';
import { checkIn } from '../src/stock/records.ts';
import { reopen } from '../src/stock/reopen.ts';
import { installs, type Fixture } from './machine-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { NOW_TEXT, rows, sql } from './stock-helpers.ts';
import { cameBack } from './unit-helpers.ts';

const day = (n: number): string => `2026-12-${String(n).padStart(2, '0')} 08:00:00`;
const asks = (serial: string): string => `Some pieces of Fan are out without a serial number. Choose where S/N ${serial} was.`;
const WHICH = 'This cannot be written off without a serial number: more pieces would have one than are left. Say first which piece was lost.';
const MAY_HAVE = "The lost piece may have a serial number. Say first which one it was. With 'None of these, or not known' all serial numbers stay in the list.";
const NO = 'This check-in can no longer be undone.';
const PLACES = ['check', 'laptop'] as const;
type Place = (typeof PLACES)[number];

const newest = (s: Fixture, item: number): number => Math.max(...s.recordsOf(item).map((r) => Number(r['Id'])));
const began = (s: Fixture, record: number, n: number): number => { sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = ?', day(n), record); return record; };
/** Pieces from the shelf go into check or the laptop on this day, by SKU; the record. */
async function put(s: Fixture, fan: number, place: Place, n: number, quantity = 1): Promise<number> {
    if (place === 'check') await s.check(fan, quantity, 0);
    else await s.into(s.laptop.ref, [row(fan, quantity, { recordId: 0 })]);
    return began(s, newest(s, fan), n);
}
const add = (s: Fixture, fan: number, serial: string, n: number): number => s.add(fan, serial, { CreatedAt: day(n) });
/** Kim had the piece and brought it back: it is on the shelf. */
const wasOut = async (s: Fixture, fan: number, unit: number): Promise<unknown> => s.back(await s.out(fan, unit, { by: 'Kim', recordId: 0 }));
/** open, lost, gone, or the piece the record ended with. */
const became = (s: Fixture, fan: number, ids: readonly number[]): unknown[] => ids.map((id) => { const [, , unit, state] = s.records(fan).find(([record]) => record === id)!; return state === 'back' ? unit ?? 'ended' : unit === null ? state : `${String(state)} ${String(unit)}`; });

installs('"It was in check at Returns" and the offer after a number is entered: the record ends that no other piece needs', async (s) => {
    for (const place of PLACES) for (const how of ['back', 'link'] as const) {
        const fan = s.drill('Fan', 4), one = await put(s, fan, place, 1), serial = (n: number): string => `${fan}-C${n}`;
        await s.into(s.other.ref, [row(fan)]);
        const tower = began(s, newest(s, fan), 2), c1 = add(s, fan, serial(1), 3), three = await put(s, fan, place, 4), [c2, c3] = [2, 3].map((n) => add(s, fan, serial(n), 5)) as [number, number];
        await wasOut(s, fan, c3);
        assert.deepEqual([c1, c2].map((id) => s.canBe(id).records), [[one, tower], [one, tower, three]]);
        // The card shows only the oldest record of a check place, so that is the one it sends
        const record = how === 'link' ? await s.link(one, c2) : (await s.back(one, c2)).record.id;
        assert.equal(record, three);
        assert.deepEqual(became(s, fan, [one, tower, three]), ['out', 'out', how === 'link' ? `out ${c2}` : c2]);
        assert.deepEqual(s.canBe(c1).records, [one, tower], 'C1 may still be there');
        await s.refuses(() => s.move(list([row(fan, 1, { unitId: c1 })])), asks(serial(1)));
    }
});

installs('a button that names no piece leaves the record a numbered piece is on: released, taken out, lost, found and written off', async (s) => {
    for (const place of PLACES) {
        const twoThere = async (): Promise<{ fan: number; one: number; two: number; c1: number }> => {
            const fan = s.drill('Fan', 3), one = await put(s, fan, place, 3), c1 = add(s, fan, `${fan}-C1`, 5), two = await put(s, fan, place, 7);
            await wasOut(s, fan, add(s, fan, `${fan}-C2`, 8));
            assert.deepEqual(s.canBe(c1), { there: false, records: [one], lost: [] });
            return { fan, one, two, c1 };
        };
        const { fan, one, two, c1 } = await twoThere();
        assert.equal((await s.back(one)).record.id, two, 'the answer is the record that ended');
        assert.deepEqual([became(s, fan, [one, two]), s.canBe(c1)], [['out', 'ended'], { there: true, records: [one], lost: [] }]);
        await s.refuses(() => s.move(list([row(fan, 1, { unitId: c1 })], { to: 'Kim' })), asks(`${fan}-C1`));

        // Lost by its button: the other one, so C1 is still where it was. When both are lost and one turns up, it is that one again
        const { fan: hub, one: first, two: second, c1: h1 } = await twoThere();
        assert.equal((await s.lose(first)).record.id, second);
        assert.deepEqual([became(s, hub, [first, second]), s.canBe(h1)], [['out', 'lost'], { there: false, records: [first], lost: [] }]);
        await s.lose(first);
        assert.equal((await s.found(first)).record.id, second);
        assert.deepEqual([became(s, hub, [first, second]), s.canBe(h1)], [['lost', 'out'], { there: false, records: [], lost: [first] }]);
        // Both again: one of them can be written off, the last one is H1
        await s.lose(second);
        assert.equal((await s.writeOff(first, 0)).record.id, second);
        await s.refuses(() => s.writeOff(first), WHICH);
        assert.equal(await s.link(first, h1), first);
        await s.writeOff(first);
        assert.deepEqual(became(s, hub, [first, second]), [`gone ${h1}`, 'gone']);
    }
});

installs('a lost piece is not written off without a number when only a numbered one can be it: else somebody\'s loan would be its place', async (s) => {
    const story = async (): Promise<{ fan: number; sam: number; ben: number; c1: number }> => {
        const fan = s.drill('Fan', 3), sam = began(s, await s.out(fan), 1), c1 = add(s, fan, `${fan}-C1`, 5), ben = began(s, await s.out(fan, null, { by: 'Ben' }), 6);
        await wasOut(s, fan, add(s, fan, `${fan}-C2`, 7));
        await s.lose(sam);
        assert.deepEqual(s.canBe(c1), { there: false, records: [], lost: [sam] });
        return { fan, sam, ben, c1 };
    };
    const { fan, sam, ben, c1 } = await story();
    await s.refuses(() => s.writeOff(sam), WHICH);
    await s.link(sam, c1);
    await s.writeOff(sam);
    assert.deepEqual(became(s, fan, [sam, ben]), [`gone ${c1}`, 'out']);
    // One that was written off so before: C1 is nowhere by the rules, so nothing is certain, and Ben keeps his
    const old = await story();
    sql(s.file, 'UPDATE CheckoutRecords SET IsLost = 0, WrittenOffAt = CheckedInAt WHERE Id = ?', old.sam);
    sql(s.file, 'UPDATE InventoryItems SET Quantity = 2, LostCount = 0 WHERE Id = ?', old.fan);
    assert.deepEqual(s.canBe(old.c1), { there: true, records: [old.ben], lost: [] });
    await s.refuses(() => s.move(list([row(old.fan, 1, { unitId: old.c1 })])), asks(`${old.fan}-C1`));
    assert.deepEqual(became(s, old.fan, [old.ben]), ['out']);
    // No numbered piece needs it, but S1 may be the one, taken by its SKU: so it is asked, and "none of these" is an answer
    const saw = s.drill('Saw', 3), lost = began(s, await s.out(saw), 1);
    add(s, saw, 'S1', 5);
    await s.lose(lost);
    await s.refuses(() => s.writeOff(lost), MAY_HAVE);
    await s.writeOff(lost, 0);
    assert.deepEqual(became(s, saw, [lost]), ['gone']);
});

installs('somebody\'s loan is never taken for another one: refused when a numbered piece would be nowhere', async (s) => {
    const fan = s.drill('Fan', 4), sam = began(s, await s.out(fan), 1), ben = began(s, await s.out(fan, null, { by: 'Ben' }), 6), serial = (n: number): string => `C${n}`;
    const c1 = add(s, fan, serial(1), 5), c2 = add(s, fan, serial(2), 8);
    for (const n of [3, 4]) await wasOut(s, fan, add(s, fan, serial(n), 9));
    assert.deepEqual([c1, c2].map((id) => s.canBe(id)), [{ there: false, records: [sam], lost: [] }, { there: false, records: [ben], lost: [] }]);
    // Only C1 can be the one Sam has
    for (const booking of [() => s.back(sam, c2), () => s.link(sam, c2), () => s.move(list([row(fan, 1, { unitId: c2, recordId: sam })]))]) await s.refuses(booking, asks(serial(2)));
    await s.back(ben, c2);
    assert.deepEqual(became(s, fan, [sam, ben]), ['out', c2]);
    // A row that is refused anyway says why, as ever: C2 came back since Sam took his, or the piece is where the list puts it
    await wasOut(s, fan, c2);
    await s.refuses(() => s.move(list([row(fan, 1, { unitId: c2, recordId: sam })])), cameBack('C2'));
    const nut = s.drill('Nut', 4), old = await put(s, nut, 'check', 1), n1 = add(s, nut, 'N1', 5);
    began(s, await s.out(nut, null, { by: 'Ben' }), 6);
    const n2 = add(s, nut, 'N2', 8), named = [row(nut, 1, { unitId: n2, recordId: old })];
    for (const n of [3, 4]) await wasOut(s, nut, add(s, nut, `N${n}`, 9));
    assert.deepEqual(s.canBe(n1).records, [old]);
    await s.refuses(() => s.move(list(named, { locationId: s.returns })), 'Nut (S/N N2) is already in check at Returns.');
    await s.refuses(() => s.move(list(named)), 'Some pieces of Nut are out without a serial number. Choose where S/N N2 was.');
    // What a person says holds although the number is older than the loan, as long as the others have a place
    const hub = s.drill('Fan', 3), h1 = add(s, hub, 'H1', 5), eva = began(s, await s.out(hub, null, { by: 'Eva' }), 7);
    await s.back(eva, h1);
    assert.deepEqual(became(s, hub, [eva]), [h1]);
});

installs('a numbered piece on every record of the place: the button does what the same row of a list does', async (s) => {
    for (const place of PLACES) for (const how of ['button', 'list']) {
        const fan = s.drill('Fan', 2), one = await put(s, fan, place, 1), two = await put(s, fan, place, 4), c1 = add(s, fan, `${fan}-C1`, 3), c2 = add(s, fan, `${fan}-C2`, 5);
        assert.deepEqual([c1, c2].map((id) => s.canBe(id).records), [[one], [two]]);
        const booked = how === 'button' ? (await s.back(one)).record : null;
        if (booked === null) await s.move(list([row(fan, 1, { recordId: one })]));
        // Either can be the one that is back, so both are asked for
        assert.deepEqual([became(s, fan, [one, two]), s.canBe(c1), s.canBe(c2)], [['out', 'ended'], { there: true, records: [one], lost: [] }, { there: true, records: [one], lost: [] }]);
        // A wrong click is undone also when every piece has a number
        if (booked === null || place === 'laptop') continue;
        await s.book((c) => reopen(c, { recordId: two, checkedInAt: apiDate(booked.checkedInAt), notes: null }));
        assert.deepEqual([became(s, fan, [one, two]), s.canBe(c1).records, s.canBe(c2).records], [['out', 'out'], [one], [two]]);
    }
});

installs('a record of several pieces: as many come back, from more than one record if it must be, and together into check again', async (s) => {
    for (const place of PLACES) {
        const fan = s.drill('Fan', 5), many = await put(s, fan, place, 1, 3), late = await put(s, fan, place, 4), c1 = add(s, fan, `${fan}-C1`, 3);
        sql(s.file, "UPDATE CheckoutRecords SET Notes = 'dusty' WHERE Id = ?", late);
        assert.deepEqual(s.canBe(c1), { there: true, records: [many], lost: [] });
        s.fresh();
        const { record } = await s.book((c) => checkIn(c, many, 'fine'));
        // One of the three stays, as C1 may be it
        assert.deepEqual([record.quantity, s.records(fan).map(([, quantity, , state]) => [quantity, state]), s.counters(fan).checkedOut], [3, [[1, 'out'], [1, 'back'], [2, 'back']], 1]);
        assert.deepEqual(s.canBe(c1), { there: true, records: [many], lost: [] });
        assert.match(String(s.details()[0]), /^3x 'Fan' /);
        // The note is on the record the answer names, and only there
        const notes = (): unknown[] => s.recordsOf(fan).map((r) => r['Notes']);
        assert.deepEqual([record.id, notes()], [newest(s, fan), [null, 'dusty', 'fine']]);
        const undo = () => s.book((c) => reopen(c, { recordId: record.id, checkedInAt: apiDate(record.checkedInAt), notes: null }));
        if (place === 'laptop') { await s.refuses(undo, NO); continue; }
        assert.equal((await undo()).record.quantity, 3);
        assert.deepEqual([s.records(fan).map(([, quantity, , state]) => [quantity, state]), s.counters(fan).checkedOut, notes()], [[[1, 'out'], [1, 'out'], [2, 'out']], 4, [null, 'dusty', null]]);
        assert.deepEqual(s.canBe(c1), { there: true, records: [many, newest(s, fan)], lost: [] });
    }
});

installs('several records at once are lost, found and written off with the counters that fit them', async (s) => {
    for (const place of PLACES) {
        const fan = s.drill('Fan', 6), many = await put(s, fan, place, 1, 3), c1 = add(s, fan, `${fan}-C1`, 3), late = await put(s, fan, place, 4);
        // The Ids are those of the oldest record that is left, and of the pieces that are lost together
        const steps = [['lose', many, [6, 1, 3]], ['found', late, [6, 4, 0]], ['lose', many, [6, 1, 3]], ['writeOff', late, [3, 1, 0]]] as const;
        for (const [how, record, [quantity, checkedOut, lost]] of steps) {
            const press = how === 'lose' && s.records(fan).find(([id]) => id === many)![1] === 1 ? late : record;
            const size = Number(s.records(fan).find(([id]) => id === press)![1]), before = s.counters(fan);
            // C1 may be one of them: nobody knows which was lost
            const booked = await (how === 'writeOff' ? s.writeOff(press, 0) : s[how](press));
            assert.equal(booked.record.quantity, size, `${how}: as many as the record has`);
            const now = s.counters(fan), sum = (state: string): number => s.records(fan).filter(([, , , is]) => is === state).reduce((all, [, n]) => all + Number(n), 0);
            assert.deepEqual([now.checkedOut, now.lost], [sum('out'), sum('lost')], `${place} ${how}`);
            assert.equal(before.quantity - now.quantity, how === 'writeOff' ? size : 0);
            if (how === 'lose' && press === many) assert.deepEqual([now.quantity, now.checkedOut, now.lost], [quantity, checkedOut, lost]);
        }
        assert.ok(s.canBe(c1).records.includes(many), 'C1 may still be there');
    }
});

installs('a note on a record nobody named: the answer has the one from before, so undo gives it back', async (s) => {
    for (const quantity of [1, 2]) {
        const fan = s.drill('Fan', 5), one = await put(s, fan, 'check', 1), noteOf = (id: number): unknown => s.recordsOf(fan).find((r) => r['Id'] === id)!['Notes'];
        add(s, fan, `${fan}-N1`, 3);
        const two = await put(s, fan, 'check', 4, quantity);
        // N1 is not on the shelf: what is there came back since
        for (const n of [2, 3, 4].slice(0, 4 - quantity)) await wasOut(s, fan, add(s, fan, `${fan}-N${n}`, 5));
        for (const [note, id] of [['a', one], ['b', two]] as const) sql(s.file, 'UPDATE CheckoutRecords SET Notes = ? WHERE Id = ?', note, id);
        const { record, notesBefore } = await s.book((c) => checkIn(c, one, 'typed'));
        assert.deepEqual([record.id === two, record.notes, notesBefore, noteOf(one)], [quantity === 1, 'typed', 'b', 'a']);
        await s.book((c) => reopen(c, { recordId: record.id, checkedInAt: apiDate(record.checkedInAt), notes: notesBefore! }));
        assert.deepEqual([noteOf(one), noteOf(record.id), noteOf(two)], ['a', 'b', 'b']);
        // Without a note, and on the named record itself, the page knows it
        assert.equal('notesBefore' in await s.book((c) => checkIn(c, one, null)), false);
    }
    const saw = s.drill('Saw', 2), alone = await put(s, saw, 'check', 1);
    assert.equal('notesBefore' in await s.book((c) => checkIn(c, alone, 'typed')), false);
});

installs('undo brings back only what that check place released, all of it under the name the place has by now', async (s) => {
    const second = s.shelf('Second check');
    sql(s.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (?)', second);
    const fan = s.drill('Fan', 6), many = await put(s, fan, 'check', 1, 2);
    add(s, fan, 'C1', 3);
    const late = await put(s, fan, 'check', 4);
    await s.move(list([row(fan, 1, { recordId: 0 })], { locationId: second }));
    const elsewhere = began(s, newest(s, fan), 5);
    // One list releases both places at the same moment
    await s.move(list([row(fan, 2, { recordId: many }), row(fan, 1, { recordId: elsewhere })]));
    const back = s.recordsOf(fan).filter((r) => r['CheckedInAt'] !== null).map((r) => Number(r['Id'])), here = back.filter((id) => id !== elsewhere);
    assert.deepEqual([back.length, here.includes(late), here.length], [3, true, 2]);
    await s.book((c) => renameLocation(c, s.returns, 'Desk', null));
    const { record } = await s.book((c) => reopen(c, { recordId: here[0]!, checkedInAt: apiDate(NOW_TEXT), notes: null }));
    assert.equal(record.quantity, 2);
    assert.deepEqual(became(s, fan, [...here, elsewhere]), ['out', 'out', 'ended']);
    const holders = s.recordsOf(fan).filter((r) => r['CheckedInAt'] === null).map((r) => r['CheckedOutBy']);
    assert.deepEqual([holders.length, new Set(holders)], [3, new Set([storedHolder('Desk')])]);
});

installs('in a file that cannot be put together the number of a machine is not given to the only loan without asking', async (s) => {
    const fan = s.drill('Fan', 4), sam = began(s, await s.out(fan), 1), c1 = add(s, fan, 'C1', 5), ben = began(s, await s.out(fan, null, { by: 'Ben', quantity: 2 }), 6);
    await wasOut(s, fan, add(s, fan, 'C2', 7));
    await s.lose(sam);
    // Written off without its number, as before: C1 is nowhere by the rules
    sql(s.file, 'UPDATE CheckoutRecords SET IsLost = 0, WrittenOffAt = CheckedInAt WHERE Id = ?', sam);
    sql(s.file, 'UPDATE InventoryItems SET Quantity = 3, LostCount = 0 WHERE Id = ?', fan);
    assert.equal(s.canBe(c1).there, true);
    const enter = (recordId: number | null) => s.book((c) => numberMachine(c, { itemId: fan, number: 'C3', recordId }));
    await s.refuses(() => enter(null), 'Where is this machine right now?');
    const { id } = await enter(ben);
    assert.deepEqual(s.records(fan).filter(([, , , state]) => state === 'out').map(([, quantity, unit]) => [quantity, unit]), [[1, null], [1, id]]);
});

installs('more pieces than the place or the person has: refused with what is wrong, not with a question', async (s) => {
    const fan = s.drill('Fan', 4), there = await put(s, fan, 'check', 1, 2), three = [1, 2, 3].map((n) => add(s, fan, `D${n}`, 5));
    await s.refuses(() => s.move(list(three.map((unitId) => row(fan, 1, { unitId, recordId: there })))), 'Only 2 in check at Returns.');
    const hub = s.drill('Hub', 3), sam = began(s, await s.out(hub), 1), two = [1, 2].map((n) => add(s, hub, `H${n}`, 5));
    await s.refuses(() => s.move(list(two.map((unitId) => row(hub, 1, { unitId, recordId: sam })))), 'This checkout of Hub is no longer open.');
});

installs('a return is not undone when its piece can only be in a kit by now', async (s) => {
    const fan = s.drill('Fan', 2), [c1, c2] = [1, 2].map((n) => add(s, fan, `C${n}`, 1)) as [number, number], sam = began(s, await s.out(fan, c1), 2);
    const { record } = await s.back(sam), undo = () => s.book((c) => reopen(c, { recordId: sam, checkedInAt: apiDate(record.checkedInAt), notes: null }));
    s.kitOut('Case', [fan]);
    const kit = began(s, newest(s, fan), 28);
    // C2 is back from Eva since the kit is out
    sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, UnitId) VALUES (?, 'Eva', 1, ?, ?, 0, ?)`, fan, day(2), day(29), c2);
    assert.deepEqual(s.canBe(c1), { there: false, records: [kit], lost: [] });
    await s.refuses(undo, NO);
});

installs('the offers after a number is entered: only the checkouts its piece can be from', async (s) => {
    const fan = s.drill('Fan', 3), sam = began(s, await s.out(fan), 1), c1 = add(s, fan, 'C1', 5), ben = began(s, await s.out(fan, null, { by: 'Ben' }), 6);
    await wasOut(s, fan, add(s, fan, 'C2', 7));
    assert.deepEqual(s.canBe(c1).records, [sam]);
    const { outWithout } = await s.book((c) => addSerial(c, { itemId: fan, serialNumber: 'C3' }));
    assert.deepEqual(outWithout.map(({ recordId }) => recordId), [ben]);
    assert.equal(rows(s.file, 'SELECT count(*) AS n FROM ItemUnits WHERE InventoryItemId = ?', fan)[0]!['n'], 3);
    // One that was away: R1 can be the lost one, H1 came back after that was lent. So only H1 can be the one Eva has, and nothing is offered
    const hub = s.drill('Fan', 3), lost = began(s, await s.out(hub), 4), eva = began(s, await s.out(hub, null, { by: 'Eva' }), 6);
    const [r1, h1, h2] = ([['R1', 3], ['H1', 5], ['H2', 8]] as const).map(([serial, n]) => {
        const id = add(s, hub, serial, 9);
        sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, UnitId) VALUES (?, 'Kim', 1, ?, ?, 0, ?)`, hub, day(2), day(n), id);
        return id;
    }) as [number, number, number];
    await s.lose(lost);
    sql(s.file, 'UPDATE ItemUnits SET RetiredAt = ? WHERE Id = ?', day(9), r1);
    const again = await s.book((c) => addSerial(c, { itemId: hub, serialNumber: 'R1' }));
    assert.deepEqual([again.restored, again.outWithout, s.canBe(h1).records, s.canBe(h2).records], [true, [], [eva], []]);
    await s.refuses(() => s.link(eva, r1), asks('R1'));
});

installs('a wrong name for one piece is no reason to ask about another one that is certainly on the shelf, whatever the order of the rows', async (s) => {
    const hub = s.drill('Hub', 5), h3 = add(s, hub, 'H3', 1), sam = began(s, await s.out(hub), 3), [h1, h2] = [1, 2].map((n) => add(s, hub, `H${n}`, 5)) as [number, number];
    const fan = s.drill('Fan', 5), h = add(s, fan, 'H', 1), sams = began(s, await s.out(fan), 3), c1 = add(s, fan, 'C1', 5), bens = began(s, await s.out(fan, null, { by: 'Ben' }), 6);
    const [c2, c3, c4] = [2, 3, 4].map((n) => add(s, fan, `C${n}`, 8)) as [number, number, number];
    for (const id of [c3, c4]) await wasOut(s, fan, id);
    const shelf = { there: true, records: [], lost: [] };
    assert.deepEqual([h3, h, c1, c2].map((id) => s.canBe(id)), [shelf, shelf, { there: false, records: [sams], lost: [] }, { there: false, records: [bens], lost: [] }]);
    const from = (item: number, recordId: number | null, ...ids: number[]) => ids.map((unitId) => row(item, 1, { unitId, recordId }));
    for (const target of [{ intoUnitId: s.laptop.unit }, { locationId: s.returns }, { locationId: s.shelf('Shelf B') }]) {
        const [own, one, two] = [...from(hub, null, h3), ...from(hub, sam, h1, h2)] as const;
        for (const order of [[own, one, two], [one, own, two], [one, two, own]])
            await s.refuses(() => s.move(list(order.map((r) => r!), target)), 'This checkout of Hub is no longer open.');
        const [alone, wrong] = [...from(fan, null, h), ...from(fan, sams, c2)] as const;
        for (const order of [[wrong], [alone, wrong], [wrong, alone]]) await s.refuses(() => s.move(list(order.map((r) => r!), target)), asks('C2'));
    }
    assert.deepEqual([s.records(hub).length, s.canBe(h), s.canBe(c2).records], [1, shelf, [bens]], 'nothing was booked');
});
