// GET /Public (alias /Public/Index), the public stock page (#65 step 8g; Public/Index.cshtml before): for everybody,
// read only. Its headers let any site show it in a frame (framedAnywhere), and it sets no other; it holds no token.
// On only while the setting public.view.enabled is exactly "true". The items are the ones marked public, by name, each
// with what it has available; a kit's members are not read, so a kit shows 0, as the .NET page showed it. 503 without
// the database; a failure after the context is read shows the error page (500).
import type { Context, Hono } from 'hono';
import type { Row } from '../../db/sqlite.ts';
import { empty } from '../../lib/answers.ts';
import { setting } from '../../lib/settings.ts';
import { pageContext, type PageDeps } from '../../pages/context.ts';
import { markPage } from '../../pages/error-page.ts';
import { framedAnywhere } from '../../pages/headers.ts';
import { pageResponse } from '../../pages/html.ts';
import { Availability, byNameThenId, ITEM_COLUMNS, isLowStock, pagedRows, stockItem, type StockItem } from '../../stock/items.ts';
import { publicPage, type PublicItem } from './view.ts';

export const ENABLED_KEY = 'public.view.enabled';

/**
 * The public items as InventoryRepository.GetPublicAsync read them: IsPublic, with the category's name and colour; no
 * kit members, so a kit has none. Read in pages by Id with the event loop free between them, as the dashboard reads its
 * items (the page is open to everybody), then put by Name (then Id, the key EF orders by beside the collections it
 * loads).
 */
const PUBLIC_ITEMS = `SELECT ${ITEM_COLUMNS}, "c"."Name" AS "CategoryName", "c"."Color" AS "CategoryColor"
    FROM "InventoryItems" AS "i" LEFT JOIN "Categories" AS "c" ON "i"."CategoryId" = "c"."Id"
    WHERE "i"."IsPublic" AND "i"."Id" > ? ORDER BY "i"."Id" LIMIT ?`;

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
            const counts = new Availability(new Map(rows.map(({ item }) => [item.id, item])), []);
            return rows.sort((a, b) => byNameThenId(a.item, b.item)).map(({ item, r }) => {
                const available = counts.of(item);
                return {
                    name: item.name, type: item.type, location: item.location, available, low: isLowStock(item, available),
                    categoryName: r['CategoryName'] === null ? null : String(r['CategoryName']),
                    categoryColor: r['CategoryColor'] === null ? null : String(r['CategoryColor']),
                };
            });
        });
        const page = publicPage(ctx, list, new Date(now()));
        framedAnywhere(c);
        return pageResponse(c, page);
    });
}
