// The lists of scanned items that were booked or discarded (ScanRequests, #65 step 10c), by the user and the id the page
// gave the list. A row is written in the change of its bookings, so the same list sent again gets its answer and
// books nothing; a discarded list has a row without bookings, so that one arriving late books nothing. A question about
// a list takes the same write lock as its booking, so it comes either after the booking or before it, never between.
import { efDate, get, int, run } from '../db/sqlite.ts';
import { toJson } from '../lib/dotnet-json.ts';
import type { StockChange } from './change.ts';

/** How long a list is known by its id; the page sends it again for as long (DAYS in wwwroot/js/scan-list-core.js). */
export const KEEP_MS = 30 * 86_400_000;

/** A kit whose parts all came back through the list. Only its own check-in counts the unused consumables. */
export type KitBack = { readonly kitId: number; readonly name: string };
/** The answer of a booked list. */
export type ScanResult = { readonly rows: number; readonly kitsBack: readonly KitBack[] };

const userOf = (change: StockChange): bigint => {
    if (change.actor.id === null) throw new Error('a list of scanned items needs an account');
    return int(change.actor.id);
};

/** The list with this id of the user who asks: its answer, 'discarded', or null when there is none. */
export function savedList(change: StockChange, requestId: string): ScanResult | 'discarded' | null {
    const row = get(change.db, 'SELECT "Result", "Discarded" FROM "ScanRequests" WHERE "UserId" = ? AND "RequestId" = ?', userOf(change), requestId);
    if (row === undefined) return null;
    return Number(row['Discarded']) !== 0 ? 'discarded' : JSON.parse(String(row['Result'])) as ScanResult;
}

/** Saves the list as booked with its answer, or as discarded (null), and forgets the lists older than KEEP_MS. */
export function saveList(change: StockChange, requestId: string, result: ScanResult | null): void {
    run(change.db, 'DELETE FROM "ScanRequests" WHERE "CreatedAt" < ?', efDate(new Date(change.now.getTime() - KEEP_MS)));
    run(change.db, 'INSERT INTO "ScanRequests" ("UserId", "RequestId", "CreatedAt", "Result", "Discarded") VALUES (?, ?, ?, ?, ?)',
        userOf(change), requestId, change.at, result === null ? '' : toJson(result, 'default'), int(result === null ? 1 : 0));
}
