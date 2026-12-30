// What waits at the check places and one decision about it (#462, stock/waiting.ts and stock/review.ts), for scan-waiting.test.ts and scan-review.test.ts:
// an entry as the worklist gives it, and a decision that says what this entry showed.
import type { Json } from '../src/lib/dotnet-json.ts';
import { returnOf } from '../src/modules/stock/book-routes.ts';
import { addCondition } from '../src/stock/conditions.ts';
import { review, type Review } from '../src/stock/review.ts';
import { setCondition } from '../src/stock/unit-condition.ts';
import { waiting } from '../src/stock/waiting.ts';
import type { Fixture } from './machine-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { NOW } from './signin-helpers.ts';
import { rows, sql } from './stock-helpers.ts';

export interface Waiting {
    readonly recordId: number;
    readonly itemId: number;
    readonly name: string;
    readonly quantity: number;
    readonly place: { readonly id: number; readonly name: string } | null;
    readonly since: string;
    readonly settled: boolean;
    readonly location: string | null;
    readonly notes: string | null;
    readonly unit?: { readonly id: number; readonly serialNumber: string; readonly assetNumber?: string; readonly condition?: { readonly id: number; readonly name: string } };
    readonly parts?: number;
    readonly from?: string;
}
export interface Worklist {
    readonly total: number;
    readonly pieces: number;
    readonly entries: readonly Waiting[];
    readonly places: readonly { readonly id: number; readonly name: string; readonly inCheck: number }[];
    readonly conditions?: readonly { readonly id: number; readonly name: string }[];
}

let requests = 0;
export const requestId = (): string => `review-${++requests}`;
/** How many minutes after the others something is booked. */
export const later = (minutes: number): { now: number } => ({ now: NOW + minutes * 60_000 });

export function reviews(s: Fixture) {
    const all = (item: number | null = null): Worklist => s.read((db) => waiting(db, item)) as unknown as Worklist;
    const at = (name: string): number => {
        const id = s.shelf(name);
        sql(s.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (?)', id);
        return id;
    };
    /** Deletes a location with what is in check there, as a release before this one can, or a hand. */
    const drop = async (place: number): Promise<void> => {
        for (const text of ['DELETE FROM "CheckPlaces" WHERE "LocationId" = ?', 'UPDATE "CheckRecords" SET "LocationId" = NULL WHERE "LocationId" = ?',
            'UPDATE "Conditions" SET "LocationId" = NULL WHERE "LocationId" = ?', 'DELETE FROM "Locations" WHERE "Id" = ?']) await s.raw(text, place);
    };
    /** The body the page sends for this entry: all of it, with what it showed. */
    const body = (entry: Waiting, more: Partial<Review>): Review => ({
        requestId: requestId(), recordId: entry.recordId, quantity: entry.quantity, result: 'ok', removeCondition: false, conditionId: null, locationId: null, notes: null,
        seenConditionId: entry.unit?.condition?.id ?? null, seenPlaceId: entry.place?.id ?? null, seenNotes: entry.notes, ...more,
    });
    const send = (input: Review, options: { now?: number; actor?: { id: number; username: string; origin: 'page' } } = {}): Promise<Json> =>
        s.book((c) => review(c, input, (booked) => returnOf(c, booked)), options);
    return {
        ...s, all, at, drop, body, send,
        /** The only entry of an item */
        one: (item: number): Waiting => {
            const { entries } = all(item);
            if (entries.length !== 1) throw new Error(`${entries.length} entries`);
            return entries[0]!;
        },
        decide: (entry: Waiting, more: Partial<Review> = {}, options: { now?: number } = {}): Promise<Json> => send(body(entry, more), options),
        /** Puts pieces of an item, or one with a number, into check. */
        hold: (item: number, quantity = 1, more: { unit?: number; place?: number; record?: number; minutes?: number } = {}) =>
            s.move(list([row(item, quantity, { unitId: more.unit ?? null, recordId: more.record ?? null })], { locationId: more.place ?? s.returns, check: true }), later(more.minutes ?? 0)),
        condition: async (name: string, place: number | null = null): Promise<number> => {
            await s.book((c) => addCondition(c, name, place));
            return Number(rows(s.file, 'SELECT Id FROM Conditions WHERE Name = ?', name)[0]!['Id']);
        },
        give: (unit: number, conditionId: number | null) => s.book((c) => setCondition(c, { id: unit, conditionId })),
        note: (record: number, text: string): void => sql(s.file, 'UPDATE CheckoutRecords SET Notes = ? WHERE Id = ?', text, record),
        /** The records of an item in check: quantity, place and note. */
        inCheck: (item: number): unknown[] => rows(s.file, `SELECT r.Quantity, l.Name, r.Notes FROM CheckoutRecords r INNER JOIN CheckRecords k ON k.CheckoutRecordId = r.Id
            LEFT JOIN Locations l ON l.Id = k.LocationId WHERE r.InventoryItemId = ? AND r.CheckedInAt IS NULL ORDER BY r.CheckedOutAt, r.Id`, item).map((r) => [Number(r['Quantity']), r['Name'], r['Notes']]),
        available: (item: number): number => { const { quantity, checkedOut, lost } = s.counters(item); return quantity - checkedOut - lost; },
    };
}
export type Reviews = ReturnType<typeof reviews>;
