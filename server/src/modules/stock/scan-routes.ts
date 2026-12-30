// "Scan several" (#65 step 10c), answered as the .NET app's ScanEndpoints did (recorded in tests/contract/expected):
//   POST /api/scan/move              {requestId, rows: [{itemId, quantity, recordId, moveAll, unitId, toStock, sealId, sealIntact}], locationId, check, to,
//                                    clientId, jobNumber, intoUnitId, intoClientMachineId, comesBack, serviceId, view, sealPlaceId}
//                                   view and toStock (#462): what the list is for, and which rows need no check (src/stock/scan-view.ts)
//                                   sealId, sealIntact and sealPlaceId (#460): as for the return of one item (book-routes.ts, src/stock/seal-return.ts);
//                                   the answer has inCheck: [{item, place}] for pieces that went to a check place and not where the list went
//   GET  /api/scan/move/{requestId}  whether that list was booked; if not, it is discarded and its id books nothing any more
// The front checks the sign-in and the token (front/token.ts), but lets every role through, because the order here is:
//   1. the database, who books (visitor.ts): without a readable user 503, nothing is booked
//   2. 409 when the page is of another account than the one signed in now (another tab): nothing is booked or marked. This
//      comes before the role, so that the page names its owner also when a Viewer is signed in now. A caller that names no
//      account (a script) books for the account signed in. It tells nothing of a list.
//   3. 403 for a role that may not check out, return, use and move one item
//   4. the body: one that cannot be read answers 400 {"error": ...} (#80), one over MAX_BYTES 413 without being parsed
//   5. the booking (src/stock/move.ts) in one transaction. Refused, nothing is saved: 400 {row, error}, with the number of the
//      row or null for the whole list, discarded: true for a list discarded before, and asks: true when only comesBack is
//      missing: the machine is with a client (move-install.ts); seal when the piece of the row comes back sealed and nobody said whether its seal is
//      intact, and opens when a seal has to be opened first. A database busy or held back to
//      the end, or a request sent on more than 12 s ago or without that time (guard.ts bookingTime): 503. This request
//      booked and discarded nothing, but the list may be booked since an earlier one, and that
//      cannot be read now, so the text says nothing about it.
import type { Context, Hono } from 'hono';
import { whoOf } from '../../audit/who.ts';
import { empty, jsonError, ok } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { bookingTime, refused, SIGNED_IN } from '../../lib/guard.ts';
import { bindBody } from '../../lib/json-body.ts';
import { BOOK_LIST_ROLES } from '../../pages/layout/flags.ts';
import { isBusy, type Log } from '../../signin/store.ts';
import { bookStock, Refused, type StockChange } from '../../stock/change.ts';
import { bookList, checkList, discardUnlessBooked, ListDiscarded, RowRefused } from '../../stock/move.ts';
import { AnswerMissing } from '../../stock/move-install.ts';
import { language, user, type Visitor } from '../../visitor.ts';
import type { Texts, Translate } from '../texts/catalog.ts';
import { sealJson } from './booking.ts';

/** The account the page was opened for (X-Internal-User's account), sent with every request about a list. */
export const ACCOUNT_HEADER = 'X-Scan-Account';
/** A list of the page has at most 200 rows (move.ts) of less than 180 bytes each: about 40 of them are the answer to the question about a seal. */
export const MAX_BYTES = 64 * 1024;

const ROW = { itemId: 'int', quantity: { type: 'long', default: 1 }, recordId: 'int?', moveAll: 'bool', unitId: 'int?', toStock: 'bool', sealId: 'int?', sealIntact: 'bool?' } as const;
const LIST = {
    requestId: 'string?', rows: { type: 'list', of: ROW }, locationId: 'int?', check: 'bool?', to: 'string?', clientId: 'int?', jobNumber: 'string?',
    intoUnitId: 'int?', intoClientMachineId: 'int?', comesBack: 'bool?', serviceId: 'int?', view: 'string?', sealPlaceId: 'int?',
} as const;

export function registerScanRoutes(app: Hono, db: DbAccess | null, texts: Texts, now: () => number, log: Log): void {
    /** Who asks, or the answer that stops the request (1 to 3 above). */
    const visitorOr = (c: Context, t: Translate): Visitor | Response => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        const visitor = user(c);
        if (visitor === null) {
            log('error', 'a request about a list of scanned items without a readable user was not answered', { path: c.req.path });
            return empty(c, 503);
        }
        const account = c.req.header(ACCOUNT_HEADER) ?? '';
        if (account !== '' && account !== visitor.account) return ok(c, { row: null, error: t('This list belongs to another sign-in.') }, 409);
        return refused(c, db, BOOK_LIST_ROLES) ?? visitor;
    };

    const answer = async (c: Context, t: Translate, body: (change: StockChange) => Json): Promise<Response> => {
        try {
            return ok(c, await bookStock(db!, whoOf(c), t, now, body, { request: bookingTime(c), batch: true }));
        } catch (error) {
            if (error instanceof Refused) return refusal(c, error);
            if (!isBusy(error)) throw error;
            log('warn', 'a request about a list of scanned items was not answered: the database stayed busy', { path: c.req.path });
            return jsonError(c, 503, t('The data is in use right now. Try again.'));
        }
    };

    app.post('/api/scan/move', async (c) => {
        const t = texts.translator(language(c));
        const visitor = visitorOr(c, t);
        if (visitor instanceof Response) return visitor;
        const list = await bindBody(c, { fields: LIST, onError: 'json', maxBytes: MAX_BYTES }, t);
        if (list instanceof Response) return list;
        try {
            checkList(t, list); // before the write lock is asked for
        } catch (error) {
            if (error instanceof Refused) return refusal(c, error);
            throw error;
        }
        return answer(c, t, (change) => bookList(change, list));
    });

    app.get('/api/scan/move/:requestId', async (c) => {
        const t = texts.translator(language(c));
        const visitor = visitorOr(c, t);
        if (visitor instanceof Response) return visitor;
        return answer(c, t, (change) => {
            const result = discardUnlessBooked(change, c.req.param('requestId'));
            return { booked: result !== null, result };
        });
    });
}

const refusal = (c: Context, error: Refused): Response => ok(c, {
    row: error instanceof RowRefused ? error.row : null, error: error.message, ...(error instanceof ListDiscarded ? { discarded: true } : {}), ...(error instanceof AnswerMissing ? { asks: true } : {}),
    ...(error instanceof RowRefused && error.seal !== undefined ? { seal: sealJson(error.seal) } : {}), ...(error instanceof RowRefused && error.opens !== undefined ? { opens: sealJson(error.opens) } : {}),
}, 400);
