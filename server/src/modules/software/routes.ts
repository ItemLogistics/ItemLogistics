// The software and the licences that can be on devices (#459): their page and what its windows read and book. The rules are in stock/software.ts.
//   GET /Software (alias /Software/Index)   every signed-in visitor   the page; ?q= searches the name and the version, ?kind=licence or software only
//        those, ?show=expired or all instead of those that have not expired or are on a device, ?open= opens the window of one, ?add=licence or software
//        the form for a new one
//   GET /api/software/{id:int}              every signed-in visitor   {id, kind, name, version, seats, used, endsOn, state, remindDays, checkEvery, checkUnit,
//        nextCheckOn, checkedOn, checkedBy, updatedAt, title}, for Admin and Manager also notes and hasKey. title is its text where several stand side by side
// and for Admin and Manager, a booking each (stock/booking.ts):
//   POST /api/software/add      {requestId, kind, name, version, seats, key, endsOn, remindDays, checkEvery, checkUnit, nextCheckOn, notes}   the entry, but for title
//   POST /api/software/change   {requestId, id, updatedAt, removeKey, and those of add but kind}   the same. updatedAt is that of the entry as it was read;
//        without a key it keeps the one it has
//   POST /api/software/delete   {id}                    200 without a body
// add and change need a requestId; the same one again books nothing and is a success. And for them too, written by itself:
//   POST /api/software/{id:int}/key                     {key}, recorded in the audit history; 404 without a body when there is none
// Days are yyyy-MM-dd, kind is software or licence, state is current, soon or expired on the day it is in the time zone of the site. checkUnit is 0 for
// days, 1 for months and 2 for years. All of it is 404 while the module is off.
import type { Hono } from 'hono';
import { whoOf } from '../../audit/who.ts';
import type { Db } from '../../db/db.ts';
import { apiDate, empty, ok, routeInt } from '../../lib/answers.ts';
import { queryValues } from '../../lib/aspnet-query.ts';
import { isBlank } from '../../lib/dotnet-case.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { bookingTime, refused, SIGNED_IN } from '../../lib/guard.ts';
import { today, zoneOfDb, zoneOfPage } from '../../lib/zone.ts';
import { errorText } from '../../log.ts';
import { pageContext, type PageDeps } from '../../pages/context.ts';
import { markPage } from '../../pages/error-page.ts';
import { NO_STORE, tokenHeaders } from '../../pages/headers.ts';
import { partsResponse, renderParts } from '../../pages/html.ts';
import { pageTexts } from '../../pages/texts.ts';
import type { Log } from '../../signin/store.ts';
import { Refused, type StockChange } from '../../stock/change.ts';
import { isLicence, listSoftware, namesOf, softwareById, softwareState, type SoftwareEntry } from '../../stock/software-read.ts';
import { addSoftware, changeSoftware, deleteSoftware, shownKey } from '../../stock/software.ts';
import { language, roles, user } from '../../visitor.ts';
import { bookingRoutes, WRITERS } from '../stock/booking.ts';
import type { Texts } from '../texts/catalog.ts';
import { chosen, rowsOfSoftware, softwarePage, type Kinds, type Shown } from './view.ts';

const FIELDS = {
    name: 'string?', version: 'string?', seats: 'int?', key: 'string?', endsOn: 'string?', remindDays: 'int?', checkEvery: 'int?', checkUnit: 'int?', nextCheckOn: 'string?', notes: 'string?',
} as const;

export function registerSoftwareRoutes(app: Hono, deps: PageDeps, texts: Texts, now: () => number, log: Log): void {
    const { db } = deps;

    /** canManage: the notes and whether there is a key are for Admin and Manager alone */
    const entryJson = (d: Db, entry: SoftwareEntry, canManage: boolean): { readonly [name: string]: Json } => {
        const { id, name, version, seats, used, endsOn, remindDays, checkEvery, checkUnit, nextCheckOn, checkedOn, checkedBy } = entry;
        return {
            id, kind: isLicence(entry) ? 'licence' : 'software', name, version, seats, used, endsOn,
            state: softwareState(entry, today(zoneOfDb(d), now())), remindDays, checkEvery, checkUnit, nextCheckOn, checkedOn, checkedBy, updatedAt: apiDate(entry.updatedAt),
            ...(canManage ? { notes: entry.notes, hasKey: entry.hasKey } : {}),
        };
    };

    app.get('/Software', async (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        markPage(c, (failed) => pageContext(failed, deps));
        const ctx = pageContext(c, deps), first = (name: string): string => queryValues(c.req.url, name)[0] ?? '';
        const [kindAsked, showAsked, adds] = ['kind', 'show', 'add'].map((name) => first(name).toLowerCase());
        const kind: Kinds = kindAsked === 'licence' || kindAsked === 'software' ? kindAsked : 'all', show: Shown = showAsked === 'expired' || showAsked === 'all' ? showAsked : 'current';
        const query = isBlank(first('q')) ? null : first('q'), canManage = (roles(c) ?? []).some((role) => WRITERS.includes(role));
        const all = db!.read(listSoftware), day = today(zoneOfPage(ctx.shell), now()), entries = chosen(all, day, { query, kind, show });
        const view = { query, kind, show, count: entries.length, isEmpty: all.length === 0, canManage, open: routeInt(first('open')), add: canManage && (adds === 'software' || adds === 'licence') ? adds : null } as const;
        const parts = await renderParts((rows) => softwarePage(ctx, view, rows), rowsOfSoftware(ctx, day, entries), c.req.raw.signal);
        tokenHeaders(c);
        return partsResponse(c, parts);
    });

    app.get('/api/software/:id', (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id')), canManage = (roles(c) ?? []).some((role) => WRITERS.includes(role));
        const answer = id === null ? null : db!.read((d) => {
            const entry = softwareById(d, id);
            return entry === null ? null : { ...entryJson(d, entry, canManage), title: namesOf(pageTexts(texts, language(c)), [entry]).get(id)! };
        });
        for (const [name, value] of Object.entries(NO_STORE)) c.header(name, value);
        return answer === null ? empty(c, 404) : ok(c, answer);
    });

    const route = bookingRoutes(app, db, texts, now, log), booked = ({ db: d, t }: StockChange, id: number) => {
        const entry = softwareById(d, id);
        // Sent again after somebody deleted it
        if (entry === null) throw new Refused(t('This entry no longer exists.'));
        return entryJson(d, entry, true);
    };
    route('/api/software/add', WRITERS, { requestId: 'string?', kind: 'string?', ...FIELDS }, (change, { requestId, kind, ...input }) => booked(change, addSoftware(change, requestId, kind, input)));
    route('/api/software/change', WRITERS, { requestId: 'string?', id: 'int', updatedAt: 'string?', removeKey: 'bool', ...FIELDS },
        (change, { requestId, ...input }) => booked(change, changeSoftware(change, requestId, input)));
    route('/api/software/delete', WRITERS, { id: 'int' }, (change, { id }) => deleteSoftware(change, id));

    app.post('/api/software/:id/key', async (c) => {
        const stop = refused(c, db, WRITERS);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id'));
        if (id === null) return empty(c, 404, NO_STORE);
        if (user(c) === null) {
            log('error', 'a licence key was not shown without a readable user', { path: c.req.path });
            return empty(c, 503, NO_STORE);
        }
        try {
            const key = await db!.write(whoOf(c), (d) => shownKey(d, id), bookingTime(c));
            for (const [name, value] of Object.entries(NO_STORE)) c.header(name, value);
            return key === null ? empty(c, 404) : ok(c, { key });
        } catch (error) {
            log('warn', 'a licence key was not shown, as that could not be recorded', { path: c.req.path, error: errorText(error) });
            return empty(c, 503, NO_STORE);
        }
    });
}
