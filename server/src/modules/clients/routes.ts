// The clients (#65 step 10f), answered as the .NET app's handlers and its Clients page answered them (Program.cs,
// Clients/Index.cshtml.cs; recorded in tests/contract/expected). The reads for the search fields are in read.ts.
//   POST /api/clients                 Admin, Manager          {firstName, lastName, phone, email, dateOfBirth, address, notes,
//                                                              number, numberTemplateId}: the new client
//   PUT /api/clients/{id:int}         Admin, Manager          the same without numberTemplateId: 200 or 404 without a body
//   DELETE /api/clients/{id:int}      Admin, Manager          200 without a body, also when there is no such client
//   POST /api/clients/quick-create    Admin, Manager, Staff   {name}: the client of that name, or a new one
//   GET /Clients (alias /Clients/Index)   every signed-in visitor   the page; ?q= searches, ?open= opens a client's window
//   POST /Clients?handler=ImportCsv   Admin, Manager          the CSV import, answered with a redirect to the page;
//                                                              another role gets 403 {"error": ...} (#83)
// The front checks the sign-in, the role and the token first. A body that cannot be read, or has a field of the
// wrong type, answers 400 {"error": ...} (#80, was a 500), and so does a rule that says no. A database busy or held back to
// the end answers 503, nothing saved; so does a request sent on too long ago (guard.ts bookingTime), as a repeated one
// could make a client twice.
//
// The import answers with its two messages in the address, imported and problem, finished texts in the visitor's language;
// clients.js takes them out of the address once they are shown. A name or number in them can be as long as the file
// allows, so a message is cut before the address gets too long for a header.
import type { Context, Hono } from 'hono';
import { importedFile, recordEvent } from '../../audit/events.ts';
import { whoOf } from '../../audit/who.ts';
import { empty, jsonError, ok, routeInt } from '../../lib/answers.ts';
import { queryValues } from '../../lib/aspnet-query.ts';
import { notUsed } from '../../lib/csv-columns.ts';
import { fileText } from '../../lib/csv-read.ts';
import { isDay } from '../../lib/date-input.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { isBlank, trimNet } from '../../lib/dotnet-case.ts';
import { bookingTime, refused, SIGNED_IN } from '../../lib/guard.ts';
import { bindBody, isJsonNull, type Fields } from '../../lib/json-body.ts';
import { switchOn } from '../../lib/settings.ts';
import { readUpload } from '../../lib/upload.ts';
import { urlEncode } from '../../lib/url-encode.ts';
import { errorText } from '../../log.ts';
import { pageContext, type PageDeps } from '../../pages/context.ts';
import { markPage } from '../../pages/error-page.ts';
import { pageHandler } from '../../pages/handlers.ts';
import { tokenHeaders } from '../../pages/headers.ts';
import { partsResponse, renderParts } from '../../pages/html.ts';
import { isBusy, type Log } from '../../signin/store.ts';
import { bookStock, Refused, type StockChange } from '../../stock/change.ts';
import { deleteClient } from '../../stock/clients.ts';
import { CLIENT_NUMBER, freeNumbers, isOn, numberTemplates } from '../../stock/numbers.ts';
import { anyService, hasServices } from '../../stock/service-read.ts';
import { language, roles, user } from '../../visitor.ts';
import type { Texts } from '../texts/catalog.ts';
import { clientRecords, importClients } from './import.ts';
import { clientJson, searchClients } from './read.ts';
import { createClient, listClients, quickCreate, updateClient } from './store.ts';
import { clientRows, clientsPage } from './view.ts';

const WRITERS = ['Admin', 'Manager'];
const PAGE = '/Clients';

const CLIENT = {
    firstName: 'string?', lastName: 'string?', phone: 'string?', email: 'string?', dateOfBirth: 'string?', address: 'string?', notes: 'string?', number: 'string?',
} as const;
const NEW_CLIENT = { ...CLIENT, numberTemplateId: 'int?' } as const;
const QUICK = { name: 'string?' } as const;

const FILE_LIMIT = 2 * 1024 * 1024;
/** The most characters a message takes in the address, written as %XX */
const MESSAGE_LIMIT = 4000;

export function registerClientRoutes(app: Hono, deps: PageDeps, texts: Texts, now: () => number, log: Log): void {
    const { db } = deps;
    /** Saves in one stock change: its result, or the answer when nothing was saved. */
    const save = async <T>(c: Context, body: (change: StockChange) => T, no: (status: 400 | 503, message: string) => Response): Promise<T | Response> => {
        const t = texts.translator(language(c));
        const visitor = user(c);
        if (visitor === null) {
            log('error', 'a change of the clients without a readable user was not made', { path: c.req.path });
            return empty(c, 503);
        }
        try {
            return await bookStock(db!, whoOf(c), t, now, body, { request: bookingTime(c) });
        } catch (error) {
            if (error instanceof Refused) return no(400, error.message);
            if (!isBusy(error)) throw error;
            log('warn', 'a change of the clients was not made in time', { path: c.req.path, error: errorText(error) });
            return no(503, t('The data is in use right now. Try again.'));
        }
    };
    const json = (c: Context) => (status: 400 | 503, message: string): Response => jsonError(c, status, message);
    /** The body; null for the JSON null. */
    const read = async <F extends Fields>(c: Context, fields: F) =>
        (await isJsonNull(c) ? null : bindBody(c, { fields, onError: 'json' }, texts.translator(language(c))));
    /** The body of a new or changed client: a day that is none cannot be read, and a first name is needed. */
    const readClient = async <F extends typeof CLIENT>(c: Context, fields: F) => {
        const t = texts.translator(language(c));
        const input = await read(c, fields);
        if (input instanceof Response) return input;
        if (input !== null && input.dateOfBirth !== null && !isDay(input.dateOfBirth)) return jsonError(c, 400, t('The request is not valid.'));
        if (input === null || isBlank(input.firstName)) return jsonError(c, 400, t('FirstName is required.'));
        return { ...input, firstName: input.firstName! };
    };

    app.post('/api/clients', async (c) => {
        const stop = refused(c, db, WRITERS);
        if (stop !== null) return stop;
        const input = await readClient(c, NEW_CLIENT);
        if (input instanceof Response) return input;
        const made = await save(c, (change) => createClient(change, input), json(c));
        return made instanceof Response ? made : ok(c, clientJson(made));
    });

    app.post('/api/clients/quick-create', async (c) => {
        const stop = refused(c, db, [...WRITERS, 'Staff']);
        if (stop !== null) return stop;
        const input = await read(c, QUICK);
        if (input instanceof Response) return input;
        if (input === null || isBlank(input.name)) {
            const t = texts.translator(language(c));
            return jsonError(c, 400, t('Name is required.'));
        }
        const made = await save(c, (change) => quickCreate(change, input.name!), json(c));
        return made instanceof Response ? made : ok(c, clientJson(made));
    });

    app.put('/api/clients/:id', async (c) => {
        const stop = refused(c, db, WRITERS);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id'));
        if (id === null) return empty(c, 404);
        const input = await readClient(c, CLIENT);
        if (input instanceof Response) return input;
        const found = await save(c, (change) => updateClient(change, id, input), json(c));
        return found instanceof Response ? found : empty(c, found ? 200 : 404);
    });

    app.delete('/api/clients/:id', async (c) => {
        const stop = refused(c, db, WRITERS);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id'));
        if (id === null) return empty(c, 404);
        const failed = await save(c, (change) => deleteClient(change, id), json(c));
        return failed instanceof Response ? failed : empty(c, 200);
    });

    app.get(PAGE, async (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        markPage(c, (failed) => pageContext(failed, deps));
        const ctx = pageContext(c, deps);
        const first = (name: string): string | null => queryValues(c.req.url, name)[0] ?? null;
        const text = (name: string): string | null => (isBlank(first(name)) ? null : first(name));
        const query = text('q');
        const canManage = (roles(c) ?? []).some((role) => WRITERS.includes(role));
        const { clients, ...shown } = db!.read((d) => ({
            clients: query === null ? listClients(d) : searchClients(d, query),
            mapLinks: switchOn(d, 'privacy.maps'), services: hasServices(d) && anyService(d),
            templates: canManage && isOn(d)
                ? numberTemplates(d).filter((n) => n.kind === CLIENT_NUMBER).map((n) => ({ id: n.id, next: freeNumbers(d, n, 1)[0]!.number })) : [],
        }));
        const view = { ...shown, canManage, query, count: clients.length, open: routeInt(first('open') ?? ''), imported: text('imported'), problem: text('problem') };
        const parts = await renderParts((rows) => clientsPage(ctx, view, rows), clientRows(ctx, clients), c.req.raw.signal);
        tokenHeaders(c);
        return partsResponse(c, parts);
    });

    app.post(PAGE, async (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        if (pageHandler(c, ['ImportCsv']) === null) return empty(c, 404);
        const { t, tn } = { t: texts.translator(language(c)), tn: texts.plural(language(c)) };
        if (refused(c, db, WRITERS) !== null) return jsonError(c, 403, t('You do not have permission to do that.'));
        const back = (messages: { imported?: string; problem?: string }): Response => {
            const query = Object.entries(messages).map(([name, message]) => `${name}=${urlEncode(shortened(message))}`).join('&');
            return empty(c, 302, { Location: `${PAGE}?${query}` });
        };
        const form = await uploaded(c), text = form === null ? '' : fileText(form.file);
        // A NUL is in no text: the file is a workbook, say, or UTF-16 without its mark. Its names would be saved with NULs in them
        if (form === null || text.includes('\0')) return back({ problem: t('Choose a CSV file no larger than 2 MB.') });
        const records = clientRecords(text, t);
        if (typeof records === 'string') return back({ problem: records });
        const result = await save(c, (change) => {
            const read = importClients(change, records, form.templateId);
            if (read.imported > 0) recordEvent(change.db, importedFile('ClientsImported', form.name, read.imported, read.skipped + read.errors.length));
            return read;
        }, (_, problem) => back({ problem }));
        if (result instanceof Response) return result;
        const { imported, skipped, errors, unused } = result;
        // What is no success stays on the page until it is left; the columns first, as a long message is cut at its end
        const problems = [notUsed(unused, t, tn), errors.length === 0 ? null : `${tn(errors.length, '{0} problem.', '{0} problems.')} ${errors.slice(0, 5).join(' ')}`]
            .filter((text) => text !== null);
        return back({
            imported: tn(imported, '{0} client imported, {1} skipped because the name is already on file.',
                '{0} clients imported, {1} skipped because the name is already on file.', skipped),
            ...(problems.length === 0 ? {} : { problem: problems.join(' ') }),
        });
    });
}

/** The start of a message whose address form has at most MESSAGE_LIMIT characters, with "…" where it was cut. */
function shortened(message: string): string {
    let length = 0, kept = '';
    for (const ch of message) {
        length += urlEncode(ch).length;
        if (length > MESSAGE_LIMIT) return `${kept}…`;
        kept += ch;
    }
    return kept;
}

/** The file of the import's form, and the template to give numbers from; null without a file, for an empty one, and for one over 2 MB. */
async function uploaded(c: Context): Promise<{ file: Uint8Array; name: string | null; templateId: number | null } | null> {
    const upload = await readUpload(c, 'csvFile', FILE_LIMIT);
    if (typeof upload === 'number' || upload.file === null) return null;
    const text = (name: string): string => trimNet(upload.form(name)[0] ?? '');
    return { file: upload.file, name: upload.name, templateId: text('giveNumbers').toLowerCase() === 'true' ? routeInt(text('numberTemplateId')) : null };
}
