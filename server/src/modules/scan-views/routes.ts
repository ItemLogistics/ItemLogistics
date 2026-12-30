// What the scan views (#462) can offer:
//   GET /api/scan/views   {places: [{id, name, inCheck}], inCheck, installed, returns}: the check places by name, each with the number of pieces in check
//                         there, whether anything is in check or in a machine now, and the setting what happens to returned items (ask, stock or check)
//   GET /api/scan/waiting?item=   {total, pieces, entries, places, conditions}: what is in check, for the view Review (stock/waiting.ts); item: only of this one
//   POST /api/scan/review   {requestId, recordId, quantity, result, removeCondition, conditionId, locationId, notes, seenConditionId, seenPlaceId, seenNotes}:
//                         one decision about it (stock/review.ts), once for each requestId. result ok: back in stock, answered as by /api/inventory/checkin;
//                         bad: it stays in check, {recordId, place, condition, notes}. seen...: what the page showed; refused when that is not so any more
// For Admin, Manager and Staff, who may book. 404 without a body while the module is off. What is scanned in a view is booked by
// POST /api/scan/move (modules/stock/scan-routes.ts), which does not ask whether the module is on.
import type { Hono } from 'hono';
import { readTogether, run, type Db } from '../../db/db.ts';
import { empty, ok } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { refused } from '../../lib/guard.ts';
import { bindQuery } from '../../lib/query.ts';
import { BOOK_LIST_ROLES } from '../../pages/layout/flags.ts';
import type { Log } from '../../signin/store.ts';
import { isAnyInCheck, placesInCheck } from '../../stock/check-places.ts';
import { isAnyInstalled } from '../../stock/machines.ts';
import { review } from '../../stock/review.ts';
import { waiting } from '../../stock/waiting.ts';
import { read } from '../manifest.ts';
import { bookingRoutes, STAFF } from '../stock/booking.ts';
import { returnOf } from '../stock/book-routes.ts';
import type { Texts } from '../texts/catalog.ts';
import { scanViews } from './module.ts';

/** Read together, so that its parts fit. */
function together(read: (d: Db) => Json): (d: Db) => Json {
    return (d) => {
        readTogether(d);
        try {
            return read(d);
        } finally {
            if (d.isTransaction) run(d, 'COMMIT');
        }
    };
}
const offered = together((d) => ({ places: placesInCheck(d), inCheck: isAnyInCheck(d), installed: isAnyInstalled(d), returns: read(d, scanViews.form.returns) }));

const REVIEW = {
    requestId: 'string?', recordId: 'int', quantity: 'int', result: 'string?', removeCondition: 'bool', conditionId: 'int?', locationId: 'int?', notes: 'string?',
    seenConditionId: 'int?', seenPlaceId: 'int?', seenNotes: 'string?',
} as const;

export function registerScanViewRoutes(app: Hono, db: DbAccess | null, texts: Texts, now: () => number, log: Log): void {
    app.get('/api/scan/views', (c) => refused(c, db, BOOK_LIST_ROLES) ?? ok(c, db!.read(offered)));
    app.get('/api/scan/waiting', (c) => {
        const stop = refused(c, db, BOOK_LIST_ROLES);
        if (stop !== null) return stop;
        const query = bindQuery(c.req.url, { item: 'int?' });
        return query === null ? empty(c, 400) : ok(c, db!.read(together((d) => waiting(d, query.item, now()))));
    });
    const route = bookingRoutes(app, db, texts, now, log);
    route('/api/scan/review', STAFF, REVIEW, (change, input) => review(change, input, (booked) => returnOf(change, booked)));
}
