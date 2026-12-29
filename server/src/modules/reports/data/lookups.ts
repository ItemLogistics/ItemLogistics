// The names the report lists look up by Id (#65 step 9): the items and the clients; and the client of a checkout, with what was agreed with it.
import { all, type Db } from '../../../db/db.ts';
import { isInside, standing, textColumn, type CheckoutRecord } from '../../../stock/checkouts.ts';
import { int32, pagedRows } from '../../../stock/items.ts';
import type { Where } from '../../../stock/machines.ts';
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

/** The clients by last and then first name, as the .NET app read them. */
export const clientNames = (db: Db): Map<number, ClientNames> =>
    new Map(all(db, 'SELECT "c"."Id", "c"."FirstName", "c"."LastName", "c"."Number" FROM "Clients" AS "c" ORDER BY "c"."LastName" NULLS FIRST, "c"."FirstName", "c"."Id"')
        .map((r) => [int32(r['Id'], 'Id'), { name: displayName(String(r['FirstName']), textColumn(r['LastName'])), number: textColumn(r['Number']) }]));

/**
 * The client of a checkout. A part in a machine (#11), or lost there, has the one its machine is with now, which its record does
 * not say; one that came out has none, as nobody stored where the machine was then.
 */
export const clientIdOf = (r: CheckoutRecord, where: Where): number | null =>
    r.clientId ?? (r.installedIn !== null && isInside(standing(r)) ? where(r.installedIn).client?.id ?? null : null);

/** What was agreed with the client that a checkout belongs to (#461), by Id; it can lead nowhere. A part in a machine follows the machine's own checkout, as with its client. */
export const serviceIdOf = (r: CheckoutRecord, where: Where): number | null =>
    r.serviceId ?? (r.installedIn !== null && isInside(standing(r)) ? where(r.installedIn).serviceId ?? null : null);
