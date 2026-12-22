// The names the report lists look up by Id (#65 step 9): the items and the clients.
import { all, type Db } from '../../../db/sqlite.ts';
import { textColumn } from '../../../stock/checkouts.ts';
import { int32, pagedRows } from '../../../stock/items.ts';
import { displayName } from '../../dashboard/summary.ts';

export interface ItemNames {
    readonly name: string;
    readonly location: string | null;
    readonly sku: string | null;
}

export async function itemNames(db: Db): Promise<Map<number, ItemNames>> {
    const items = new Map<number, ItemNames>();
    await pagedRows(db, 'SELECT "i"."Id", "i"."Name", "i"."Location", "i"."SKU" FROM "InventoryItems" AS "i" WHERE "i"."Id" > ? ORDER BY "i"."Id" LIMIT ?',
        (r) => void items.set(int32(r['Id'], 'Id'), { name: String(r['Name']), location: textColumn(r['Location']), sku: textColumn(r['SKU']) }));
    return items;
}

export interface ClientNames {
    /** Client.DisplayName */
    readonly name: string;
    readonly number: string | null;
}

/** The clients by last and then first name, as the .NET app reads them. */
export const clientNames = (db: Db): Map<number, ClientNames> =>
    new Map(all(db, 'SELECT "c"."Id", "c"."FirstName", "c"."LastName", "c"."Number" FROM "Clients" AS "c" ORDER BY "c"."LastName", "c"."FirstName"')
        .map((r) => [int32(r['Id'], 'Id'), { name: displayName(String(r['FirstName']), textColumn(r['LastName'])), number: textColumn(r['Number']) }]));
