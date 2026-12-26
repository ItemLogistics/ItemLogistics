// The Public API (#65 step 7h, 11.5; the stock changes step 10a), answered as the .NET handlers answered it (PublicApi.cs
// before 7h and 10a). The two stock changes are in v1-stock.ts:
//   GET /api/v1/consumables?q=&lowStock=        {count, items}: the consumables, q matched in name, SKU or location
//                                               ignoring case (OrdinalIgnoreCase), lowStock=true only those at or
//                                               below their minimum; ordered by name (below)
//   GET /api/v1/consumables/{id:int}            one consumable; 404 ITEM_NOT_FOUND; another type 409 NOT_CONSUMABLE
//   POST /api/v1/consumables/{id:int}/{consume,restock}   {"quantity", "notes"}: the quantity before and after
//   GET /api/v1/consumables/by-sku/{sku}        the first item of the app's search for the SKU (name order) whose SKU
//                                               equals it ignoring case; 404 when there is none or it is no consumable
// The front lets them through without a sign-in. The query is bound first, as the minimal API bound it before its filter
// (a lowStock that is no bool: 400 without a body), then the key check (check.ts), then the route. A route that fails
// answers 500 INTERNAL_ERROR in the envelope, as PublicApiFilter's catch did; while PostgreSQL cannot be reached 503 DATABASE_BUSY, and 503
// RESULT_UNKNOWN when the connection broke while saving and nobody knows whether the change is saved.
// The order by name: EF read them in SQLite's binary order by Name and Id, then .NET sorted them stably by its culture's
// comparison, which without a system locale (the unit sets none, and CI records that) is ICU's root collation. Here
// they are read by Id (the primary key; Name has no index) and sorted stably by the collation, then by the UTF-8 bytes
// of the name (SQLite's binary order), which gives the same order. The list is read in pages and filtered, built,
// sorted and written in slices, so 20,000 items keep the event loop free for the sign-in checks (18.5); at most LISTS
// lists run at once (each holds every consumable several times), the others wait their turn.
import type { Context, Hono } from 'hono';
import { all, get, int, type Db, type Row } from '../../db/db.ts';
import { NotKnown } from '../../db/postgres/errors.ts';
import { apiDate, empty, ok, routeInt } from '../../lib/answers.ts';
import { notNow, type DbAccess } from '../../lib/db-access.ts';
import { equalsIgnoreCase, isBlank, toLowerNet, trimNet, upperOrdinal } from '../../lib/dotnet-case.ts';
import { toJson } from '../../lib/dotnet-json.ts';
import { bindQuery } from '../../lib/query.ts';
import type { Log } from '../../signin/store.ts';
import { errorText } from '../../log.ts';
import { apiError, type Key, type KeyCheck } from './check.ts';
import { changeStock, itemNotFound, notConsumable } from './v1-stock.ts';

const PAGE = 1_000;
/** Comparisons, and items built or written, between two turns of the event loop (each slice about 2 ms). */
const SLICE = 16_000;
const ITEMS_SLICE = 250;
const ROWS_SLICE = 1_000;
const LISTS = 2;
const COLUMNS = `"i"."Id", "i"."Name", "i"."SKU", "i"."Quantity", "i"."MinimumQuantity", "i"."Location", "c"."Name" AS "Category",
    "i"."ExpiryDate", "i"."UpdatedAt", "i"."ItemType"`;
const FROM = '"InventoryItems" AS "i" LEFT JOIN "Categories" AS "c" ON "i"."CategoryId" = "c"."Id"';

const collator = new Intl.Collator('und');
const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
const text = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));

/** ConsumableDto: id, name, sku, quantity, minimumQuantity, isLowStock, location, category, expiryDate, updatedAt. */
function consumableJson(r: Row) {
    const quantity = Number(r['Quantity']), minimum = Number(r['MinimumQuantity']);
    const expiry = text(r['ExpiryDate']);
    return {
        id: Number(r['Id']), name: String(r['Name']), sku: text(r['SKU']), quantity, minimumQuantity: minimum,
        isLowStock: minimum > 0 && quantity <= minimum, location: text(r['Location']), category: text(r['Category']),
        expiryDate: expiry === null ? null : (expiry.match(/^\d{4}-\d\d-\d\d/)?.[0] ?? expiry), updatedAt: apiDate(r['UpdatedAt']),
    };
}

/** Maps in slices of ITEMS_SLICE items, with a turn of the event loop between them. */
async function mapInSlices<T, U>(items: readonly T[], map: (item: T) => U): Promise<U[]> {
    const out = new Array<U>(items.length);
    for (let i = 0; i < items.length; i++) {
        out[i] = map(items[i]!);
        if ((i + 1) % ITEMS_SLICE === 0) await turn();
    }
    return out;
}

/** The items that pass, in slices of ROWS_SLICE items with a turn of the event loop between them. */
async function filterInSlices<T>(items: readonly T[], pass: (item: T) => boolean): Promise<T[]> {
    const out: T[] = [];
    for (let i = 0; i < items.length; i++) {
        if (pass(items[i]!)) out.push(items[i]!);
        if ((i + 1) % ROWS_SLICE === 0) await turn();
    }
    return out;
}

/** text.Contains(term, OrdinalIgnoreCase) for one term against many texts: the term upper-cased once; the mapping keeps
 *  the length of every character, so a text shorter than the term never holds it. */
function containsTerm(term: string): (text: unknown) => boolean {
    const upper = upperOrdinal(term);
    return (text) => text !== null && text !== undefined && String(text).length >= upper.length && upperOrdinal(String(text)).includes(upper);
}

/** At most `count` holders at once; the others wait in order. */
export class Slots {
    private free: number;
    private readonly waiting: (() => void)[] = [];
    constructor(count: number) {
        this.free = count;
    }
    async take(): Promise<void> {
        if (this.free > 0) this.free -= 1;
        else await new Promise<void>((resolve) => this.waiting.push(resolve));
    }
    give(): void {
        const next = this.waiting.shift();
        if (next === undefined) this.free += 1;
        else next();
    }
}

/** A stable merge sort that yields to the event loop every SLICE comparisons. */
export async function sortInSlices<T>(items: readonly T[], compare: (a: T, b: T) => number): Promise<T[]> {
    let from = [...items], to = new Array<T>(items.length);
    let count = 0;
    for (let width = 1; width < from.length; width *= 2) {
        for (let lo = 0; lo < from.length; lo += 2 * width) {
            const mid = Math.min(lo + width, from.length), hi = Math.min(lo + 2 * width, from.length);
            let [i, j, k] = [lo, mid, lo];
            while (i < mid && j < hi) {
                to[k++] = compare(from[j]!, from[i]!) < 0 ? from[j++]! : from[i++]!;
                if (++count % SLICE === 0) await turn();
            }
            while (i < mid) to[k++] = from[i++]!;
            while (j < hi) to[k++] = from[j++]!;
        }
        [from, to] = [to, from];
    }
    return from;
}

/** The consumables in Id order, read in pages of one read transaction. */
function consumables(db: DbAccess): Promise<Row[]> {
    return db.readPaged(async (d) => {
        const found: Row[] = [];
        for (let last = 0; ; ) {
            const page = all(d, `SELECT ${COLUMNS} FROM ${FROM} WHERE "i"."ItemType" = 0 AND "i"."Id" > ? ORDER BY "i"."Id" LIMIT ${PAGE}`, int(last));
            found.push(...page);
            if (page.length < PAGE) return found;
            last = Number(page.at(-1)!['Id']);
            await turn();
        }
    });
}

/** The order of the list: the collation, then SQLite's binary order of the names (equal names keep their Id order). */
export const byName = (a: string, b: string): number => collator.compare(a, b) || Buffer.compare(Buffer.from(a), Buffer.from(b));

/**
 * The items the search finds (as searchItems in stock/list.ts: every item whose name, SKU, location, description,
 * category or a tag holds the lowered query; by name) that may have this SKU: only those whose SKU has as many characters as it, as SKUs
 * equal ignoring case do (SQLite's length() counts up to a NUL, as here), so a short SKU does not load every item.
 */
function searchSku(db: Db, sku: string): Row[] {
    const has = (column: string) => `instr(lower(${column}), ?1) > 0`;
    return all(db, `SELECT ${COLUMNS} FROM ${FROM}
        WHERE "i"."SKU" IS NOT NULL AND length("i"."SKU") = ?2 AND (${has('"i"."Name"')} OR ${has('"i"."SKU"')}
            OR ("i"."Location" IS NOT NULL AND ${has('"i"."Location"')}) OR ("i"."Description" IS NOT NULL AND ${has('"i"."Description"')})
            OR ("c"."Id" IS NOT NULL AND ${has('"c"."Name"')})
            OR EXISTS (SELECT 1 FROM "InventoryItemTags" AS "it" INNER JOIN "Tags" AS "t" ON "it"."TagId" = "t"."Id"
                WHERE "i"."Id" = "it"."InventoryItemId" AND ${has('"t"."Name"')}))
        ORDER BY "i"."Name", "i"."Id"`, toLowerNet(sku), int([...sku.split('\0')[0]!].length));
}

/** The list: read, filtered, built, sorted and written in slices. */
async function list(c: Context, db: DbAccess, q: string | null | undefined, lowStock: boolean | null | undefined): Promise<Response> {
    let rows = await consumables(db);
    if (!isBlank(q)) {
        const has = containsTerm(trimNet(q!));
        rows = await filterInSlices(rows, (r) => has(r['Name']) || has(r['SKU']) || has(r['Location']));
    }
    let items = await mapInSlices(rows, consumableJson);
    rows = [];
    if (lowStock === true) items = items.filter((i) => i.isLowStock);
    items = await sortInSlices(items, (a, b) => byName(a.name, b.name));
    // {count, items} as ok() writes it, item by item
    const parts = await mapInSlices(items, (i) => toJson(i, 'relaxed'));
    return c.body(`{"count":${items.length},"items":[${parts.join(',')}]}`, 200, { 'Content-Type': 'application/json; charset=utf-8' });
}

export function registerV1Routes(app: Hono, db: DbAccess | null, keys: KeyCheck | null, log: Log, now: () => number): void {
    const lists = new Slots(LISTS);
    // The key check, then the route; 503 without the database. A route that throws is 500 INTERNAL_ERROR,
    // or 503 while PostgreSQL cannot be reached, logged.
    const checked = async (c: Context, route: (db: DbAccess, key: Key) => Promise<Response> | Response): Promise<Response> => {
        if (db === null || keys === null) return empty(c, 503);
        let known = false;
        try {
            const result = await keys.check(c, c.req.header('X-Api-Key'), c.req.header('Authorization'));
            known = true;
            return result instanceof Response ? result : await route(db, result);
        } catch (error) {
            const away = notNow(error);
            if (!known && away === null) throw error;
            log('error', 'Public API request failed', { path: c.req.path, error: errorText(error) });
            // Another code, as a program that repeats a booking after DATABASE_BUSY could book twice
            if (away !== null) return apiError(c, 503, error instanceof NotKnown ? 'RESULT_UNKNOWN' : 'DATABASE_BUSY', away);
            return apiError(c, 500, 'INTERNAL_ERROR', 'Something went wrong on the server. Check the server log.');
        }
    };

    app.get('/api/v1/consumables', async (c) => {
        const query = bindQuery(c.req.url, { q: 'string?', lowStock: 'bool?' });
        if (query === null) return empty(c, 400);
        return checked(c, async (d) => {
            await lists.take();
            try {
                // A client that left while it waited gets nothing built (a 400 nobody reads, as app.onError answers it)
                return c.req.raw.signal.aborted ? empty(c, 400) : await list(c, d, query.q, query.lowStock);
            } finally {
                lists.give();
            }
        });
    });

    app.get('/api/v1/consumables/by-sku/:sku', (c) => checked(c, (d) => {
        const sku = trimNet(c.req.param('sku'));
        const match = d.read((x) => searchSku(x, sku)).find((r) => equalsIgnoreCase(String(r['SKU']), sku));
        // A SKU of a reusable or a kit is not found: the API is for consumables only
        return match === undefined || Number(match['ItemType']) !== 0 ? itemNotFound(c) : ok(c, consumableJson(match));
    }));

    app.get('/api/v1/consumables/:id', async (c) => {
        const id = routeInt(c.req.param('id'));
        if (id === null) return empty(c, 404);
        return checked(c, (d) => {
            const row = d.read((x) => get(x, `SELECT ${COLUMNS} FROM ${FROM} WHERE "i"."Id" = ? LIMIT 1`, int(id)));
            if (row === undefined) return itemNotFound(c);
            const type = Number(row['ItemType']);
            return type === 0 ? ok(c, consumableJson(row)) : notConsumable(c, String(row['Name']), type);
        });
    });

    for (const change of ['consume', 'restock'] as const)
        app.post(`/api/v1/consumables/:id/${change}`, async (c) => {
            const id = routeInt(c.req.param('id'));
            if (id === null) return empty(c, 404);
            return checked(c, (d, key) => changeStock(c, d, { change, id, key, now, log }));
        });
}
