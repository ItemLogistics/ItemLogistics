// What one client had (#65 step 9), for any signed-in visitor:
//   GET /api/clients/{id:int}/history             every checkout and used consumable of the client, what is still out first,
//                                                 then from the last that ended to the first; an unknown client has none
//   GET /api/clients/{id:int}/history.csv?show=   the same as a file, or only the rows of one state: Out, Returned, Lost,
//                                                 WrittenOff, Used or All, written exactly so, or its number from 0. Without
//                                                 show it is All; anything else, a list too, is a 400 without a body
// It is what the client borrowed: a part in a machine that is with the client (#11) is not in it.
// The list and the file are those of Reports > Checked Out, but they belong to the Clients page and stay when the Reports
// module is off.
import type { Context, Hono } from 'hono';
import { exported } from '../../audit/events.ts';
import { get, int } from '../../db/db.ts';
import { apiDate, empty, ok, routeInt } from '../../lib/answers.ts';
import { queryValue } from '../../lib/aspnet-query.ts';
import { csvDownload } from '../../lib/csv.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { tryParseEnum } from '../../lib/dotnet-enum.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { refused, SIGNED_IN } from '../../lib/guard.ts';
import { today, zoneOfDb } from '../../lib/zone.ts';
import { endedAt } from '../../stock/checkouts.ts';
import { stopWith } from '../../stock/items.ts';
import { language } from '../../visitor.ts';
import { serviceColumn } from '../services/name.ts';
import { checkoutsCsv } from '../reports/csv.ts';
import { checkoutList, isOverdue, standingOf, type CheckoutRow } from '../reports/data/checkout-list.ts';
import { CHECKOUT_STATES, type CheckoutState } from '../reports/query.ts';
import type { Texts } from '../texts/catalog.ts';

const historyJson = (r: CheckoutRow): Json => ({
    id: r.id, inventoryItemId: r.itemId, itemName: r.itemName, itemLocation: r.itemLocation, sku: r.sku, kitName: r.kitName,
    checkedOutBy: r.checkedOutBy, clientId: r.clientId, clientName: r.clientName, quantity: r.quantity,
    checkedOutAt: apiDate(r.checkedOutAt), checkedInAt: apiDate(r.checkedInAt), writtenOffAt: apiDate(r.writtenOffAt),
    writtenOffBy: r.writtenOffBy, jobNumber: r.jobNumber, notes: r.notes, standing: r.standing, daysOut: r.daysOut,
    endedAt: apiDate(endedAt(r)), isOverdue: isOverdue(r),
    ...(r.serial === null ? {} : { serialNumber: r.serial }), ...(r.service === null ? {} : { service: { ...r.service } }),
});

/** The state show names; null for a text that names none. */
function showOf(url: string): CheckoutState | null {
    const show = queryValue(url, 'show');
    if (show === undefined) return 'All';
    return show.includes(',') ? null : tryParseEnum(show, CHECKOUT_STATES, { ignoreCase: false });
}

export function registerClientHistoryRoutes(app: Hono, db: DbAccess | null, texts: Texts, now: () => number): void {
    /** The client's rows, the day in the site's time zone and the heading of their last column in a file, read in one transaction; a request given up stops the read. */
    const read = (c: Context, clientId: number): Promise<{ rows: CheckoutRow[]; day: string; service: string | null }> => {
        const at = now(), unknown = texts.translator(language(c))('Unknown');
        return db!.readPaged(async (d) => {
            stopWith(d, c.req.raw.signal);
            const zone = zoneOfDb(d);
            const filter = { show: 'All', clientId, text: null, from: null, to: null, onlyOverdue: false, withUsed: true, withInstalled: false } as const;
            return { rows: await checkoutList(d, filter, { zone, now: at, unknown }), day: today(zone, at), service: serviceColumn(d) };
        });
    };

    app.get('/api/clients/:id/history', async (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id'));
        return id === null ? empty(c, 404) : ok(c, (await read(c, id)).rows.map(historyJson));
    });

    app.get('/api/clients/:id/history.csv', async (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id'));
        if (id === null) return empty(c, 404);
        const show = showOf(c.req.url);
        if (show === null) return empty(c, 400);
        const { rows, day, service } = await read(c, id);
        const number = db!.read((d) => get(d, 'SELECT Number FROM Clients WHERE Id = ?', int(id)))?.['Number'];
        // The window filters the whole list, so the file has the same order
        const shown = show === 'All' ? rows : rows.filter((r) => r.standing === standingOf(show));
        const parts = await checkoutsCsv(shown, language(c), c.req.raw.signal, { place: false, service });
        const about = { type: 'Client', id, name: typeof number === 'string' ? number : null };
        return await exported(c, db!, { about, values: { list: 'client', show, rows: shown.length } }) ?? csvDownload(c, `client-${id}-${day}.csv`, parts);
    });
}
