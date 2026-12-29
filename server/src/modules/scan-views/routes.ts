// What the scan views (#462) can offer:
//   GET /api/scan/views   {places: [{id, name, inCheck}], inCheck, installed}: the check places by name, each with the number of pieces in check
//                         there, and whether anything is in check or in a machine now
// For Admin, Manager and Staff, who may book. 404 without a body while the module is off. What is scanned in a view is booked by
// POST /api/scan/move (modules/stock/scan-routes.ts), which does not ask whether the module is on.
import type { Hono } from 'hono';
import { readTogether, run, type Db } from '../../db/db.ts';
import { ok } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { refused } from '../../lib/guard.ts';
import { BOOK_LIST_ROLES } from '../../pages/layout/flags.ts';
import { isAnyInCheck, placesInCheck } from '../../stock/check-places.ts';
import { isAnyInstalled } from '../../stock/machines.ts';

/** Read together, so that its parts fit. */
function offered(d: Db): Json {
    readTogether(d);
    try {
        return { places: placesInCheck(d), inCheck: isAnyInCheck(d), installed: isAnyInstalled(d) };
    } finally {
        if (d.isTransaction) run(d, 'COMMIT');
    }
}

export function registerScanViewRoutes(app: Hono, db: DbAccess | null): void {
    app.get('/api/scan/views', (c) => refused(c, db, BOOK_LIST_ROLES) ?? ok(c, db!.read(offered)));
}
