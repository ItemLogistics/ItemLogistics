// The lists of scanned items that were booked or discarded (ScanRequests, #65 step 10c), by the user and the id the page
// gave the list. A row is written in the change of its bookings, so the same list sent again gets its answer and
// books nothing; a discarded list has a row without bookings, so that one arriving late books nothing. A question about
// a list takes the same write lock as its booking, so it comes either after the booking or before it, never between.
//
// The bookings of a prepared order (#454, order-book.ts) are kept here in the same way (once). Their answers say what they are of, so that an id
// that was used for something else is refused and never gives the answer of that.
import { efDate, get, int, run } from '../db/db.ts';
import { isBlank } from '../lib/dotnet-case.ts';
import { toJson, type Json } from '../lib/dotnet-json.ts';
import type { Translate } from '../modules/texts/catalog.ts';
import { Question, Refused, type SealAsked, type StockChange } from './change.ts';

/** How long a list is known by its id; the page sends it again for as long (DAYS in browser/scan-list-core.ts). */
export const KEEP_MS = 30 * 86_400_000;

/** A kit whose parts all came back through the list. Only its own check-in counts the unused consumables. */
export type KitBack = { readonly kitId: number; readonly name: string };
/** A piece whose seal (#460) is not intact, and the check place it went to instead of where the list says. */
export type IntoCheck = { readonly item: string; readonly place: string };
/** The answer of a booked list. */
export type ScanResult = { readonly rows: number; readonly kitsBack: readonly KitBack[]; readonly inCheck?: readonly IntoCheck[] };

/** A row of a list that was refused. Nothing of the list was saved. */
export class RowRefused extends Refused {
    readonly row: number;
    /** The seal (#460) its piece comes back with, when nobody said whether it is intact, or where a broken one goes */
    readonly seal: SealAsked | undefined;
    /** The seal that has to be opened first */
    readonly opens: SealAsked | undefined;
    constructor(row: number, message: string, { seal, opens }: { readonly seal?: SealAsked | undefined; readonly opens?: SealAsked | undefined } = {}) {
        super(message);
        [this.row, this.seal, this.opens] = [row, seal, opens];
    }
}

/** Checks or books a row of a list: what it is refused for gets the number of the row, and keeps the seal it is about. */
export function inRow<T>(row: number, body: () => T): T {
    try {
        return body();
    } catch (error) {
        if (!(error instanceof Refused)) throw error;
        const { ask, seal } = error instanceof Question ? error : {};
        throw new RowRefused(row, error.message, ask === 'seal' ? { seal } : ask === 'openSeal' ? { opens: seal } : {});
    }
}

const MAX_ID = 100;
const noId = (t: Translate): Refused => new Refused(t('The request has no valid id.'));
/** The id of a request, refused when it is none. */
export function checkId(t: Translate, requestId: string | null): string {
    if (requestId === null || isBlank(requestId) || requestId.length > MAX_ID) throw noId(t);
    return requestId;
}

const userOf = (change: StockChange): bigint => {
    if (change.actor.id === null) throw new Error('a list of scanned items and a booking of a prepared order need an account');
    return int(change.actor.id);
};

/** The request with this id of the user who asks: its answer, 'discarded', or null when there is none. */
function saved(change: StockChange, requestId: string): Json | 'discarded' {
    const row = get(change.db, 'SELECT "Result", "Discarded" FROM "ScanRequests" WHERE "UserId" = ? AND "RequestId" = ?', userOf(change), requestId);
    if (row === undefined) return null;
    return Number(row['Discarded']) !== 0 ? 'discarded' : JSON.parse(String(row['Result'])) as Json;
}
/** The same for a list; refused when the id was used for a prepared order. */
export function savedList(change: StockChange, requestId: string): ScanResult | 'discarded' | null {
    const before = saved(change, requestId);
    if (before !== null && typeof before === 'object' && 'of' in before) throw noId(change.t);
    return before as ScanResult | 'discarded' | null;
}

/** Saves a request as booked with its answer, or a list as discarded (null), and forgets those older than KEEP_MS. */
export function saveList(change: StockChange, requestId: string, result: ScanResult | Json): void {
    run(change.db, 'DELETE FROM "ScanRequests" WHERE "CreatedAt" < ?', efDate(new Date(change.now.getTime() - KEEP_MS)));
    run(change.db, 'INSERT INTO "ScanRequests" ("UserId", "RequestId", "CreatedAt", "Result", "Discarded") VALUES (?, ?, ?, ?, ?)',
        userOf(change), requestId, change.at, result === null ? '' : toJson(result, 'default'), int(result === null ? 1 : 0));
}

/** Books what one request of a prepared order asks for, once: the same id again gets the same answer. what: which booking of which order it is. */
export function once<T extends object>(change: StockChange, requestId: string | null, what: string, book: () => T): T {
    const id = checkId(change.t, requestId), before = saved(change, id);
    if (before !== null) {
        const { of, answer } = (typeof before === 'object' ? before : {}) as { of?: Json; answer?: Json };
        if (of !== what) throw noId(change.t);
        return answer as T;
    }
    const answer = book();
    saveList(change, id, { of: what, answer: answer as Json });
    return answer;
}
