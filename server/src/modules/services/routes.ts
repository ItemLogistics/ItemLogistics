// What is agreed with the clients (#461): their page and what its window and that of a client read and book. The rules are in stock/services.ts.
//   GET /Services (alias /Services/Index)   every signed-in visitor   the page; ?q= searches the name, the number and the client, ?client= only those of
//        this one, ?show=ended or all instead of those that have not ended or have something out, ?open= opens the window of one, ?add=1 the form for a new one
//   GET /api/services/{id:int}              every signed-in visitor   {id, name, number, startsOn, endsOn, state, client: {id, name}, notes, out, lost, others}: what is out
//        under it, what was lost there, and what else is out with its client, each a list of {recordId, kitCheckoutId, itemId, name, serialNumber, quantity, checkedOutBy,
//        checkedOutAt, isOverdue, service}. One of the two Ids is null; serialNumber, isOverdue: true and service {id, name} only when there is something to say. And
//        inReport: true, only when the report Checked Out has a checkout of it, open or ended
//   GET /api/clients/{id:int}/services      every signed-in visitor   [{id, name, number, startsOn, endsOn, state}], what has ended last
// and for Admin and Manager, a booking each (stock/booking.ts), whose answer is the entry without the three lists:
//   POST /api/services/add      {requestId, clientId, name, number, startsOn, endsOn, notes}   requestId can be left out: the same one again adds nothing
//   POST /api/services/change   {id, name, number, startsOn, endsOn, notes}
//   POST /api/services/delete   {id}                                                           200 without a body
// and for Admin, Manager and Staff:
//   POST /api/services/assign  {serviceId, rows: [{recordId, kitCheckoutId}]}   200 without a body. Each row is an open checkout or a kit that is out; serviceId null takes theirs away
// Days are yyyy-MM-dd. state is planned, active, soon or ended, on the day it is in the time zone of the site. All of it is 404 while the module is off.
import type { Hono } from 'hono';
import { apiDate, empty, ok, routeInt } from '../../lib/answers.ts';
import { queryValues } from '../../lib/aspnet-query.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { isBlank } from '../../lib/dotnet-case.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { refused, SIGNED_IN } from '../../lib/guard.ts';
import { msToTicks, today, zoneOfDb, zoneOfPage } from '../../lib/zone.ts';
import type { Db } from '../../db/db.ts';
import { pageContext, type PageDeps } from '../../pages/context.ts';
import { markPage } from '../../pages/error-page.ts';
import { tokenHeaders } from '../../pages/headers.ts';
import { partsResponse, renderParts } from '../../pages/html.ts';
import type { Log } from '../../signin/store.ts';
import { clientById } from '../../stock/borrower.ts';
import { daysOut } from '../../stock/checkouts.ts';
import { Refused } from '../../stock/change.ts';
import { isOverdueAfter } from '../../stock/due.ts';
import { countsUnder, listServices, outBeside, outUnder, reportedServices, serviceById, serviceJson as serviceOf, serviceState, usedNames, type ClientService, type OutLine, type ServiceOf } from '../../stock/service-read.ts';
import { addService, changeService, deleteService, linkServices, type Linked } from '../../stock/services.ts';
import { roles } from '../../visitor.ts';
import { bookingRoutes, STAFF, WRITERS } from '../stock/booking.ts';
import type { Texts } from '../texts/catalog.ts';
import { chosen, rowsOfServices, servicesPage, type Shown } from './view.ts';

const FIELDS = { name: 'string?', number: 'string?', startsOn: 'string?', endsOn: 'string?', notes: 'string?' } as const;

const briefJson = (service: ClientService, day: string): { readonly [name: string]: Json } => {
    const { id, name, number, startsOn, endsOn } = service;
    return { id, name, number, startsOn, endsOn, state: serviceState(service, day) };
};
const serviceJson = (service: ClientService, day: string): { readonly [name: string]: Json } => ({ ...briefJson(service, day), client: { ...service.client }, notes: service.notes });

export function registerServiceRoutes(app: Hono, deps: PageDeps, texts: Texts, now: () => number, log: Log): void {
    const { db } = deps, todayOf = (d: Db): string => today(zoneOfDb(d), now());

    const linesJson = (lines: readonly OutLine[], of: ServiceOf, isOpen: boolean): Json[] => lines.map((line) => ({
        recordId: line.recordId, kitCheckoutId: line.kitCheckoutId, itemId: line.itemId, name: line.name, ...(line.serial === null ? {} : { serialNumber: line.serial }), quantity: line.quantity,
        checkedOutBy: line.checkedOutBy, checkedOutAt: apiDate(line.checkedOutAt),
        ...(isOpen && isOverdueAfter(daysOut({ checkedOutAt: line.checkedOutAt, checkedInAt: null }, msToTicks(now()))) ? { isOverdue: true } : {}), ...of(line),
    }));

    app.get('/Services', async (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        markPage(c, (failed) => pageContext(failed, deps));
        const ctx = pageContext(c, deps), first = (name: string): string => queryValues(c.req.url, name)[0] ?? '';
        const asked = first('show').toLowerCase(), show: Shown = asked === 'ended' || asked === 'all' ? asked : 'current';
        const query = isBlank(first('q')) ? null : first('q'), clientId = routeInt(first('client')), is = (allowed: readonly string[]): boolean => (roles(c) ?? []).some((role) => allowed.includes(role)), canManage = is(WRITERS);
        const { all, client, names, out } = db!.read((d) => ({
            all: listServices(d, clientId), client: clientId === null ? null : { id: clientId, name: clientById(d, clientId)?.displayName ?? null }, names: canManage ? usedNames(d) : [], out: countsUnder(d),
        }));
        const day = today(zoneOfPage(ctx.shell), now()), services = chosen(all, day, query, show, out);
        const view = { query, show, client, today: day, count: services.length, canManage, canAssign: is(STAFF), names, open: routeInt(first('open')), add: canManage && first('add') === '1' };
        const parts = await renderParts((rows) => servicesPage(ctx, view, rows), rowsOfServices(ctx, day, services, out), c.req.raw.signal);
        tokenHeaders(c);
        return partsResponse(c, parts);
    });

    app.get('/api/services/:id', (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id')), answer = id === null ? null : db!.read((d) => {
            const service = serviceById(d, id);
            if (service === null) return null;
            const { open, lost } = outUnder(d, service.id), none: ServiceOf = () => ({});
            return { ...serviceJson(service, todayOf(d)), out: linesJson(open, none, true), lost: linesJson(lost, none, false), others: linesJson(outBeside(d, service), serviceOf(d), true),
                ...(reportedServices(d, service.id).size === 0 ? {} : { inReport: true }) };
        });
        return answer === null ? empty(c, 404) : ok(c, answer);
    });

    app.get('/api/clients/:id/services', (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id')), answer = id === null ? null : db!.read((d) => {
            if (clientById(d, id) === null) return null;
            const day = todayOf(d), found = listServices(d, id), isOver = (service: ClientService): boolean => serviceState(service, day) === 'ended';
            return [...found.filter((service) => !isOver(service)), ...found.filter(isOver)].map((service) => briefJson(service, day));
        });
        return answer === null ? empty(c, 404) : ok(c, answer);
    });

    const route = bookingRoutes(app, db, texts, now, log);
    route('/api/services/add', WRITERS, { requestId: 'string?', clientId: 'int?', ...FIELDS }, (change, { requestId, ...input }) => serviceJson(addService(change, requestId, input), todayOf(change.db)));
    route('/api/services/change', WRITERS, { id: 'int', ...FIELDS }, (change, { id, ...input }) => serviceJson(changeService(change, id, input), todayOf(change.db)));
    route('/api/services/delete', WRITERS, { id: 'int' }, (change, { id }) => deleteService(change, id));
    route('/api/services/assign', STAFF, { serviceId: 'int?', rows: { type: 'list', of: { recordId: 'int?', kitCheckoutId: 'int?' } } }, (change, { serviceId, rows }) => {
        if (rows === null || rows.includes(null)) throw new Refused(change.t('The request is not valid.'));
        linkServices(change, serviceId, rows as Linked[]);
    });
}
