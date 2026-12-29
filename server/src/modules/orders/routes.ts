// The prepared orders (#454): their page and what its window reads and books. The rules are in stock/orders.ts, order-add.ts and order-book.ts.
//   GET /Orders (alias /Orders/Index)       every signed-in visitor   the page; ?show=ended: the last ones that ended, ?open= opens the window of one
//   GET /api/orders[?show=ended][&client=]  every signed-in visitor   [{id, forName, jobNumber, location, reviewOn, isOverdue, state, pieces, endedAt}]; client: only those of the client with this Id;
//        locationIn: the places its location is in, and isDueToday: true, each only when there is something to say, also for one order
//   GET /api/orders/{id:int}                every signed-in visitor   one with its lines (orderJson); there is none: 404 without a body
// and for Admin, Manager and Staff, a booking each (stock/booking.ts):
//   POST /api/orders                        {requestId, forName, clientId, wanted, jobNumber, locationId, reviewOn}   {id}
//   POST /api/orders/{id:int}               the same: what is entered about it changes                               {id}
//   POST /api/orders/{id:int}/ready         {ready}                                                                  {id}
//   POST /api/orders/{id:int}/add           {requestId, itemId, unitId, quantity, recordId}                          {id, line, wasInCheckAt}
//        409 {error, ask: "where", choices} when it is not certain where the piece was; recordId of the same request answers it, 0: on the shelf
//   POST /api/orders/{id:int}/putback       {requestId, lines}                                                       {id}
//   POST /api/orders/{id:int}/handover      {requestId, lines, clientId, forName, jobNumber, serviceId}              {id, ended}
//   POST /api/orders/{id:int}/cancel        {requestId, lines, locationId}, lines: all of it                         {id, outcome}
// A line is {itemId, unitId, quantity}. Only the two that begin something belong to the module: an open order must be finished, also while it is off.
import type { Hono } from 'hono';
import { apiDate, empty, ok, routeInt } from '../../lib/answers.ts';
import { queryValues } from '../../lib/aspnet-query.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { refused, SIGNED_IN } from '../../lib/guard.ts';
import { today, zoneOfDb, zoneOfPage } from '../../lib/zone.ts';
import { pageContext, type PageDeps } from '../../pages/context.ts';
import { markPage } from '../../pages/error-page.ts';
import { tokenHeaders } from '../../pages/headers.ts';
import { partsResponse, renderParts } from '../../pages/html.ts';
import type { Log } from '../../signin/store.ts';
import { Refused, type StockChange } from '../../stock/change.ts';
import { locationRows } from '../../stock/locations.ts';
import { cancelOrder, handOver, putBack, type Named } from '../../stock/order-book.ts';
import { setAside } from '../../stock/order-add.ts';
import type { HandedLine, OrderLine } from '../../stock/order-lines.ts';
import { orderContents, orderRows, outcomeState, type OrderContents, type OrderRow, type PreparedLine } from '../../stock/order-list.ts';
import { changeOrder, createOrder, setReady } from '../../stock/orders.ts';
import { locationIn, placesAbove, type Above } from '../../stock/place-tree.ts';
import { roles } from '../../visitor.ts';
import { bookingRoutes, STAFF } from '../stock/booking.ts';
import type { Texts } from '../texts/catalog.ts';
import { rowsOfOrders, ordersPage } from './view.ts';

const FIELDS = { requestId: 'string?', forName: 'string?', clientId: 'int?', wanted: 'string?', jobNumber: 'string?', locationId: 'int?', reviewOn: 'string?' } as const;
const READY = { ready: { type: 'bool', required: true } } as const;
// recordId null: where the piece was is not said
const ADD = { requestId: 'string?', itemId: 'int', unitId: 'int?', quantity: { type: 'int', default: 1 }, recordId: 'int?' } as const;
const LINES = { type: 'list', of: { itemId: 'int', unitId: 'int?', quantity: 'int' } } as const;
const PUT_BACK = { requestId: 'string?', lines: LINES } as const;
const HAND_OVER = { requestId: 'string?', lines: LINES, clientId: 'int?', forName: 'string?', jobNumber: 'string?', serviceId: 'int?' } as const;
const CANCEL = { requestId: 'string?', lines: LINES, locationId: 'int?' } as const;

/**
 * The most lines of one request. An order takes at most 500 (stock/order-add.ts), but its pieces can get serial numbers later and are a line each
 * then, and a cancellation names all of them. An order with even more is made smaller first, by putting some back or handing some over.
 */
export const MOST_LINES = 2_000;
/** A line takes less than 65 bytes. */
const MAX_BYTES = 192 * 1024;

/** The lines of a request, refused when there are too many. What each of them says is checked against the order (stock/order-book.ts). */
export function linesOf({ t }: Pick<StockChange, 't'>, lines: readonly (Named | null)[] | null): Named[] {
    if (lines !== null && lines.length > MOST_LINES) throw new Refused(t('At most {0} lines can be booked at once.', MOST_LINES));
    if (lines?.includes(null) === true) throw new Refused(t('The request is not valid.'));
    return (lines ?? []) as Named[];
}

/** The day is the one isOverdue was found with: a page that stays open over midnight does not know it. */
const rowJson = ({ id, forName, jobNumber, location, reviewOn, isOverdue, state, pieces, endedAt }: OrderRow, day: string, above: Above): Json => ({
    id, forName, jobNumber, location, ...locationIn(above, location), reviewOn, isOverdue, ...(isOverdue && reviewOn === day ? { isDueToday: true } : {}), state, pieces, endedAt: apiDate(endedAt),
});

const lineJson = ({ itemId, name, sku, consumable, unitId, serialNumber, quantity }: OrderLine): { readonly [name: string]: Json } =>
    ({ itemId, name, sku, consumable, unitId, serialNumber, quantity });
const preparedJson = ({ condition, installed, expiry, ...line }: PreparedLine): Json =>
    ({ ...lineJson(line), ...(condition === undefined ? {} : { condition: { ...condition } }), ...(installed === undefined ? {} : { installed }), ...(expiry === undefined ? {} : { expiry }) });
const handedJson = ({ at, ...line }: HandedLine): Json => ({ ...lineJson(line), ...(at === null ? {} : { at: apiDate(at) }) });

/** An order as the window reads it. A client who was deleted is only the name. day: as in rowJson */
export const orderJson = (o: OrderContents, day: string, above: Above): Json => ({
    id: o.id, forName: o.forName, client: o.client === null ? null : { ...o.client }, wanted: o.wanted, jobNumber: o.jobNumber, location: o.location === null ? null : { ...o.location },
    ...locationIn(above, o.location?.name ?? null), reviewOn: o.reviewOn, isOverdue: o.isOverdue, ...(o.isOverdue && o.reviewOn === day ? { isDueToday: true } : {}), state: o.state, readyAt: apiDate(o.readyAt), readyBy: o.readyBy, createdAt: apiDate(o.createdAt), createdBy: o.createdBy,
    handedOverAt: apiDate(o.handedOverAt), endedAt: apiDate(o.endedAt), endedBy: o.endedBy,
    lines: o.lines.map(preparedJson), handedOver: o.handedOver.map(handedJson), wentBack: o.wentBack.map(lineJson),
});

function registerBookings(app: Hono, db: DbAccess | null, texts: Texts, now: () => number, log: Log): void {
    const route = bookingRoutes(app, db, texts, now, log);
    route('/api/orders', STAFF, FIELDS, (change, { requestId, ...input }) => createOrder(change, requestId, input));
    route('/api/orders/:id', STAFF, FIELDS, (change, { requestId, ...input }, id) => changeOrder(change, id, requestId, input));
    route('/api/orders/:id/ready', STAFF, READY, (change, { ready }, id) => setReady(change, id, ready));
    route('/api/orders/:id/add', STAFF, ADD, (change, input, id) => {
        const { line, wasInCheckAt } = setAside(change, id, input);
        return { id, line: lineJson(line), wasInCheckAt };
    });
    route('/api/orders/:id/putback', STAFF, PUT_BACK, (change, { requestId, lines }, id) => ({ id: putBack(change, id, requestId, linesOf(change, lines)).id }), { maxBytes: MAX_BYTES });
    route('/api/orders/:id/handover', STAFF, HAND_OVER, (change, { lines, ...input }, id) =>
        ({ id, ended: handOver(change, id, { ...input, lines: linesOf(change, lines) }).outcome !== null }), { batch: true, maxBytes: MAX_BYTES });
    route('/api/orders/:id/cancel', STAFF, CANCEL, (change, { lines, ...input }, id) =>
        ({ id, outcome: outcomeState(cancelOrder(change, id, { ...input, lines: linesOf(change, lines) }).outcome!) }), { batch: true, maxBytes: MAX_BYTES });
}

export function registerOrderRoutes(app: Hono, deps: PageDeps, texts: Texts, now: () => number, log: Log): void {
    const { db } = deps, wantsEnded = (url: string): boolean => queryValues(url, 'show')[0]?.toLowerCase() === 'ended';

    app.get('/Orders', async (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        markPage(c, (failed) => pageContext(failed, deps));
        const ctx = pageContext(c, deps), ended = wantsEnded(c.req.url), day = today(zoneOfPage(ctx.shell), now());
        const { orders, locations } = db!.read((d) => ({ orders: orderRows(d, ended, day), locations: locationRows(d, ctx.lang).map(({ id, name, check }) => ({ id, name, check })) }));
        const view = { ended, today: day, count: orders.length, open: routeInt(queryValues(c.req.url, 'open')[0] ?? ''), canBook: (roles(c) ?? []).some((role) => STAFF.includes(role)), locations };
        const parts = await renderParts((rows) => ordersPage(ctx, view, rows), rowsOfOrders(ctx, view, orders), c.req.raw.signal);
        tokenHeaders(c);
        return partsResponse(c, parts);
    });

    app.get('/api/orders', (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        const [asked] = queryValues(c.req.url, 'client'), client = asked === undefined ? null : routeInt(asked);
        if (asked !== undefined && client === null) return ok(c, []);    // no client has it
        return ok(c, db!.read((d) => {
            const day = today(zoneOfDb(d), now()), rows = orderRows(d, wantsEnded(c.req.url), day, client), above = placesAbove(d);
            return rows.map((row) => rowJson(row, day, above));
        }));
    });
    app.get('/api/orders/:id', (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id')), answer = id === null ? null : db!.read((d) => {
            const day = today(zoneOfDb(d), now()), order = orderContents(d, id, day);
            return order === null ? null : orderJson(order, day, placesAbove(d));
        });
        return answer === null ? empty(c, 404) : ok(c, answer);
    });

    registerBookings(app, db, texts, now, log);
}
