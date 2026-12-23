// The maintenance of an item (#65 step 10e), answered as the .NET handlers answered them (Program.cs before 10e; recorded in
// tests/contract/expected):
//   GET  /api/inventory/maintenance/status/{id:int}   any signed-in visitor: the schedule and the open visit
//   POST /api/inventory/maintenance/schedule          Admin, Manager   {itemId, lastMaintainedDate, intervalValue, intervalUnit,
//                                                     notes}: {success: true}; a date nobody can read is none
//   POST /api/inventory/maintenance/out               Admin, Manager, Staff   {itemId, quantity, vendorId, notes}
//   POST /api/inventory/maintenance/return            Admin, Manager, Staff   {itemId, notes}
// While the module maintenance is off they answer 404 without a body, before the body is read (lib/module-guard.ts).
// modules/stock/booking.ts has the rest.
import type { Hono } from 'hono';
import { run } from '../../db/sqlite.ts';
import { empty, ok, routeInt } from '../../lib/answers.ts';
import { parseDateInput } from '../../lib/date-input.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { refused, SIGNED_IN } from '../../lib/guard.ts';
import type { Log } from '../../signin/store.ts';
import { maintenanceStatus, saveSchedule, sendOut, takeBack } from './maintenance.ts';
import type { Texts } from '../texts/catalog.ts';
import { bookingRoutes, STAFF, WRITERS } from '../stock/booking.ts';

const SCHEDULE = { itemId: 'int', lastMaintainedDate: 'string?', intervalValue: 'int', intervalUnit: 'int', notes: 'string?' } as const;
const OUT = { itemId: 'int', quantity: { type: 'int', default: 1 }, vendorId: 'int?', notes: 'string?' } as const;
const RETURN = { itemId: 'int', notes: 'string?' } as const;

export function registerMaintenanceRoutes(app: Hono, db: DbAccess | null, texts: Texts, now: () => number, log: Log): void {
    const route = bookingRoutes(app, db, texts, now, log);
    route('/api/inventory/maintenance/schedule', WRITERS, SCHEDULE, (change, input) => {
        saveSchedule(change, { ...input, last: parseDateInput(input.lastMaintainedDate) });
        return { success: true };
    });
    route('/api/inventory/maintenance/out', STAFF, OUT, sendOut);
    route('/api/inventory/maintenance/return', STAFF, RETURN, (change, input) => takeBack(change, input.itemId, input.notes));

    app.get('/api/inventory/maintenance/status/:id', (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id'));
        if (id === null) return empty(c, 404);
        return ok(c, db!.read((d) => {
            run(d, 'BEGIN');
            try {
                return maintenanceStatus(d, id, now());
            } finally {
                if (d.isTransaction) run(d, 'COMMIT');
            }
        }));
    });
}
