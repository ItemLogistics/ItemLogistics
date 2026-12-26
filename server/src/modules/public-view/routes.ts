// GET /Public (alias /Public/Index), the public stock page (#65 step 8g; Public/Index.cshtml before): for everybody,
// read only. Its headers let any site show it in a frame (framedAnywhere), and it sets no other; it holds no token.
// On only while the setting public.view.enabled is exactly "true". The items are the ones marked public, by name, each
// with what it has available, a kit with how many can be put together from its parts, public or not. 503 without the
// database; a failure after the context is read shows the error page (500).
import type { Context, Hono } from 'hono';
import type { Row } from '../../db/sqlite.ts';
import { empty } from '../../lib/answers.ts';
import { colorOrNone } from '../../lib/color.ts';
import { setting } from '../../lib/settings.ts';
import { pageContext, type PageDeps } from '../../pages/context.ts';
import { markPage } from '../../pages/error-page.ts';
import { framedAnywhere } from '../../pages/headers.ts';
import { pageResponse } from '../../pages/html.ts';
import { Availability, byNameThenId, ITEM_COLUMNS, isLowStock, KIT, kitMembers, pagedRows, stockItem, type StockItem } from '../../stock/items.ts';
import { publicPage, type PublicItem } from './view.ts';

export const ENABLED_KEY = 'public.view.enabled';

/**
 * The public items with the category's name and colour. Read in pages by Id with the event loop free between them, as the dashboard reads its
 * items (the page is open to everybody), then put by Name (then Id, the key EF orders by beside the collections it
 * loads).
 */
const PUBLIC_ITEMS = `SELECT ${ITEM_COLUMNS}, "c"."Name" AS "CategoryName", "c"."Color" AS "CategoryColor"
    FROM "InventoryItems" AS "i" LEFT JOIN "Categories" AS "c" ON "i"."CategoryId" = "c"."Id"
    WHERE "i"."IsPublic" <> 0 AND "i"."Id" > ? ORDER BY "i"."Id" LIMIT ?`;

/** The parts of the public kits, and of the kits in them, for their counts. */
const PARTS = `WITH RECURSIVE "Parts" ("Id") AS (
        SELECT "k"."ComponentItemId" FROM "KitComponents" AS "k" JOIN "InventoryItems" AS "p" ON "p"."Id" = "k"."KitItemId" WHERE "p"."IsPublic" <> 0
        UNION SELECT "k"."ComponentItemId" FROM "KitComponents" AS "k" JOIN "Parts" ON "k"."KitItemId" = "Parts"."Id")
    SELECT ${ITEM_COLUMNS} FROM "InventoryItems" AS "i" WHERE "i"."Id" IN (SELECT "Id" FROM "Parts") AND "i"."Id" > ? ORDER BY "i"."Id" LIMIT ?`;

export function registerPublicViewPage(app: Hono, deps: PageDeps, now: () => number): void {
    app.get('/Public', async (c: Context) => {
        const db = deps.db;
        if (db === null) return empty(c, 503);
        markPage(c, (failed) => pageContext(failed, deps));
        const ctx = pageContext(c, deps);
        const list = await db.readPaged(async (d): Promise<PublicItem[] | null> => {
            if (setting(d, ENABLED_KEY) !== 'true') return null;
            const rows: { item: StockItem; r: Row }[] = [];
            await pagedRows(d, PUBLIC_ITEMS, (r) => void rows.push({ item: stockItem(r), r }));
            const items = new Map(rows.map(({ item }) => [item.id, item])), kits = rows.some(({ item }) => item.type === KIT);
            if (kits) await pagedRows(d, PARTS, (r) => { const part = stockItem(r); items.set(part.id, part); });
            const counts = new Availability(items, kits ? kitMembers(d) : []);
            return rows.sort((a, b) => byNameThenId(a.item, b.item)).map(({ item, r }) => {
                const available = counts.of(item);
                return {
                    name: item.name, type: item.type, location: item.location, available, low: isLowStock(item, available),
                    categoryName: r['CategoryName'] === null ? null : String(r['CategoryName']),
                    categoryColor: colorOrNone(r['CategoryColor'] === null ? null : String(r['CategoryColor'])),
                };
            });
        });
        const page = publicPage(ctx, list, new Date(now()));
        framedAnywhere(c);
        return pageResponse(c, page);
    });
}
