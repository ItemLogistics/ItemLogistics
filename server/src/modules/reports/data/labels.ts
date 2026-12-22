// The cards of Reports > Barcode Sheet (#65 step 9): one for each item with an SKU, or one for each location.
import { all, type Db } from '../../../db/sqlite.ts';
import { cultureCompareIgnoreCase, sortBy } from '../../../lib/collate.ts';
import { isBlank } from '../../../lib/dotnet-case.ts';
import { int32 } from '../../../stock/items.ts';
import type { StockReport } from './stock.ts';

export interface Label {
    readonly name: string;
    readonly code: string;
    readonly place: string | null;
    readonly ticked: boolean;
}

/** LocationLabel.Of: made from the Id, so a label stays valid after a rename. */
export const locationCode = (id: number): string => `LOC${id < 0 ? '-' : ''}${String(Math.abs(id)).padStart(5, '0')}`;

/** The locations by name in the language, ignoring case; pick: the Id of the one to tick. */
export function locationLabels(db: Db, lang: string, pick: string): Label[] {
    const byName = cultureCompareIgnoreCase(lang);
    const locations = all(db, 'SELECT "l"."Id", "l"."Name" FROM "Locations" AS "l" ORDER BY "l"."Id"')
        .map((r) => ({ id: int32(r['Id'], 'Id'), name: String(r['Name']) }));
    return sortBy(locations, (a, b) => byName(a.name, b.name)).map(({ id, name }) => ({ name, code: locationCode(id), place: null, ticked: String(id) === pick }));
}

/** The items with an SKU, in the order of the stock report, and how many have none. */
export function itemLabels(report: StockReport): { labels: Label[]; withoutSku: number } {
    const labels = report.rows.flatMap(({ item }) => (isBlank(item.sku) ? [] : [{ name: item.name, code: item.sku!, place: item.location, ticked: false }]));
    return { labels, withoutSku: report.rows.length - labels.length };
}
