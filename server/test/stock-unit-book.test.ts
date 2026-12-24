// Bookings of one piece with a serial number (#10): out, back, lost, found and written off (src/stock/records.ts), the record
// that gets its piece later (linkUnit), and a shelf of its own (setUnitPlace); what is refused, and in which words; bookings by
// SKU beside numbered pieces; and that a message and a log line name the piece. At the end of each test the counters are those of the
// records and no row points at one that is gone.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { openDb, type Db } from '../src/db/sqlite.ts';
import { checkInKit, checkOutKit, markKitLost } from '../src/modules/kits/kit-book.ts';
import { sendOut, takeBack } from '../src/modules/maintenance/maintenance.ts';
import type { Json } from '../src/lib/dotnet-json.ts';
import { openGroups } from '../src/stock/check.ts';
import { counterDifferences } from '../src/stock/counter-check.ts';
import { setUnitPlace } from '../src/stock/item-location.ts';
import { itemById } from '../src/stock/item-row.ts';
import { checkIn, checkOut, linkRecord, markFound, markLost, release, writeOff } from '../src/stock/records.ts';
import { pieceCounts } from '../src/stock/units.ts';
import { list, row, scans } from './scan-helpers.ts';
import { NOW_TEXT, refusal, rows, sql } from './stock-helpers.ts';
import { addUnit, AT, type Cells } from './stock-read-helpers.ts';

function pieces(t: TestContext) {
    const s = scans(t);
    const read = <T>(body: (db: Db) => T): T => {
        const db = openDb(s.file, { readOnly: true });
        try {
            return body(db);
        } finally {
            db.close();
        }
    };
    const out = async (itemId: number, unitId: number | null = null, more: { quantity?: number; by?: string } = {}): Promise<number> =>
        (await s.book((c) => checkOut(c, { itemId, checkedOutBy: more.by ?? 'Sam', quantity: more.quantity ?? 1, notes: null, unitId }))).record.id;
    const returns = s.shelf('Returns');
    sql(s.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (?)', returns);
    return {
        ...s, out, returns,
        add: (item: number, serial: string, more: Cells = {}): number => addUnit(s.file, item, serial, more),
        back: (record: number, unitId: number | null = null) => s.book((c) => checkIn(c, record, null, { unitId })),
        lose: (record: number) => s.book((c) => markLost(c, record, null)),
        found: (record: number) => s.book((c) => markFound(c, record, null)),
        writeOff: (record: number) => s.book((c) => writeOff(c, record, null)),
        link: async (record: number, unit: number): Promise<number> => (await s.book((c) => linkRecord(c, record, unit))).id,
        place: (item: number, unit: number, location: number) => s.book((c) => setUnitPlace(c, item, unit, location)),
        check: (item: number, quantity = 1, recordId: number | null = null) => s.move(list([row(item, quantity, { recordId })], { locationId: returns })),
        unit: (id: number) => rows(s.file, 'SELECT LocationId, RetiredAt, LeftStock FROM ItemUnits WHERE Id = ?', id)[0]!,
        /** Id, quantity, piece and state of every record of an item. */
        records: (item: number) => s.recordsOf(item).map((r) => [r['Id'], r['Quantity'], r['UnitId'], r['IsLost'] ? 'lost' : r['WrittenOffAt'] !== null ? 'gone' : r['CheckedInAt'] === null ? 'out' : 'back']),
        counts: (item: number): number[] => read((db) => {
            const found = pieceCounts(db, itemById(db, item)!)!;
            return [found.active, found.withoutNumber, found.outWithout];
        }),
        sound: (): void => assert.deepEqual([rows(s.file, 'PRAGMA foreign_key_check'), read(counterDifferences)], [[], []]),
        details: (): unknown[] => s.logs().map((l) => l['Details']),
        fresh: (): void => ['Notifications', 'ActivityLogs'].forEach((table) => sql(s.file, `DELETE FROM ${table}`)),
        /** Refused with this text, and nothing is written. */
        refuses: async (booking: () => Promise<unknown>, text: string): Promise<void> => {
            const all = (): string => s.everything() + JSON.stringify(['ItemUnits', 'CheckRecords'].map((table) => rows(s.file, `SELECT * FROM ${table}`)));
            const before = all();
            assert.equal(await refusal(booking()), text);
            assert.equal(all(), before);
        },
    };
}

const cameBack = (serial: string): string => `S/N ${serial} has come back since this checkout began, so it is not one of the pieces still out.`;

const books = (name: string, body: (s: ReturnType<typeof pieces>) => Promise<void>): Promise<void> => test(name, async (t) => {
    const s = pieces(t);
    await body(s);
    s.sound();
});

books('one piece out and back: the record has it, and every message and log line names it', async (s) => {
    const drill = s.reusable('Drill', 3, 'DR-1');
    const a = s.add(drill, 'FXC');
    const { record } = await s.book((c) => checkOut(c, { itemId: drill, checkedOutBy: 'Sam', quantity: 1, notes: null, jobNumber: 'J-7', unitId: a }));
    assert.deepEqual([record.unit, s.records(drill), s.counts(drill)], [{ id: a, serialNumber: 'FXC' }, [[record.id, 1, a, 'out']], [1, 2, 0]]);
    const back = await s.back(record.id);
    assert.deepEqual([back.record.unit, s.records(drill), s.counters(drill)], [record.unit, [[record.id, 1, a, 'back']], { quantity: 3, checkedOut: 0, lost: 0 }]);
    assert.deepEqual(s.details(), ["'Sam' checked out 1x 'Drill (S/N FXC)' (job J-7)", "'Sam' checked in 1x 'Drill (S/N FXC)'"]);
    const item = { id: drill, name: 'Drill', sku: 'DR-1', quantity: 3 };
    assert.deepEqual(s.messages(), [
        ['notice', 'checkout', { item: 'Drill (S/N FXC)', by: 'Sam', client: null, quantity: 1 }],
        ['event', 'item.checkout', { item, actor: 'alex', checkedOutBy: 'Sam', quantity: 1, serialNumber: 'FXC' }],
        ['notice', 'checkin', { item: 'Drill (S/N FXC)', by: 'Sam', quantity: 1 }],
        ['event', 'item.checkin', { item, actor: 'alex', checkedOutBy: 'Sam', quantity: 1, serialNumber: 'FXC' }],
    ] satisfies [string, string, Json][]);
    // Naming the piece the record has already changes nothing
    await s.back(await s.out(drill, a), a);
    assert.equal(s.counters(drill).checkedOut, 0);
});

books('a piece that cannot go out: each reason has its words', async (s) => {
    const drill = s.reusable('Drill', 6), saw = s.reusable('Saw', 2);
    const [a, b, c, d] = ['A', 'B', 'C', 'D'].map((serial) => s.add(drill, serial)) as [number, number, number, number];
    const removed = s.add(drill, 'R', { RetiredAt: AT }), other = s.add(saw, 'A');
    await s.out(drill, a, { by: 'Kim' });
    await s.lose(await s.out(drill, b));
    await s.check(drill, 1, await s.out(drill, c));
    const refuses = (unit: number, text: string, quantity = 1) => s.refuses(() => s.out(drill, unit, { quantity }), text);
    await refuses(a, 'S/N A is already checked out to Kim.');
    await refuses(b, 'S/N B is marked as lost. Mark it as found first.');
    await refuses(c, 'S/N C is in check. Release it first.');
    await refuses(removed, 'S/N R was removed from this item.');
    for (const unit of [other, 999, 0]) await refuses(unit, 'This serial number no longer exists.');
    await refuses(d, 'The quantity of a piece with a serial number is always 1.', 2);
    await refuses(d, 'Quantity must be at least 1.', 0);
    await s.out(drill, d);
});

books('a free piece while nothing is available: a return helps only if something is out without a number', async (s) => {
    const drill = s.reusable('Drill', 2), pump = s.reusable('Pump', 2);
    const kit = s.kit('Case', [[drill, 1]]);
    const a = s.add(drill, 'A'), p = s.add(pump, 'P');
    // The kit takes by count, which may have been the numbered one
    await s.book((c) => checkOutKit(c, { kitId: kit, quantity: 2, checkedOutBy: 'Bea', clientId: null, notes: null, allowPartialFallback: false, jobNumber: null }));
    assert.deepEqual(s.counts(drill), [1, 0, 2]);
    await s.refuses(() => s.out(drill, a), 'S/N A cannot be handed out: nothing of Drill is available. Return the piece first.');
    await s.book((c) => sendOut(c, { itemId: pump, quantity: 2, vendorId: null, notes: null }));
    await s.refuses(() => s.out(pump, p), 'S/N P cannot be handed out: nothing of Pump is available.');
    await s.book((c) => takeBack(c, pump, null));
    await s.lose(await s.out(pump, null));
    await s.out(pump, p);
    // The kit's record becomes that of the piece, which stays one of the kit
    const [kitRecord] = s.records(drill) as [[number]];
    const linked = await s.link(kitRecord[0], a);
    assert.deepEqual(s.records(drill), [[kitRecord[0], 1, null, 'out'], [linked, 1, a, 'out']]);
    assert.deepEqual(s.recordsOf(drill).map((r) => r['KitCheckoutId']), [1, 1]);
    await s.book((c) => checkInKit(c, 1, null));
    assert.deepEqual([s.records(drill).map((r) => r[3]), s.counts(drill)], [['back', 'back'], [1, 1, 0]]);
    await s.out(drill, a);
});

books('by SKU: only the pieces without a number, after the refusals of every item', async (s) => {
    const drill = s.reusable('Drill', 5);
    const [a, b, c] = ['A', 'B', 'C'].map((serial) => s.add(drill, serial)) as [number, number, number];
    await s.refuses(() => s.out(drill, null, { quantity: 6 }), 'Only 5 available. Cannot check out 6.');
    await s.refuses(() => s.out(drill, null, { quantity: 3 }), 'Only 2 available without a serial number. Scan the serial numbers of the others.');
    await s.out(drill, null, { quantity: 2 });
    await s.refuses(() => s.out(drill), 'Every available piece of Drill has a serial number. Scan the serial number.');
    // A list says the same, as it books the same way
    await s.refuses(() => s.move(list([row(drill)], { to: 'Sam' })), 'Every available piece of Drill has a serial number. Scan the serial number.');
    for (const unit of [a, b, c]) await s.out(drill, unit);
    await s.refuses(() => s.out(drill), 'Only 0 available. Cannot check out 1.');
    // Removed numbers: the item is booked as ever
    const saw = s.reusable('Saw', 2);
    s.add(saw, 'A', { RetiredAt: AT });
    assert.deepEqual([(await s.back(await s.out(saw, null, { quantity: 2 }))).record.unit, s.counters(saw).checkedOut], [null, 0]);
});

books('lost, found and written off: the piece stays with its record, and leaves with it', async (s) => {
    const drill = s.reusable('Drill', 2), shelf = s.shelf('Shelf B');
    const a = s.add(drill, 'A', { LocationId: shelf }), b = s.add(drill, 'B');
    const record = await s.out(drill, a);
    s.fresh();
    await s.lose(record);
    assert.deepEqual([s.records(drill), s.counts(drill)], [[[record, 1, a, 'lost']], [2, 0, 0]]);
    await s.found(record);
    assert.deepEqual(s.records(drill), [[record, 1, a, 'out']]);
    await s.lose(record);
    assert.deepEqual(s.unit(a), { LocationId: shelf, RetiredAt: null, LeftStock: 0 });
    const gone = await s.writeOff(record);
    assert.deepEqual([gone.record.unit, s.records(drill), s.counters(drill)], [{ id: a, serialNumber: 'A' }, [[record, 1, a, 'gone']], { quantity: 1, checkedOut: 0, lost: 0 }]);
    assert.deepEqual([s.unit(a), s.counts(drill)], [{ LocationId: null, RetiredAt: NOW_TEXT, LeftStock: 1 }, [1, 0, 0]]);
    assert.deepEqual(s.details(), ["1x 'Drill (S/N A)' marked as lost (checked out by 'Sam')", "1x 'Drill (S/N A)' marked as found (was checked out by 'Sam')",
        "1x 'Drill (S/N A)' marked as lost (checked out by 'Sam')", "1x 'Drill (S/N A)' written off (lost by 'Sam'), quantity is now 1"]);
    assert.deepEqual(s.messages()[0], ['notice', 'lost', { item: 'Drill (S/N A)', by: 'Sam', quantity: 1 }]);
    assert.deepEqual(s.messages().filter(([kind]) => kind === 'event').map(([, name, payload]) => [name, (payload as { serialNumber?: string }).serialNumber]),
        [['item.lost', 'A'], ['item.found', 'A'], ['item.lost', 'A'], ['item.writtenoff', 'A']]);
    await s.refuses(() => s.out(drill, a), 'S/N A was removed from this item.');
    // Written off without a number: every number stays
    sql(s.file, 'UPDATE InventoryItems SET Quantity = 2 WHERE Id = ?', drill);
    const plain = await s.out(drill);
    await s.lose(plain);
    await s.writeOff(plain);
    assert.deepEqual([s.unit(b)['RetiredAt'], s.counts(drill)], [null, [1, 0, 0]]);
});

books('linkUnit: one of three gets its number and a record of its own; what cannot be linked is refused', async (s) => {
    const drill = s.reusable('Drill', 5), saw = s.reusable('Saw', 1);
    const three = await s.out(drill, null, { quantity: 3 });
    const a = s.add(drill, 'A'), b = s.add(drill, 'B'), other = s.add(saw, 'A'), removed = s.add(drill, 'R', { RetiredAt: AT });
    s.fresh();
    const linked = await s.link(three, a);
    assert.deepEqual([s.records(drill), s.counts(drill), s.counters(drill).checkedOut], [[[three, 2, null, 'out'], [linked, 1, a, 'out']], [2, 1, 2], 3]);
    assert.deepEqual([s.logs().map((l) => [l['Action'], l['EntityId'], l['Details']]), s.messages()],
        [[['UnitLinked', drill, "'Drill (S/N A)' is the piece held by 'Sam'"]], []]);
    await s.refuses(() => s.link(linked, b), 'This checkout already has a serial number.');
    await s.refuses(() => s.back(linked, b), 'This checkout already has a serial number.');
    await s.refuses(() => s.link(three, a), 'S/N A is already checked out to Sam.');
    await s.refuses(() => s.link(three, removed), 'S/N R was removed from this item.');
    for (const unit of [other, 999]) await s.refuses(() => s.link(three, unit), 'This serial number no longer exists.');
    await s.refuses(() => s.link(999, b), 'Checkout record not found.');
    await s.back(linked);
    await s.refuses(() => s.link(linked, b), 'This item is already checked in.');
    // The rest of the record is one piece less each time; the last one keeps the record. The piece that is back is not one of them
    await s.refuses(() => s.link(three, a), cameBack('A'));
    const c = s.add(drill, 'C');
    assert.notEqual(await s.link(three, c), three);
    assert.equal(await s.link(three, b), three);
    assert.deepEqual(s.records(drill).map((r) => r.slice(1)), [[1, b, 'out'], [1, a, 'back'], [1, c, 'out']]);
});

books('a return that names the piece takes back only that one, in check too', async (s) => {
    const drill = s.reusable('Drill', 5);
    const three = await s.out(drill, null, { quantity: 3 });
    const a = s.add(drill, 'A'), b = s.add(drill, 'B');
    s.fresh();
    const { record } = await s.back(three, a);
    assert.deepEqual([record.quantity, record.unit?.id, record.checkedInAt], [1, a, NOW_TEXT]);
    assert.deepEqual([s.records(drill), s.counters(drill).checkedOut], [[[three, 2, null, 'out'], [record.id, 1, a, 'back']], 2]);
    assert.deepEqual(s.details(), ["'Drill (S/N A)' is the piece held by 'Sam'", "'Sam' checked in 1x 'Drill (S/N A)'"]);
    assert.deepEqual(s.messages()[0], ['notice', 'checkin', { item: 'Drill (S/N A)', by: 'Sam', quantity: 1 }]);
    await s.refuses(() => s.back(record.id, b), 'This item is already checked in.');
    // In check: the mark goes along, and the release has no message
    await s.check(drill, 2, three);
    const [held] = s.records(drill).filter((r) => r[3] === 'out') as [[number]];
    s.fresh();
    const released = (await s.back(held[0], b)).record.id;
    assert.deepEqual([s.records(drill).filter((r) => r[0] === held[0] || r[0] === released), s.messages()], [[[held[0], 1, null, 'out'], [released, 1, b, 'back']], []]);
    assert.deepEqual(s.details(), ["'Drill (S/N B)' is the piece held by 'In check: Returns'", "1x 'Drill (S/N B)' checked and back in stock"]);
    assert.equal(rows(s.file, 'SELECT 1 FROM CheckRecords WHERE CheckoutRecordId = ?', released).length, 1);
});

books('a return that names the piece, sent again, takes no second piece back; a later loan may be of that piece', async (s) => {
    const drill = s.reusable('Drill', 5);
    const three = await s.out(drill, null, { quantity: 3 });
    const a = s.add(drill, 'A');
    const answers = await Promise.allSettled([1, 2, 3].map(() => s.back(three, a)));
    assert.deepEqual(answers.map((r) => (r.status === 'rejected' ? (r.reason as Error).message : 'back')).sort(), [cameBack('A'), cameBack('A'), 'back']);
    assert.equal(s.counters(drill).checkedOut, 2);
    // Nor from the check place
    await s.check(drill, 2, three);
    const held = Number(s.records(drill).find((r) => r[3] === 'out')![0]);
    const b = s.add(drill, 'B');
    await s.back(held, b);
    await s.refuses(() => s.back(held, b), cameBack('B'));
    // A loan that began before the piece came back cannot be about it, one that began later can
    await s.back(held);
    const kim = await s.out(drill);
    const begins = (at: string): void => sql(s.file, 'UPDATE CheckoutRecords SET CheckedOutAt = ? WHERE Id = ?', at, kim);
    begins('2026-12-15 11:59:59.9999999');
    await s.refuses(() => s.back(kim, a), cameBack('A'));
    begins('2026-12-15 12:00:00.0000001');
    await s.back(kim, a);
    assert.deepEqual([s.records(drill).at(-1), s.counters(drill).checkedOut], [[kim, 1, a, 'back'], 0]);
});

books('in the one message of a list the piece has its name, out and back', async (s) => {
    const drill = s.reusable('Drill', 2);
    const a = s.add(drill, 'A');
    const { record } = await s.book((c) => checkOut(c, { itemId: drill, checkedOutBy: 'Sam', quantity: 1, notes: null, unitId: a }), { batch: true });
    await s.check(drill, 1, record.id);
    const line = { item: 'Drill (S/N A)', who: 'Sam', quantity: 1 };
    assert.deepEqual(s.messages().filter(([kind]) => kind === 'notice'),
        [['notice', 'batch', { pushes: [{ out: true, ...line }] }], ['notice', 'batch', { pushes: [{ out: false, ...line, check: 'Returns' }] }]]);
});

books('from one check place to another, and released: only a booking of one record names a piece', async (s) => {
    const drill = s.reusable('Drill', 3), second = s.shelf('Second');
    sql(s.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (?)', second);
    const a = s.add(drill, 'A');
    await s.check(drill, 1, await s.out(drill, a));
    const [held] = s.records(drill).at(-1) as [number];
    s.fresh();
    await s.move(list([row(drill, 1, { recordId: held })], { locationId: second }));
    assert.deepEqual([s.details(), s.records(drill).at(-1)], [["1x 'Drill (S/N A)' put into check at 'Second'"], [held, 1, a, 'out']]);
    // Two records at once are not about one piece
    await s.move(list([row(drill, 1, { recordId: 0 })], { locationId: second }));
    s.fresh();
    await s.book((c) => release(c, itemById(c.db, drill)!, openGroups(c.db, drill).flatMap((g) => g.records), null));
    assert.deepEqual([s.details(), s.counters(drill).checkedOut], [["2x 'Drill' checked and back in stock"], 0]);
});

books('into check from a person: the record in check has the piece', async (s) => {
    const drill = s.reusable('Drill', 2);
    const a = s.add(drill, 'A');
    const record = await s.out(drill, a);
    s.fresh();
    await s.check(drill, 1, record);
    const held = s.records(drill).at(-1)!;
    assert.deepEqual([s.records(drill)[0], held.slice(1)], [[record, 1, a, 'back'], [1, a, 'out']]);
    assert.deepEqual(s.details(), ["'Sam' checked in 1x 'Drill (S/N A)'", "1x 'Drill (S/N A)' put into check at 'Returns'"]);
    await s.refuses(() => s.out(drill, a), 'S/N A is in check. Release it first.');
    await s.lose(Number(held[0]));
    assert.deepEqual(s.messages().at(-2), ['notice', 'lost', { item: 'Drill (S/N A)', by: 'In check: Returns', quantity: 1, check: 'Returns' }]);
    await s.found(Number(held[0]));
    await s.back(Number(held[0]));
    await s.out(drill, a);
});

books('the only piece lost inside a kit: linked, then written off, or found and returned', async (s) => {
    for (const found of [false, true]) {
        const drill = s.reusable(`Drill ${found}`, 1), kit = s.kit(`Case ${found}`, [[drill, 1]]);
        const a = s.add(drill, 'A');
        await s.book((c) => checkOutKit(c, { kitId: kit, quantity: 1, checkedOutBy: 'Bea', clientId: null, notes: null, allowPartialFallback: false, jobNumber: null }));
        const checkout = Number(rows(s.file, 'SELECT max(Id) AS n FROM KitCheckouts')[0]!['n']);
        await s.book((c) => markKitLost(c, checkout));
        const [[record]] = s.records(drill) as [[number]];
        await s.refuses(() => s.writeOff(record), 'This cannot be written off without a serial number: more pieces would have one than are left. Say first which piece was lost.');
        await s.refuses(() => s.out(drill, a), `S/N A cannot be handed out: nothing of Drill ${found} is available.`);
        s.fresh();
        assert.equal(await s.link(record, a), record);
        assert.deepEqual([s.records(drill), s.counters(drill)], [[[record, 1, a, 'lost']], { quantity: 1, checkedOut: 0, lost: 1 }], 'a lost record stays lost');
        assert.deepEqual(s.details(), [`'Drill ${found} (S/N A)' is the piece lost by 'Bea'`]);
        if (found) {
            await s.found(record);
            await s.back(record);
            assert.deepEqual([s.counts(drill), s.counters(drill)], [[1, 0, 0], { quantity: 1, checkedOut: 0, lost: 0 }]);
        } else {
            await s.writeOff(record);
            assert.deepEqual([s.unit(a)['LeftStock'], s.counters(drill)], [1, { quantity: 0, checkedOut: 0, lost: 0 }]);
        }
    }
});

books('lost with a number that was removed since: another piece can be named, then it is written off', async (s) => {
    const drill = s.reusable('Drill', 1);
    const old = s.add(drill, 'OLD');
    const record = await s.out(drill, old);
    await s.lose(record);
    sql(s.file, 'UPDATE ItemUnits SET RetiredAt = ? WHERE Id = ?', AT, old);
    const a = s.add(drill, 'A');
    // This one was here meanwhile, which does not matter for a lost record: nothing comes back with it
    sql(s.file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, CheckedInAt, IsLost, UnitId) VALUES (?, 'Kim', 1, ?, ?, 0, ?)`, drill, NOW_TEXT, NOW_TEXT, a);
    await s.refuses(() => s.writeOff(record), 'This cannot be written off without a serial number: more pieces would have one than are left. Say first which piece was lost.');
    assert.equal(await s.link(record, a), record);
    await s.writeOff(record);
    assert.deepEqual([s.records(drill)[0], s.unit(a)['LeftStock'], s.unit(old)['LeftStock'], s.counters(drill)], [[record, 1, a, 'gone'], 1, 0, { quantity: 0, checkedOut: 0, lost: 0 }]);
});

books('one of several lost pieces is named: only that one is written off or found', async (s) => {
    const drill = s.reusable('Drill', 4);
    const three = await s.out(drill, null, { quantity: 3 });
    await s.lose(three);
    const a = s.add(drill, 'A');
    const linked = await s.link(three, a);
    assert.deepEqual(s.records(drill), [[three, 2, null, 'lost'], [linked, 1, a, 'lost']]);
    await s.refuses(() => s.back(linked), 'This item was marked lost and cannot be checked in.');
    await s.writeOff(linked);
    assert.deepEqual([s.records(drill)[0], s.counters(drill)], [[three, 2, null, 'lost'], { quantity: 3, checkedOut: 0, lost: 2 }]);
});

books('setUnitPlace: a shelf for one piece, none where its item is; a check place is refused', async (s) => {
    const home = s.shelf('Shelf A'), shelf = s.shelf('Shelf B'), third = s.shelf('Shelf C');
    const drill = s.drill('Drill', 3), saw = s.reusable('Saw', 1);
    const a = s.add(drill, 'A'), removed = s.add(drill, 'R', { RetiredAt: AT }), other = s.add(saw, 'A');
    const where = (unit = a): unknown => s.unit(unit)['LocationId'];
    await s.place(drill, a, home);
    assert.deepEqual([where(), s.logs()], [null, []], 'it is there already');
    await s.place(drill, a, shelf);
    assert.equal(where(), shelf);
    await s.place(drill, a, shelf);
    // It keeps its shelf while it is out, and gets another one, as its item does
    const record = await s.out(drill, a);
    await s.place(drill, a, third);
    await s.back(record);
    assert.equal(where(), third);
    await s.place(drill, a, home);
    assert.equal(where(), null, 'back at the place of its item');
    await s.place(saw, other, shelf);
    assert.deepEqual([where(other), s.item(drill)['Location']], [shelf, 'Shelf A']);
    assert.deepEqual(s.logs().filter((l) => l['Action'] === 'UnitMoved').map((l) => [l['EntityId'], l['Details']]), [
        [drill, "'Drill (S/N A)' moved from 'Shelf A' to 'Shelf B'"], [drill, "'Drill (S/N A)' moved from 'Shelf B' to 'Shelf C'"],
        [drill, "'Drill (S/N A)' moved from 'Shelf C' to 'Shelf A'"], [saw, "'Saw (S/N A)' moved from 'none' to 'Shelf B'"]]);
    await s.refuses(() => s.place(drill, a, s.returns), "'Returns' is a check place. It cannot be the usual place of an item.");
    await s.refuses(() => s.place(drill, a, 999), 'This location no longer exists.');
    await s.refuses(() => s.place(drill, removed, shelf), 'S/N R was removed from this item.');
    for (const unit of [other, 999]) await s.refuses(() => s.place(drill, unit, shelf), 'This serial number no longer exists.');
    await s.refuses(() => s.place(999, a, shelf), 'Item 999 not found.');
});

books('several want the same piece: one gets it, the others read who has it', async (s) => {
    const drill = s.reusable('Drill', 5);
    const a = s.add(drill, 'A');
    const answers = await Promise.allSettled(Array.from({ length: 10 }, () => s.out(drill, a)));
    assert.equal(answers.filter((r) => r.status === 'fulfilled').length, 1);
    assert.deepEqual([...new Set(answers.flatMap((r) => (r.status === 'rejected' ? [(r.reason as Error).message] : [])))], ['S/N A is already checked out to Sam.']);
    assert.deepEqual(s.counters(drill), { quantity: 5, checkedOut: 1, lost: 0 });
});
