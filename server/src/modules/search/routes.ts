// The routes of the full-text search (#237) alone; the desk field and the scan window ask GET /api/inventory/search?limit=:
//   GET /api/search/items?q=  any signed-in visitor: { ids, similar }, for the filter of the Inventory page while somebody types; ids
//                             null while the index is not ready, and without a word. /Inventory?q= shows them beside the
//                             items whose row holds the text as a whole (inventory/data.ts), and so does the filter
//   GET /api/search/past?q=   any signed-in visitor: { on, checkouts, log }, what the text finds in closed checkouts and in the
//                             activity log, five of each at most (past.ts); null for a group that is off, is not ready yet or
//                             that the visitor may not see
import type { Hono } from 'hono';
import { ok } from '../../lib/answers.ts';
import { queryValue } from '../../lib/aspnet-query.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { refused, SIGNED_IN } from '../../lib/guard.ts';
import { language, roles } from '../../visitor.ts';
import type { Texts } from '../texts/catalog.ts';
import { findItems } from './find.ts';
import { pastHits } from './past.ts';

export function registerSearchRoutes(app: Hono, db: DbAccess | null, texts: Texts): void {
    // One read transaction each: whether the index is right, and what it holds, must be of the same moment
    app.get('/api/search/items', async (c) => refused(c, db, SIGNED_IN)
        ?? ok(c, await db!.readPaged(async (d) => {
            const found = findItems(d, queryValue(c.req.url, 'q') ?? '');
            return { ids: found === null ? null : [...found.ids], similar: found?.similar === true };
        })));
    app.get('/api/search/past', async (c) => refused(c, db, SIGNED_IN)
        ?? ok(c, await db!.readPaged(async (d) => pastHits(d, queryValue(c.req.url, 'q') ?? '', roles(c)!, texts.translator(language(c))))));
}
