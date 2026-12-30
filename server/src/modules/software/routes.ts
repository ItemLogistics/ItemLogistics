// The software and the licences that can be on devices (#459): their page and what its windows read and book. The rules are in stock/software.ts.
//   GET /Software (alias /Software/Index)   every signed-in visitor   the page; ?q= searches the name and the version, ?kind=licence or software only
//        those, ?show=due, free, noend, unused, expired or all instead of those that have not expired or are on a device (view.ts), ?open= opens the window of one,
//        ?add=licence or software the form for a new one
//   GET /api/software/{id:int}              every signed-in visitor   {id, kind, name, version, seats, used, endsOn, state, isQuiet, remindDays, checkEvery, checkUnit,
//        nextCheckOn, checkedOn, checkedBy, updatedAt, title, devices}, for Admin and Manager also notes and hasKey. title is its text where several stand side
//        by side; devices are those it is on: {unitId, itemId, item, serialNumber, place, holder}, place and holder in the language of the visitor
// for Admin, Manager and Staff, what is on which device (stock/device-software.ts):
//   GET /api/software/choices   {software: [{name, version}], licences: [{id, label, free, seats}]}: what can be put on one, of the licences those with a free
//        seat that have not expired
//   POST /api/software/find     {softwareId, text, isTyped}   {devices, more, isSimilar, isExact, why}: the devices a text stands for (stock/software-devices.ts).
//        It changes nothing, and is a POST as what somebody scans goes into no address; no answer repeats it
//   POST /api/software/put      {requestId, unitId} and softwareId, or name and version of a software, which is made when there is none   {id}
//   POST /api/software/take     {unitId, softwareId}    200 without a body
//   POST /api/software/version  {requestId, softwareId, from, version, units: [{unitId}]}   {id, tookCheck}: the devices get another version, all or none
//   POST /api/software/checked  {id, dueOn}             200 without a body: the check of the day dueOn was done today (stock/software-due.ts)
// and for Admin and Manager, a booking each (stock/booking.ts):
//   POST /api/software/add      {requestId, kind, name, version, seats, key, endsOn, remindDays, checkEvery, checkUnit, nextCheckOn, notes}   the entry, but for title
//   POST /api/software/change   {requestId, id, updatedAt, removeKey, and those of add but kind}   the same. updatedAt is that of the entry as it was read;
//        without a key it keeps the one it has
//   POST /api/software/renew    {requestId, id, endsOnBefore, endsOn, key, seats}   the same: a later end, and of a licence a new key and other seats if given
//   POST /api/software/quiet    {id, endsOn}            200 without a body: no reminder for this end any more; null: remind of it again
//   POST /api/software/delete   {id}                    200 without a body
// add, change, renew, put and version need a requestId; the same one again books nothing and is a success. And for them too, written by itself:
//   POST /api/software/{id:int}/key                     {key}, recorded in the audit history; 404 without a body when there is none, and 400 with a text when it
//        cannot be decrypted, which is not recorded (stock/licence-key.ts)
// Days are yyyy-MM-dd, kind is software or licence, state is current, soon or expired on the day it is in the time zone of the site. isQuiet: no reminder for this end. checkUnit is 0 for
// days, 1 for months and 2 for years. All of it is 404 while the module is off.
import type { Hono } from 'hono';
import { whoOf } from '../../audit/who.ts';
import type { Db } from '../../db/db.ts';
import { apiDate, empty, ok, routeInt } from '../../lib/answers.ts';
import { queryValues } from '../../lib/aspnet-query.ts';
import { isBlank } from '../../lib/dotnet-case.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { bindBody } from '../../lib/json-body.ts';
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
import { changeVersion, putSoftware, takeSoftware } from '../../stock/device-software.ts';
import { byCulture } from '../../stock/item-row.ts';
import { checkedSoftware, quietSoftware, softwareDue } from '../../stock/software-due.ts';
import { devicesWith, findDevices } from '../../stock/software-devices.ts';
import { anyWithSoftware, isLicence, listSoftware, namesOf, softwareById, softwareState, type SoftwareEntry } from '../../stock/software-read.ts';
import { licenceKeys } from '../../stock/licence-key.ts';
import { addSoftware, changeSoftware, deleteSoftware, renewSoftware, shownKey } from '../../stock/software.ts';
import { language, roles, user } from '../../visitor.ts';
import { bookingRoutes, MAX_BYTES, refusal, STAFF, WRITERS } from '../stock/booking.ts';
import type { Texts } from '../texts/catalog.ts';
import { chosen, SHOWN, type Kinds, type Shown } from './filter.ts';
import { rowsOfSoftware, softwarePage } from './view.ts';

const FIELDS = {
    name: 'string?', version: 'string?', seats: 'int?', key: 'string?', endsOn: 'string?', remindDays: 'int?', checkEvery: 'int?', checkUnit: 'int?', nextCheckOn: 'string?', notes: 'string?',
} as const;

export function registerSoftwareRoutes(app: Hono, deps: PageDeps, texts: Texts, now: () => number, log: Log): void {
    const { db } = deps, keys = licenceKeys(() => db!.dataDir, log);

    /** canManage: the notes and whether there is a key are for Admin and Manager alone */
    const entryJson = (d: Db, entry: SoftwareEntry, canManage: boolean): { readonly [name: string]: Json } => {
        const { id, name, version, seats, used, endsOn, remindDays, checkEvery, checkUnit, nextCheckOn, checkedOn, checkedBy } = entry;
        return {
            id, kind: isLicence(entry) ? 'licence' : 'software', name, version, seats, used, endsOn,
            state: softwareState(entry, today(zoneOfDb(d), now())), isQuiet: entry.isQuiet, remindDays, checkEvery, checkUnit, nextCheckOn, checkedOn, checkedBy, updatedAt: apiDate(entry.updatedAt),
            ...(canManage ? { notes: entry.notes, hasKey: entry.hasKey } : {}),
        };
    };

    app.get('/Software', async (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        markPage(c, (failed) => pageContext(failed, deps));
        const ctx = pageContext(c, deps), first = (name: string): string => queryValues(c.req.url, name)[0] ?? '';
        const [kindAsked, showAsked, adds] = ['kind', 'show', 'add'].map((name) => first(name).toLowerCase());
        const kind: Kinds = kindAsked === 'licence' || kindAsked === 'software' ? kindAsked : 'all', show: Shown = SHOWN.find((one) => one === showAsked) ?? 'current';
        const query = isBlank(first('q')) ? null : first('q'), canManage = (roles(c) ?? []).some((role) => WRITERS.includes(role));
        const day = today(zoneOfPage(ctx.shell), now()), [all, isAnywhere, due] = db!.read((d) => [listSoftware(d), anyWithSoftware(d), show === 'due' ? softwareDue(d, day, true) : []] as const);
        const entries = chosen(all, day, { query, kind, show }, new Set(due.map(({ id }) => id)));
        const view = { query, kind, show, count: entries.length, isEmpty: all.length === 0, isAnywhere, canManage, canPut: (roles(c) ?? []).some((role) => STAFF.includes(role)), open: routeInt(first('open')), add: canManage && (adds === 'software' || adds === 'licence') ? adds : null } as const;
        const parts = await renderParts((rows) => softwarePage(ctx, view, rows), rowsOfSoftware(ctx, day, entries), c.req.raw.signal);
        tokenHeaders(c);
        return partsResponse(c, parts);
    });

    // Before the route with an Id, which would take the word for one
    app.get('/api/software/choices', (c) => {
        const stop = refused(c, db, STAFF);
        if (stop !== null) return stop;
        const answer = db!.read((d) => {
            const all = listSoftware(d), day = today(zoneOfDb(d), now()), free = all.filter((entry) => isLicence(entry) && entry.used < entry.seats! && softwareState(entry, day) !== 'expired');
            const names = namesOf(pageTexts(texts, language(c)), free);
            return {
                software: all.filter((entry) => !isLicence(entry)).map(({ name, version }) => ({ name, version })).sort((a, b) => byCulture(a.name, b.name) || byCulture(a.version ?? '', b.version ?? '')),
                licences: free.map(({ id, seats, used }) => ({ id, label: names.get(id)!, free: seats! - used, seats })).sort((a, b) => byCulture(a.label, b.label) || a.id - b.id),
            };
        });
        for (const [name, value] of Object.entries(NO_STORE)) c.header(name, value);
        return ok(c, answer);
    });

    app.post('/api/software/find', async (c) => {
        const stop = refused(c, db, STAFF);
        if (stop !== null) return stop;
        for (const [name, value] of Object.entries(NO_STORE)) c.header(name, value);
        const t = texts.translator(language(c)), input = await bindBody(c, { fields: { softwareId: 'int', text: 'string?', isTyped: 'bool' }, onError: 'json', maxBytes: MAX_BYTES }, t);
        if (input instanceof Response) return input;
        const found = db!.read((d) => { const entry = softwareById(d, input.softwareId); return entry === null ? null : findDevices(d, t, entry, input.text, input.isTyped); });
        return found === null ? refusal(c, t('This entry no longer exists.')) : ok(c, { ...found, devices: found.devices.map((device) => ({ ...device })) });
    });

    app.get('/api/software/:id', (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id')), canManage = (roles(c) ?? []).some((role) => WRITERS.includes(role));
        const answer = id === null ? null : db!.read((d) => {
            const entry = softwareById(d, id);
            return entry === null ? null : { ...entryJson(d, entry, canManage), title: namesOf(pageTexts(texts, language(c)), [entry]).get(id)!, devices: devicesWith(d, texts.translator(language(c)), id).map((device) => ({ ...device })) };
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
    route('/api/software/add', WRITERS, { requestId: 'string?', kind: 'string?', ...FIELDS }, (change, { requestId, kind, ...input }) => booked(change, addSoftware(change, requestId, kind, input, keys)));
    route('/api/software/change', WRITERS, { requestId: 'string?', id: 'int', updatedAt: 'string?', removeKey: 'bool', ...FIELDS },
        (change, { requestId, ...input }) => booked(change, changeSoftware(change, requestId, input, keys)));
    route('/api/software/put', STAFF, { requestId: 'string?', unitId: 'int', softwareId: 'int?', name: 'string?', version: 'string?' },
        (change, { requestId, unitId, ...put }) => ({ id: putSoftware(change, requestId, unitId, put) }));
    route('/api/software/take', STAFF, { unitId: 'int', softwareId: 'int' }, (change, { unitId, softwareId }) => takeSoftware(change, unitId, softwareId));
    route('/api/software/version', STAFF, { requestId: 'string?', softwareId: 'int', from: 'string?', version: 'string?', units: { type: 'list', of: { unitId: 'int' } } },
        (change, { requestId, ...asked }) => changeVersion(change, requestId, asked));
    route('/api/software/checked', STAFF, { id: 'int', dueOn: 'string?' }, (change, { id, dueOn }) => checkedSoftware(change, id, dueOn));
    route('/api/software/renew', WRITERS, { requestId: 'string?', id: 'int', endsOnBefore: 'string?', endsOn: 'string?', key: 'string?', seats: 'int?' },
        (change, { requestId, ...input }, _, lang) => booked(change, renewSoftware(change, requestId, input, lang, keys)));
    route('/api/software/quiet', WRITERS, { id: 'int', endsOn: 'string?' }, (change, { id, endsOn }) => quietSoftware(change, id, endsOn));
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
            const shown = await db!.write(whoOf(c), (d) => shownKey(d, id, keys), bookingTime(c));
            for (const [name, value] of Object.entries(NO_STORE)) c.header(name, value);
            if (shown === null) return empty(c, 404);
            if ('key' in shown) return ok(c, { key: shown.key });
            log('warn', 'a licence key was not shown, as it cannot be read', { path: c.req.path, reason: shown.why });
            const t = texts.translator(language(c));
            return refusal(c, t('This licence key cannot be read. The file licence.key in the data folder of the server is missing or is another one. Put the right file back, or enter the key again.'));
        } catch (error) {
            log('warn', 'a licence key was not shown, as that could not be recorded', { path: c.req.path, error: errorText(error) });
            return empty(c, 503, NO_STORE);
        }
    });
}
