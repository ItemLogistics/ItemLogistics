// GET /api/inventory/item/{id:int}/audit?before=   the history of one item for its window (#236): what happened to it, the newest entry
//   first, 50 at a time, as {entries: [{id, at, user, origin, action, changes}], more, newest}. more is the entry to go on behind (before=),
//   null at the end. newest: the entries begin with the newest one, also when the one to go on behind is gone, as after a restore; they then
//   take the place of those already shown. changes are lines in the language of the visitor, as in Reports > Audit history (describe.ts).
//
// For Admin and Manager, while the module is on (routes/table.ts). A Manager sees nothing here that the window does not show: only entries
// about this item, never those of an account, a setting or another thing, and none from the data before a restore, where the number may be
// that of another item (read.ts). An item that is gone is 404 with a text; the report still finds its entries.
//
// POST /api/audit/check   the check of the whole history (#236, check-now.ts), for an Admin, while the module is on: {sound, lines, checkedAt,
//   facts}. lines say what it found in the language of the visitor; facts are the numbers of the screen, read after it. One at a time: 409 with
//   a text for a second one. It ends with the request. What was found is the entry HistoryChecked too.
import type { Hono } from 'hono';
import { isHosted } from '../../activity/recent.ts';
import { whoOf } from '../../audit/who.ts';
import { get, int, type Db } from '../../db/sqlite.ts';
import { apiDate, empty, jsonError, ok, routeInt } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { refused } from '../../lib/guard.ts';
import { bindQuery } from '../../lib/query.ts';
import { setting } from '../../lib/settings.ts';
import { zoneOfDb } from '../../lib/zone.ts';
import { pageTexts, type PageTexts } from '../../pages/texts.ts';
import type { Log } from '../../signin/store.ts';
import { language } from '../../visitor.ts';
import { enabledMap } from '../registry.ts';
import type { Texts } from '../texts/catalog.ts';
import { checkLines, checkNow, factsOf, isSound } from './check-now.ts';
import { Describer } from './describe.ts';
import { Names } from './names.ts';
import { historyEntries, NO_FILTER } from './read.ts';
import { inWords, LINES, LONGEST } from './report.ts';

/** The entries of one answer. */
export const ITEM_PAGE = 50;

export interface ItemHistoryOptions {
    readonly texts: PageTexts;
    readonly before: number | null;
    readonly hosted?: boolean;
    readonly signal?: AbortSignal;
}

/** null: there is no such item. */
export async function itemHistory(db: Db, item: number, { texts, before, hosted = isHosted(), signal }: ItemHistoryOptions): Promise<Json> {
    if (get(db, 'SELECT 1 FROM "InventoryItems" WHERE "Id" = ?', int(item)) === undefined) return null;
    // After a restore its number can be that of an entry about something else, or of one taken over from other data
    const goesOn = before !== null && get(db, `SELECT 1 FROM "AuditEntries" WHERE "Id" = ? AND "EntityType" = 'InventoryItem' AND "EntityId" = ? AND "TakenFrom" IS NULL`, int(before), int(item)) !== undefined;
    const zone = zoneOfDb(db), { rows, older } = await historyEntries(db, { ...NO_FILTER, item }, { before: goesOn ? before : null, after: null }, signal, ITEM_PAGE);
    const names = new Names(db, { texts, modules: enabledMap(db), hosted });
    // Without a zone of the site the page shows its times in that of the device, so those in the lines say which one they are in
    const describer = new Describer({ texts, names, zone, zoneName: setting(db, 'general.timezone') === zone ? null : zone, longest: LONGEST, most: LINES, seesProtected: false });
    return {
        entries: (await inWords(describer, rows, signal)).map(({ id, at, user, origin, action, changes, more }) =>
            ({ id, at: apiDate(at), user, origin, action, changes: more === 0 ? [...changes] : [...changes, texts.t('... and {0} more', more)] })),
        more: older?.id ?? null,
        newest: !goesOn,
    };
}

export function registerAuditRoutes(app: Hono, db: DbAccess | null, texts: Texts, log: Log): void {
    let checking = false;
    app.get('/api/inventory/item/:id/audit', async (c) => {
        const stop = refused(c, db, ['Admin', 'Manager']);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id')), query = bindQuery(c.req.url, { before: 'int?' }), { signal } = c.req.raw;
        if (id === null) return empty(c, 404);
        if (query === null) return empty(c, 400);
        const said = pageTexts(texts, language(c));
        const history = await db!.readPaged((d) => itemHistory(d, id, { texts: said, before: query.before ?? null, signal }));
        return history === null ? jsonError(c, 404, said.t('Item not found.')) : ok(c, history);
    });
    app.post('/api/audit/check', async (c) => {
        const stop = refused(c, db, ['Admin']);
        if (stop !== null) return stop;
        const said = pageTexts(texts, language(c));
        if (checking) return jsonError(c, 409, said.t('The history is being checked already. Try again when that is done.'));
        checking = true;
        try {
            const values = await checkNow(db!, whoOf(c), log, c.req.raw.signal);
            return ok(c, db!.read((d) => ({ sound: isSound(values), lines: checkLines(d, said, values), checkedAt: new Date().toISOString(), facts: { ...factsOf(d, db!.file, said.lang) } })));
        } finally {
            checking = false;
        }
    });
}
