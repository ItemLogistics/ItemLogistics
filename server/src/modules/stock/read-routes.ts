// The reads of the stock (#65 step 10b), answered as the .NET handlers answered them (Program.cs, JobEndpoints.cs and
// NumberTemplateEndpoints.cs before 10b; the answers are recorded in tests/contract/expected):
//   GET /api/inventory/status/{id:int}, GET /api/inventory/status?sku=   the status of an item (stock/status.ts); no such
//                                    item: 200 without a body; no sku in the query: 400 without a body. By Id also with
//                                    ?unit=, one of its pieces with a serial number (#10): none with that Id is as no
//                                    such item, a value that is no number 400 without a body
//   GET /api/inventory/units/{id:int}   the pieces of an item with a serial number (stock/unit-status.ts), and what is there
//                                    without one; no such item: 200 without a body
//   GET /api/inventory/item/{id:int}   the same for the item window, itemType as its name; no such item: 404 with a text
//   GET /api/inventory/kit/status/{id:int}   the status, for the module kits
//   GET /api/inventory/search?q=, GET /api/inventory/available, GET /api/scan?code=   the lists of stock/list.ts; a blank
//                                    q finds nothing, a blank code is 400 without a body. The search with ?limit= (1 to 50)
//                                    gives the first hits, the best first, those of the full-text search while its module is
//                                    on, and with whole=true, for a scanned code, never those; any other limit is 400 without a body
//   GET /api/jobs/item/{id:int}   the jobs of an item, for the module jobs
//   GET /api/number-templates?kind=   Admin, Manager: the next free number of every template (stock/numbers.ts), for the
//                                    module numbers; a kind that is none: 400 without a body
// Those of a module are not there while it is off: 404 without a body, whatever was asked (lib/module-guard.ts). All but the
// last are for any signed-in visitor. Each answer is read in one transaction, so its parts fit together.
import type { Context, Hono } from 'hono';
import { readTogether, run, type Db } from '../../db/db.ts';
import { empty, jsonError, ok, routeInt } from '../../lib/answers.ts';
import { queryValue } from '../../lib/aspnet-query.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { isBlank, trimNet } from '../../lib/dotnet-case.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { tryParseInt } from '../../lib/dotnet-number.ts';
import { refused, SIGNED_IN } from '../../lib/guard.ts';
import { bindQuery } from '../../lib/query.ts';
import { pageTexts } from '../../pages/texts.ts';
import { jobHistory } from '../jobs/job-history.ts';
import { firstItems, idBySku, reusableItems, scanned, searchItems } from '../../stock/list.ts';
import { CLIENT_NUMBER, freeNumbers, ITEM_NUMBER, numberTemplates } from '../../stock/numbers.ts';
import type { Asking } from '../../stock/software-read.ts';
import { itemStatus } from '../../stock/status.ts';
import { itemUnits } from '../../stock/unit-status.ts';
import { language, roles } from '../../visitor.ts';
import type { Texts } from '../texts/catalog.ts';

const WRITERS = ['Admin', 'Manager'];
/** The most hits a search with a limit gives. */
const MOST_HITS = 50;
/** Who may move items (the "Move here" button of a scanned location). */
const MOVERS = [...WRITERS, 'Staff'];
const KINDS: ReadonlyMap<string, number> = new Map([['Client', CLIENT_NUMBER], ['Item', ITEM_NUMBER]]);

/**
 * A NumberKind as the .NET app bound it (Enum.TryParse): a number, or names in exactly this case, several joined by
 * commas (their bits together); null for anything else. A number that is no kind has no templates.
 */
export function numberKind(text: string): number | null {
    const number = tryParseInt(text);
    if (number !== null) return number;
    let kind = 0;
    for (const name of text.split(',')) {
        const value = KINDS.get(trimNet(name));
        if (value === undefined) return null;
        kind |= value;
    }
    return kind;
}

export function registerStockReadRoutes(app: Hono, db: DbAccess | null, texts: Texts, now: () => number): void {
    // One read transaction: a booking between two reads would give a status whose counts and records do not match
    const read = <T>(body: (d: Db) => T): T => db!.read((d) => {
        readTogether(d);
        try {
            return body(d);
        } finally {
            if (d.isTransaction) run(d, 'COMMIT');
        }
    });
    // Results.Ok(null) wrote no body
    const orNothing = (c: Context, status: Json): Response => (status === null ? empty(c, 200) : ok(c, status));
    // For whom the software on a piece is named (#459)
    const asking = (c: Context): Asking => ({ texts: pageTexts(texts, language(c)), now: now() });
    /** A route of one item: the role, the Id, then the answer. */
    const ofItem = (path: string, answer: (c: Context, id: number) => Response): void => void app.get(path, (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id') ?? '');
        return id === null ? empty(c, 404) : answer(c, id);
    });

    app.get('/api/inventory/status', (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        const sku = queryValue(c.req.url, 'sku');
        if (sku === undefined) return empty(c, 400);
        return orNothing(c, read((d) => {
            const id = idBySku(d, sku);
            return id === null ? null : itemStatus(d, id);
        }));
    });

    ofItem('/api/inventory/status/:id', (c, id) => {
        const query = bindQuery(c.req.url, { unit: 'int?' });
        return query === null ? empty(c, 400) : orNothing(c, read((d) => itemStatus(d, id, 'number', query.unit, asking(c))));
    });

    ofItem('/api/inventory/units/:id', (c, id) => orNothing(c, read((d) => itemUnits(d, id, asking(c)))));

    ofItem('/api/inventory/item/:id', (c, id) => {
        const status = read((d) => itemStatus(d, id, 'name'));
        return status === null ? jsonError(c, 404, texts.translator(language(c))('Item not found.')) : ok(c, status);
    });

    ofItem('/api/inventory/kit/status/:id', (c, id) => orNothing(c, read((d) => itemStatus(d, id))));

    ofItem('/api/jobs/item/:id', (c, id) => ok(c, read((d) => jobHistory(d, id))));

    app.get('/api/inventory/search', (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        const q = queryValue(c.req.url, 'q') ?? null;
        const query = bindQuery(c.req.url, { limit: 'int?', whole: 'bool?' }), limit = query?.limit ?? null;
        if (query === null || limit !== null && (limit < 1 || limit > MOST_HITS)) return empty(c, 400);
        return ok(c, isBlank(q) ? [] : read((d) => (limit === null ? searchItems(d, q!) : firstItems(d, q!, limit, query.whole === true))));
    });

    app.get('/api/inventory/available', (c) => refused(c, db, SIGNED_IN) ?? ok(c, read(reusableItems)));

    app.get('/api/scan', (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        const code = queryValue(c.req.url, 'code') ?? null;
        if (isBlank(code)) return empty(c, 400);
        const canMove = roles(c)!.some((r) => MOVERS.includes(r));
        return ok(c, read((d) => scanned(d, code!, canMove)));
    });

    app.get('/api/number-templates', (c) => {
        const stop = refused(c, db, WRITERS);
        if (stop !== null) return stop;
        const given = queryValue(c.req.url, 'kind');
        const kind = given === undefined ? undefined : numberKind(given);
        if (kind === null) return empty(c, 400);
        return ok(c, read((d) => numberTemplates(d).filter((t) => kind === undefined || t.kind === kind)
            .map((t) => ({ id: t.id, next: freeNumbers(d, t, 1)[0]!.number }))));
    });
}
