// What waits at the check places (#462, stock/waiting.ts), on both databases (any-db.ts): which pieces are one entry, what is said of each, who had
// them, that what is set aside in a prepared order is none of them, that the overview counts the same pieces, and how many entries are answered.
import assert from 'node:assert/strict';
import { SERVER } from '../src/audit/who.ts';
import { dashboardSummary } from '../src/modules/dashboard/summary.ts';
import { MOST, waiting } from '../src/stock/waiting.ts';
import { accessTo } from './any-db.ts';
import { installs } from './machine-helpers.ts';
import { withOrdersOf } from './order-helpers.ts';
import { reviews, type Waiting } from './review-helpers.ts';
import { rows, sql, watched } from './stock-helpers.ts';

const short = (e: Waiting): string => `${e.quantity}x ${e.name}${e.unit === undefined ? '' : ` ${e.unit.serialNumber}`} at ${e.place?.name ?? '-'}`;

installs('one entry for each numbered piece, one for all of an item at one place; the oldest first, and what is settled last', async (fixture) => {
    const s = reviews(fixture), bench = s.at('Bench'), drill = s.drill('Drill', 20), saw = s.drill('Saw', 5, null), a = s.add(drill, 'A'), b = s.add(drill, 'B');
    assert.deepEqual(s.all(), { total: 0, pieces: 0, entries: [], places: [{ id: bench, name: 'Bench', inCheck: 0 }, { id: s.returns, name: 'Returns', inCheck: 0 }] });
    await s.hold(drill, 3);
    await s.hold(drill, 1, { unit: a, minutes: 1 });
    await s.hold(saw, 2, { minutes: 2 });
    await s.out(drill, null, { by: 'Kim' });
    const kim = Number(s.recordsOf(drill).at(-1)!['Id']);
    await s.hold(drill, 1, { record: kim, minutes: 3 });
    await s.hold(drill, 1, { unit: b, place: bench, minutes: 4 });
    await s.out(saw, null, { by: 'Kim' });
    await s.hold(saw, 1, { record: Number(s.recordsOf(saw).at(-1)!['Id']), place: bench, minutes: 5 });
    const said = s.all();
    assert.deepEqual(said.entries.map(short), ['4x Drill at Returns', '1x Drill A at Returns', '2x Saw at Returns', '1x Drill B at Bench', '1x Saw at Bench']);
    assert.deepEqual([said.total, said.pieces, said.places.map((p) => p.inCheck)], [5, 9, [2, 7]]);
    assert.deepEqual(s.all(saw).entries.map(short), ['2x Saw at Returns', '1x Saw at Bench'], 'only this item');
    assert.deepEqual([s.all(9999).entries, s.all(9999).total], [[], 0]);

    // Everything of one entry; since and recordId are those of the oldest record
    const first = Number(s.recordsOf(drill)[0]!['Id']);
    assert.deepEqual(said.entries[0], { recordId: first, itemId: drill, name: 'Drill', sku: null, quantity: 4, place: { id: s.returns, name: 'Returns' }, since: '2026-12-15T12:00:00.000Z', settled: false, location: 'Shelf A', notes: null });
    assert.equal(said.entries[2]!.location, null);

    // A number that was removed since: the piece cannot be told apart any more
    sql(s.file, "UPDATE ItemUnits SET RetiredAt = '2026-12-15 13:00:00' WHERE Id = ?", a);
    assert.deepEqual(s.all(drill).entries.map(short), ['5x Drill at Returns', '1x Drill B at Bench']);
});

installs('a deleted check place, a condition with its standard location, the own shelf of a piece, notes and parts', async (fixture) => {
    const s = reviews(fixture), { laptop, ram } = s, bench = s.at('Bench'), own = s.shelf('Shelf 9'), box = s.shelf('Box');
    sql(s.file, 'UPDATE Locations SET ParentId = ? WHERE Id = ?', box, own);
    sql(s.file, 'UPDATE ItemUnits SET LocationId = ? WHERE Id = ?', own, laptop.unit);
    sql(s.file, "UPDATE ItemUnits SET AssetNumber = 'INV-7', AssetKey = 'INV-7' WHERE Id = ?", laptop.unit);
    const broken = await s.condition('Broken', s.returns);
    // Parts with and without a number, one of them lost in it: what is lost is not inside any more
    s.install(ram, laptop.ref, { quantity: 2 });
    const board = s.drill('Board', 1);
    s.install(board, laptop.ref, { unit: s.add(board, 'B-1') });
    const lost = s.install(ram, laptop.ref);
    sql(s.file, "UPDATE CheckoutRecords SET IsLost = 1, CheckedInAt = '2026-12-02 08:00:00' WHERE Id = ?", lost);
    sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = CheckedOutCount - 1, LostCount = LostCount + 1 WHERE Id = ?', ram);
    await s.hold(laptop.item, 1, { unit: laptop.unit });
    await s.hold(ram, 1, { record: 0 });
    await s.hold(ram, 1, { record: 0, place: bench, minutes: 1 });
    const [record, other] = [s.one(laptop.item).recordId, s.all(ram).entries[1]!.recordId];
    s.note(record, ' \n ');
    s.note(other, 'Dropped');
    await s.give(laptop.unit, broken);
    const said = s.one(laptop.item);
    assert.deepEqual([said.location, said.settled, said.parts, said.notes, said.unit!.condition!.name], ['Shelf 9', true, 3, null, 'Broken']);
    assert.deepEqual((said as unknown as { locationIn: string[] }).locationIn, ['Box']);
    assert.deepEqual(s.all().entries.map(short), ['1x RAM at Returns', '1x RAM at Bench', '1x Laptop L1 at Returns'], 'settled comes last although it is the oldest');
    assert.deepEqual(s.all().conditions!.map((c) => c.name), ['Broken']);
    assert.equal(s.all(ram).entries[1]!.notes, 'Dropped');

    // The place is deleted, by hand or by an older release: still in check, at no place
    await s.drop(bench);
    const gone = s.all(ram).entries.find((e) => e.place === null)!;
    assert.deepEqual([short(gone), s.all().places.map((p) => p.name)], ['1x RAM at -', ['Returns']]);
});

installs('the notes of several records are one text, the oldest first, without the empty ones', async (fixture) => {
    const s = reviews(fixture), drill = s.drill('Drill', 9), record = (): number => Number(s.recordsOf(drill).at(-1)!['Id']);
    for (const [minutes, text] of [[0, 'First'], [1, ''], [2, 'Second\nline']] as const) {
        await s.out(drill, null, { by: `P${minutes}` });
        await s.hold(drill, 1, { record: record(), minutes });
        s.note(record(), text);
    }
    assert.deepEqual([s.one(drill).notes, s.one(drill).quantity], ['First\nSecond\nline', 3]);
});

installs('who had it: only when one loan ended in the moment the check began', async (fixture) => {
    const s = reviews(fixture), drill = s.drill('Drill', 30), saw = s.drill('Saw', 9), a = s.add(drill, 'A');
    const from = (item: number): (string | undefined)[] => s.all(item).entries.map((e) => e.from);

    // A numbered piece, from a person, and one that was on the shelf
    await s.out(drill, a, { by: 'Kim' });
    await s.hold(drill, 1, { unit: a, minutes: 1 });
    assert.deepEqual(from(drill), ['Kim']);
    const b = s.add(drill, 'B');
    await s.hold(drill, 1, { unit: b, minutes: 2 });
    assert.deepEqual(from(drill), ['Kim', undefined]);
    // It goes to another check place: the same record, and the same name
    const bench = s.at('Bench');
    await s.hold(drill, 1, { unit: a, place: bench, minutes: 3 });
    assert.deepEqual(s.all(drill).entries.map((e) => [e.place!.name, e.from]), [['Bench', 'Kim'], ['Returns', undefined]]);

    // Without a number: one hand-in has the name, a group of two has none
    const kim = await s.out(saw, null, { by: 'Kim', quantity: 2 });
    await s.hold(saw, 2, { record: kim, minutes: 4 });
    assert.deepEqual(from(saw), ['Kim']);
    await s.hold(saw, 1, { record: 0, minutes: 5 });
    assert.deepEqual(from(saw), [undefined]);

    // In one moment some come from a person and some from the shelf: nobody is named, whichever place they went to
    const bit = s.drill('Bit', 9), leo = await s.out(bit, null, { by: 'Leo' });
    await s.hold(bit, 1, { record: leo, minutes: 6 });
    await s.hold(bit, 1, { record: 0, place: bench, minutes: 6 });
    assert.deepEqual(from(bit), [undefined, undefined]);
    // Also when the other one was released since
    await s.back(s.all(bit).entries.find((e) => e.place!.name === 'Returns')!.recordId);
    assert.deepEqual(from(bit), [undefined]);

    // Two loans that ended in the same moment, one of them into check
    const cap = s.drill('Cap', 9), [mia, ben] = [await s.out(cap, null, { by: 'Mia' }), await s.out(cap, null, { by: 'Ben' })];
    await s.book((c) => c.db.prepare('UPDATE "CheckoutRecords" SET "CheckedInAt" = ? WHERE "Id" = ?').run('2026-12-15 12:07:00', BigInt(ben)));
    sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = CheckedOutCount - 1 WHERE Id = ?', cap);
    await s.hold(cap, 1, { record: mia, minutes: 7 });
    assert.deepEqual(from(cap), [undefined]);

    // A part that came out of a machine
    const part = s.install(s.ram, s.laptop.ref);
    await s.hold(s.ram, 1, { record: part, minutes: 8 });
    assert.match(from(s.ram)[0]!, /Laptop/);
});

installs('what is set aside in a prepared order is never listed; what left it is', async (fixture) => {
    const s = reviews(fixture), orders = withOrdersOf(s), drill = s.drill('Drill', 9), a = s.add(drill, 'A'), order = await orders.make();
    await orders.aside(order, drill, 2);
    await orders.aside(order, drill, 1, a);
    assert.deepEqual([s.all().entries, s.all().total], [[], 0]);
    await s.hold(drill, 1, { record: 0, minutes: 1 });
    assert.deepEqual(s.all().entries.map(short), ['1x Drill at Returns']);
    // An ended order whose record an older release put into check: nobody else has it
    sql(s.file, "UPDATE PreparedOrders SET EndedAt = '2026-12-15 12:30:00' WHERE Id = ?", order);
    assert.deepEqual(s.all().entries.map(short).toSorted(), ['1x Drill A at -', '1x Drill at Returns', '2x Drill at -']);
    sql(s.file, 'UPDATE PreparedOrders SET EndedAt = NULL WHERE Id = ?', order);
});

installs('the overview and the worklist are about the same pieces', async (fixture) => {
    const s = reviews(fixture), orders = withOrdersOf(s), bench = s.at('Bench'), drill = s.drill('Drill', 20), saw = s.drill('Saw', 9), shelf = s.shelf('Shelf B');
    const conditions = [await s.condition('Broken', s.returns), await s.condition('Loan only', shelf), await s.condition('Test device'), null];
    for (const [n, condition] of conditions.entries()) for (const place of [s.returns, bench]) {
        const unit = s.add(drill, `U${n}-${place}`);
        await s.give(unit, condition);
        await s.hold(drill, 1, { unit, place, minutes: n });
    }
    await s.hold(saw, 2);
    await s.hold(saw, 1, { record: 0, place: bench, minutes: 1 });
    await orders.aside(await orders.make(), saw, 2);
    await s.out(saw, null, { by: 'Kim' });
    s.install(s.ram, s.laptop.ref);
    const fits = async (): Promise<[number, number, number]> => {
        const said = s.all(), d = await dashboardSummary(accessTo(s.file), { now: Date.UTC(2026, 11, 20, 12), zone: 'UTC', hosted: false, maintenance: true, unknown: '-' });
        const open = said.entries.filter((e) => !e.settled), of = (list: readonly { quantity: number }[]): number => list.reduce((sum, e) => sum + e.quantity, 0);
        assert.deepEqual([d.inCheckCount, d.settledCount, of(d.inCheck.rows)], [said.pieces, of(said.entries) - of(open), of(open)]);
        assert.deepEqual(d.inCheck.rows.map((r) => `${r.recordId}`).toSorted(), rows(s.file, `SELECT r.Id FROM CheckoutRecords r INNER JOIN CheckRecords k ON k.CheckoutRecordId = r.Id
            WHERE r.CheckedInAt IS NULL AND r.IsLost = 0 AND k.LocationId IS NOT NULL`).map((r) => String(r['Id'])).filter((id) => !said.entries.some((e) => e.settled && String(e.recordId) === id)).toSorted());
        return [d.inCheckCount, d.settledCount, said.total];
    };
    assert.deepEqual(await fits(), [11, 1, 10]);
    const settled = s.all().entries.find((e) => e.settled)!;
    await s.give(settled.unit!.id, null);
    assert.deepEqual(await fits(), [11, 0, 10]);
});

installs('at most 500 entries are answered, the oldest, with how many there are; the item of one that is not shown still finds it', async (fixture) => {
    const s = reviews(fixture), many = s.drill('Many', MOST + 20), other = s.drill('Late', 1);
    await s.access.write(SERVER, (db) => {
        for (let n = 0; n < MOST + 20; n++) {
            const at = `2026-12-10 08:${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
            db.prepare('INSERT INTO "ItemUnits" ("InventoryItemId", "SerialNumber", "SerialKey", "CreatedAt", "LeftStock") VALUES (?, ?, ?, ?, 0)').run(BigInt(many), `N${n}`, `N${n}`, at);
            const unit = db.prepare('SELECT max("Id") AS "n" FROM "ItemUnits"').get()!['n'] as bigint;
            db.prepare(`INSERT INTO "CheckoutRecords" ("InventoryItemId", "CheckedOutBy", "Quantity", "CheckedOutAt", "IsLost", "UnitId") VALUES (?, 'In check: Returns', 1, ?, 0, ?)`).run(BigInt(many), at, unit);
            const record = db.prepare('SELECT max("Id") AS "n" FROM "CheckoutRecords"').get()!['n'] as bigint;
            db.prepare('INSERT INTO "CheckRecords" ("CheckoutRecordId", "LocationId") VALUES (?, ?)').run(record, BigInt(s.returns));
        }
        db.prepare('UPDATE "InventoryItems" SET "CheckedOutCount" = ? WHERE "Id" = ?').run(BigInt(MOST + 20), BigInt(many));
    });
    await s.hold(other, 1);
    const said = s.all();
    assert.equal(s.all(many).entries.length, MOST + 20, 'of one item all of them');
    assert.deepEqual([said.entries.length, said.total, said.pieces, said.entries[0]!.unit!.serialNumber, said.entries.at(-1)!.unit!.serialNumber], [MOST, MOST + 21, MOST + 21, 'N0', `N${MOST - 1}`]);
    assert.deepEqual(s.all(other).entries.map(short), ['1x Late at Returns']);
    // As many questions to the database for all of them as for one
    const asked = (item: number): number => s.read((db) => { const w = watched(db); waiting(w.db, item); return w.statements.length; });
    assert.equal(asked(many), asked(other));
});
