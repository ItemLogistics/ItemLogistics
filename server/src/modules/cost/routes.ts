// The cost module's API (#65 step 7e), answered as the .NET handlers answered it (Program.cs and ItemCostRepository
// before 7e; the answers are recorded in tests/contract/expected):
//   GET /api/cost/item/{itemId:int}   any signed-in visitor: the item's cost row, or 200 without a body when it has none
//                                     (the item itself is not looked at)
//   POST /api/cost/item/{itemId:int}  Admin, Manager: saves the cost
//   GET /api/cost/valuation           Admin, Manager: valuation.ts, read in pages of 1,000 rows (#65 18.5)
// With the module off each answers 404 without a body, before its body is read (lib/module-guard.ts). The POST binds its
// body as the minimal API bound CostInput(decimal UnitCost, string? PurchaseDate, int? UsefulLifeMonths); a body that does
// not bind answers 400 {"error": "The request is not valid."} (#80, was 400 or 415 without a JSON body).
// Then a negative unit cost 400 "Unit cost cannot be negative."; the purchase date as parseDateInput reads it (a text
// it cannot read is no date); then, in one BEGIN IMMEDIATE, the item must exist (else 404 "Item not found.":
// EF failed on the foreign key, a 500, and Node has foreign keys off) and the row is inserted, or the
// columns that changed are written, with UpdatedAt, as EF wrote them. The unit cost is stored as EF stores a decimal.
import type { Hono } from 'hono';
import { whoOf } from '../../audit/who.ts';
import { all, efDate, get, int, type Db, type Row } from '../../db/db.ts';
import { empty, jsonError, ok, routeInt } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { parseDateInput } from '../../lib/date-input.ts';
import { Decimal } from '../../lib/decimal.ts';
import { JsonNumber } from '../../lib/dotnet-json.ts';
import { refused, SIGNED_IN } from '../../lib/guard.ts';
import { bindBody } from '../../lib/json-body.ts';
import { read } from '../manifest.ts';
import type { Texts } from '../texts/catalog.ts';
import { asideByItem } from '../../stock/order-lines.ts';
import { language } from '../../visitor.ts';
import { cost as module } from './module.ts';
import { costOf, Valuation, type Cost } from './valuation.ts';

const COST_INPUT = { unitCost: 'decimal', purchaseDate: 'string?', usefulLifeMonths: 'int?' } as const;
const MANAGERS = ['Admin', 'Manager'];

const costRow = (db: Db, itemId: number) =>
    get(db, 'SELECT "Id", "InventoryItemId", "PurchaseDate", "UnitCost", "UpdatedAt", "UsefulLifeMonths" FROM "ItemCosts" WHERE "InventoryItemId" = ? LIMIT 1', int(itemId));

type Saved = 'saved' | 'no-item';

const PAGE = 1_000;
/** Below every Id (they fit into 32 bits), so the first page starts at the lowest one: 0 and negative Ids too, as EF read them. */
const BEFORE_ANY_ID = Number.MIN_SAFE_INTEGER;

/** Runs each row of a query by Id ("Id" > ? ... LIMIT ?) through take, PAGE rows at a time with the event loop free between. */
async function paged(db: Db, query: string, take: (row: Row) => void): Promise<void> {
    for (let last: number | bigint = BEFORE_ANY_ID; ;) {
        const rows = all(db, query, last, int(PAGE));
        rows.forEach(take);
        if (rows.length < PAGE) return;
        last = int(rows[rows.length - 1]!['Id'] as number);
        await new Promise((resolve) => setImmediate(resolve));
    }
}

/** Inserts the cost, or writes what changed (EF compares a decimal by value, so 2.50 stays when 2.5 is sent). */
function saveCost(db: Db, itemId: number, unitCost: Decimal, purchaseDate: string | null, life: number | null, now: Date): Saved {
    if (get(db, 'SELECT 1 FROM "InventoryItems" WHERE "Id" = ?', int(itemId)) === undefined) return 'no-item';
    const lifeValue = life === null ? null : int(life);
    const existing = costRow(db, itemId);
    if (existing === undefined) {
        db.prepare('INSERT INTO "ItemCosts" ("InventoryItemId", "PurchaseDate", "UnitCost", "UpdatedAt", "UsefulLifeMonths") VALUES (?, ?, ?, ?, ?)')
            .run(int(itemId), purchaseDate, unitCost.toEf(), efDate(now), lifeValue);
        return 'saved';
    }
    const was = costOf(existing);
    const changes: [string, string | bigint | null][] = [];
    if (was.unitCost.compare(unitCost) !== 0) changes.push(['UnitCost', unitCost.toEf()]);
    if (was.purchaseDate !== purchaseDate) changes.push(['PurchaseDate', purchaseDate]);
    if (was.usefulLifeMonths !== life) changes.push(['UsefulLifeMonths', lifeValue]);
    changes.push(['UpdatedAt', efDate(now)]);
    db.prepare(`UPDATE "ItemCosts" SET ${changes.map(([column]) => `"${column}" = ?`).join(', ')} WHERE "Id" = ?`)
        .run(...changes.map(([, value]) => value), int(Number(existing['Id'])));
    return 'saved';
}

export function registerCostRoutes(app: Hono, db: DbAccess | null, texts: Texts, now: () => number): void {
    app.get('/api/cost/item/:itemId', (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        const itemId = routeInt(c.req.param('itemId'));
        if (itemId === null) return empty(c, 404);
        const row = db!.read((d) => costRow(d, itemId));
        if (row === undefined) return empty(c, 200);
        const cost = costOf(row);
        return ok(c, {
            inventoryItemId: itemId, unitCost: new JsonNumber(cost.unitCost.toJson()), purchaseDate: cost.purchaseDate,
            usefulLifeMonths: cost.usefulLifeMonths,
        });
    });

    app.post('/api/cost/item/:itemId', async (c) => {
        const stop = refused(c, db, MANAGERS);
        if (stop !== null) return stop;
        const itemId = routeInt(c.req.param('itemId'));
        if (itemId === null) return empty(c, 404);
        const t = texts.translator(language(c));
        const input = await bindBody(c, { fields: COST_INPUT, onError: 'json' }, t);
        if (input instanceof Response) return input;
        if (input.unitCost.compare(Decimal.fromInt(0)) < 0) return jsonError(c, 400, t('Unit cost cannot be negative.'));
        const purchaseDate = parseDateInput(input.purchaseDate);
        const saved = await db!.write(whoOf(c), (d) => saveCost(d, itemId, input.unitCost, purchaseDate, input.usefulLifeMonths, new Date(now())));
        return saved === 'no-item' ? jsonError(c, 404, t('Item not found.')) : ok(c, { success: true });
    });

    app.get('/api/cost/valuation', async (c) => {
        const stop = refused(c, db, MANAGERS);
        if (stop !== null) return stop;
        const t = texts.translator(language(c));
        const today = new Date(now());
        // One snapshot, read in pages of PAGE rows by Id with the event loop free in between: every cost row (as EF
        // read them all), then every item with its category name, in Id order
        const answer = await db!.readPaged(async (d) => {
            const v = new Valuation(today, read(d, module.form.currency), t('Uncategorized'));
            const costs = new Map<number, Cost>();
            await paged(d, 'SELECT "Id", "InventoryItemId", "PurchaseDate", "UnitCost", "UsefulLifeMonths" FROM "ItemCosts" WHERE "Id" > ? ORDER BY "Id" LIMIT ?',
                (r) => void costs.set(Number(r['InventoryItemId']), costOf(r)));
            // What is set aside of a consumable still belongs to the team until it is handed over (#454)
            const { consumables } = asideByItem(d);
            await paged(d, `SELECT "i"."Id", "i"."Name", "i"."Quantity", "i"."ItemType", "c"."Name" AS "Category"
                FROM "InventoryItems" AS "i" LEFT JOIN "Categories" AS "c" ON "i"."CategoryId" = "c"."Id" WHERE "i"."Id" > ? ORDER BY "i"."Id" LIMIT ?`,
            (r) => {
                const cost = costs.get(Number(r['Id']));
                if (cost === undefined) return;
                v.add({ id: Number(r['Id']), name: String(r['Name']), quantity: Number(r['Quantity']) + (consumables.get(Number(r['Id'])) ?? 0), itemType: Number(r['ItemType']),
                    category: r['Category'] === null ? null : String(r['Category']) }, cost);
            });
            return v;
        });
        return c.body(await answer.text(), 200, { 'Content-Type': 'application/json; charset=utf-8' });
    });
}
