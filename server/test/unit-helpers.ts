// Pieces with a serial number (#10) on a database file of this release, for stock-unit-book, -move and -write: bookings of one
// piece, lists that name one, and what the rows say then. books is a test that ends with sound data.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { Db } from '../src/db/db.ts';
import { counterDifferences } from '../src/stock/counter-check.ts';
import { setUnitPlace } from '../src/stock/item-location.ts';
import { itemById } from '../src/stock/item-row.ts';
import { checkIn, checkOut, linkRecord, markFound, markLost } from '../src/stock/records.ts';
import { FreePlaces, type Possible } from '../src/stock/unit-places.ts';
import { pieceCounts, unitById } from '../src/stock/units.ts';
import { writeOff } from '../src/stock/write-off.ts';
import { brokenLinks, openDb } from './any-db.ts';
import { list, row, scans } from './scan-helpers.ts';
import { refusal, rows, sql } from './stock-helpers.ts';
import { addUnit, type Cells } from './stock-read-helpers.ts';

export function pieces(t: TestContext) {
    const s = scans(t);
    const read = <T>(body: (db: Db) => T): T => {
        const db = openDb(s.file, { readOnly: true });
        try {
            return body(db);
        } finally {
            db.close();
        }
    };
    const out = async (itemId: number, unitId: number | null = null, more: { quantity?: number; by?: string; recordId?: number } = {}): Promise<number> =>
        (await s.book((c) => checkOut(c, { itemId, checkedOutBy: more.by ?? 'Sam', quantity: more.quantity ?? 1, notes: null, unitId, recordId: more.recordId ?? null }))).record.id;
    const canBe = (unit: number): Possible => read((db) => new FreePlaces(db, itemById(db, unitById(db, unit)!.itemId)!).of(unit));
    const returns = s.shelf('Returns');
    sql(s.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (?)', returns);
    return {
        ...s, out, returns, read, canBe,
        /** Whether a free piece may be somewhere else than on the shelf. */
        maybeOut: (unit: number): boolean => canBe(unit).records.length + canBe(unit).lost.length > 0,
        add: (item: number, serial: string, more: Cells = {}): number => addUnit(s.file, item, serial, more),
        back: (record: number, unitId: number | null = null) => s.book((c) => checkIn(c, record, null, { unitId })),
        lose: (record: number) => s.book((c) => markLost(c, record, null)),
        found: (record: number) => s.book((c) => markFound(c, record, null)),
        writeOff: (record: number, unitId: number | null = null) => s.book((c) => writeOff(c, record, null, unitId)),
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
        sound: (): void => assert.deepEqual([brokenLinks(s.file), read(counterDifferences)], [[], []]),
        details: (): unknown[] => s.logs().map((l) => l['Details']),
        fresh: (): void => ['Notifications', 'ActivityLogs'].forEach((table) => sql(s.file, `DELETE FROM ${table}`)),
        /** Refused with this text, and nothing is written. */
        refuses: async (booking: () => Promise<unknown>, text: string): Promise<void> => {
            const all = (): string => s.everything() + JSON.stringify(['ItemUnits', 'CheckRecords', 'Clients', 'ClientMachines'].map((table) => rows(s.file, `SELECT * FROM ${table}`)));
            const before = all();
            assert.equal(await refusal(booking()), text);
            assert.equal(all(), before);
        },
    };
}

export type Pieces = ReturnType<typeof pieces>;

export const cameBack = (serial: string): string => `S/N ${serial} has come back since this checkout began, so it is not one of the pieces still out.`;

/** A test at whose end the counters are those of the records and no row points at one that is gone. */
export const books = (name: string, body: (s: Pieces) => Promise<void>): Promise<void> => test(name, async (t) => {
    const s = pieces(t);
    await body(s);
    s.sound();
});
