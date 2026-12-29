// The two groups the full-text search (#237) shows below the items: checkouts that ended, and entries of the activity log, the
// newest first. They are off until an admin turns them on, and never change what is found of the items.
//
// Who sees what is what the pages show: the reports list every checkout and the log, for those who may open them; the window of a
// client lists the checkouts of that client for everybody who is signed in. So those who may not open the reports, or everybody
// while that module is off, get only the checkouts of a client and no entry of the log.
import { firstAdmin, isHosted } from '../../activity/recent.ts';
import { shownDetails } from '../../activity/text.ts';
import { all, int, type Db } from '../../db/db.ts';
import { rowIdOf } from '../../db/search-names.ts';
import { apiDate } from '../../lib/answers.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { today, zoneOfDb } from '../../lib/zone.ts';
import { holderIn, MARK_COLUMNS, markJoin } from '../../stock/check-places.ts';
import { standing } from '../../stock/checkouts.ts';
import { flag, textOrNull } from '../../stock/dto.ts';
import { displayName } from '../dashboard/summary.ts';
import { read } from '../manifest.ts';
import { isOn } from '../registry.ts';
import { REPORT_READERS } from '../reports/tabs.ts';
import type { Translate } from '../texts/catalog.ts';
import { CHECKOUT_COLUMNS, LOG_COLUMNS, PARTS } from './documents.ts';
import { asked, holds } from './find.ts';
import { wordsOf } from './fold.ts';
import { search } from './module.ts';

/** How many of each group are shown. */
export const MOST = 5;

export const readsReports = (db: Db, roles: readonly string[]): boolean => isOn(db, 'reports') && roles.some((role) => (REPORT_READERS as readonly string[]).includes(role));

/** The checkouts that ended whose borrower, note or, with the module, job number has every word; null: not asked for, or not ready. */
function ended(db: Db, words: readonly string[], reader: boolean, t: Translate): Json {
    const jobs = isOn(db, 'jobs'), { index } = PARTS.checkouts;
    return asked(db, 'checkouts', () => {
        const { where, params } = holds(db, index, CHECKOUT_COLUMNS.filter((column) => jobs || column !== 'Job'), words), id = rowIdOf(db);
        return all(db, `SELECT "r"."Id", "r"."InventoryItemId", "r"."CheckedOutBy", "r"."Quantity", "r"."CheckedInAt", "r"."IsLost", "r"."WrittenOffAt", "r"."JobNumber", "r"."Notes",
                "i"."Name", "i"."SKU", "c"."FirstName", "c"."LastName", ${MARK_COLUMNS}
            FROM "${index}" AS "s" INNER JOIN "CheckoutRecords" AS "r" ON "r"."Id" = "s".${id} INNER JOIN "InventoryItems" AS "i" ON "i"."Id" = "r"."InventoryItemId"
            ${markJoin('r')} LEFT JOIN "Clients" AS "c" ON "c"."Id" = "r"."ClientId" WHERE ${where}${reader ? '' : ' AND "c"."Id" IS NOT NULL'} ORDER BY "s".${id} DESC LIMIT ?`, ...params, int(MOST))
            .map((r) => ({
                id: Number(r['Id']), itemId: Number(r['InventoryItemId']), itemName: String(r['Name']), sku: textOrNull(r['SKU']), quantity: Number(r['Quantity']),
                checkedOutBy: r['Marked'] !== null ? holderIn(t)(textOrNull(r['CheckName']), String(r['CheckedOutBy']))
                    : r['FirstName'] === null ? String(r['CheckedOutBy']) : displayName(String(r['FirstName']), textOrNull(r['LastName'])),
                standing: t(standing({ writtenOffAt: textOrNull(r['WrittenOffAt']), lost: flag(r['IsLost']), checkedInAt: textOrNull(r['CheckedInAt']), check: null, installedIn: null })),
                endedAt: apiDate(r['WrittenOffAt'] ?? r['CheckedInAt']), jobNumber: jobs ? textOrNull(r['JobNumber']) : null, notes: textOrNull(r['Notes']),
            }));
    });
}

/** The entries of the log whose user or details have every word, as the report shows them; day: that of the report that has it. */
function entries(db: Db, words: readonly string[], t: Translate): Json {
    const { index } = PARTS.log, hidden = isHosted() ? firstAdmin(db) : null;
    return asked(db, 'log', () => {
        const { where, params } = holds(db, index, LOG_COLUMNS, words), id = rowIdOf(db), zone = zoneOfDb(db);
        return all(db, `SELECT "a"."Id", "a"."Username", "a"."Action", "a"."Details", "a"."Timestamp" FROM "${index}" AS "s" INNER JOIN "ActivityLogs" AS "a" ON "a"."Id" = "s".${id}
            WHERE ${where}${hidden === null ? '' : ' AND ("a"."UserId" IS NULL OR "a"."UserId" <> ?)'} ORDER BY "s".${id} DESC LIMIT ?`,
        ...params, ...(hidden === null ? [] : [int(hidden)]), int(MOST)).map((r) => {
            const at = apiDate(r['Timestamp'])!, action = String(r['Action']);
            return { id: Number(r['Id']), username: String(r['Username']), action: t(action), details: shownDetails(t, action, textOrNull(r['Details'])), timestamp: at, day: today(zone, Date.parse(at)) };
        });
    });
}

/** Both groups for a text; null for one that is off, that is not ready yet or that the visitor may not see. on: one can be there. */
export function pastHits(db: Db, query: string, roles: readonly string[], t: Translate): Json {
    const words = wordsOf(query), reader = readsReports(db, roles), closed = read(db, search.form.closed), log = reader && read(db, search.form.log);
    return { on: closed || log, checkouts: closed && words.length > 0 ? ended(db, words, reader, t) : null, log: log && words.length > 0 ? entries(db, words, t) : null };
}
