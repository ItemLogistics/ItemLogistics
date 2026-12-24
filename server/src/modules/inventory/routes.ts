// The Inventory page (#65 step 10h; Pages/Inventory before), read only:
//   GET /Inventory (alias /Inventory/Index)   every signed-in role   the list; ?q= searches, ?category=, ?state= and ?type= narrow
//                                              it, ?sort= orders it (data.ts, sort.ts), ?item= shows an item beside
//                                              it, ?open= shows it wide, ?importResult= is the message of an import;
//                                              ?row= answers only the row of an item, with the numbers of the filters
//   GET /Inventory/Edit?id=                    Admin, Manager         to the list with the item opened (the scan window links here)
//   GET /api/inventory/form-data[?item=]       every signed-in role   what the add and the edit window need: {categories,
//                                              locations, tags}, with an item also {item}; 404 when it is gone
//
// The page reads in one read transaction, in pages of 1,000 rows, and ends it before anything is rendered; the markup is
// made in parts, with the event loop free between them, and a request given up stops there. It holds the sign-in's token
// (the layout), so tokenHeaders; a failure shows the error page in the frame.
import type { Context, Hono } from 'hono';
import { empty, jsonError, ok } from '../../lib/answers.ts';
import { queryValues } from '../../lib/aspnet-query.ts';
import { trimNet } from '../../lib/dotnet-case.ts';
import { tryParseInt } from '../../lib/dotnet-number.ts';
import { refused, SIGNED_IN } from '../../lib/guard.ts';
import { today, zoneOfPage } from '../../lib/zone.ts';
import { isInRole, pageContext, type PageDeps } from '../../pages/context.ts';
import { markPage } from '../../pages/error-page.ts';
import { tokenHeaders } from '../../pages/headers.ts';
import { pageResponse, partsResponse, renderParts } from '../../pages/html.ts';
import { itemForm } from '../../stock/item-form.ts';
import { stopWith } from '../../stock/items.ts';
import { language } from '../../visitor.ts';
import { inventoryList, inventoryQuery } from './data.ts';
import { inventoryBody, inventoryFrame, rowAnswer } from './view/page.ts';

const WRITERS = ['Admin', 'Manager'] as const;

export function registerInventoryRoutes(app: Hono, deps: PageDeps, now: () => number): void {
    const { db, texts } = deps;

    app.get('/api/inventory/form-data', async (c: Context) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        const asked = queryValues(c.req.url, 'item')[0];
        const id = asked === undefined ? null : tryParseInt(trimNet(asked)) ?? 0;
        const lang = language(c);
        const form = await db!.readPaged(async (d) => itemForm(d, lang, id));
        return form === null ? jsonError(c, 404, texts.translator(lang)('Item not found.')) : ok(c, form);
    });

    app.get('/Inventory', async (c: Context) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        markPage(c, (failed) => pageContext(failed, deps));
        const ctx = pageContext(c, deps);
        const { signal } = c.req.raw;
        const query = inventoryQuery(c.req.url, ctx.modules);
        const canWrite = WRITERS.some((role) => isInRole(ctx, role));
        const time = now(), day = today(zoneOfPage(ctx.shell), time);
        const list = await db!.readPaged((d) => {
            stopWith(d, signal);
            return inventoryList(d, query, { modules: ctx.modules, canWrite, today: day, now: time, texts: ctx.texts, place: ctx.place });
        });
        const view = { query, list, canWrite };
        if (query.row !== null) {
            tokenHeaders(c);
            return pageResponse(c, rowAnswer(ctx, view));
        }
        const parts = await renderParts(inventoryFrame(ctx, view), inventoryBody(ctx, view), signal);
        tokenHeaders(c);
        return partsResponse(c, parts);
    });

    app.get('/Inventory/Edit', (c: Context) => refused(c, db, WRITERS)
        ?? empty(c, 302, { Location: `/Inventory?open=${tryParseInt(trimNet(queryValues(c.req.url, 'id')[0] ?? '')) ?? 0}` }));
}
