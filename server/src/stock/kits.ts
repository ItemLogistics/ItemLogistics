// The kits for the reports (#65 step 9, read only): the members a kit lacks for one more kit, the kits that came back
// with their consumables not counted yet, and the checkouts of kits a report names.
import { all, type Db } from '../db/sqlite.ts';
import { cultureCompare, descending, sortBy } from '../lib/collate.ts';
import { idColumn, textColumn } from './checkouts.ts';
import { int32, pagedRows, type KitMember, type ReportItem, type ReportItems } from './items.ts';

export interface Shortfall {
    readonly item: ReportItem;
    readonly perKit: number;
    readonly available: number;
    readonly short: number;
}

/** The members of each kit whose item is there, by the item's name in the language. */
export function membersByKit(stock: ReportItems, lang: string): Map<number, KitMember[]> {
    const kits = new Map<number, KitMember[]>();
    for (const member of stock.members) {
        const list = kits.get(member.kit);
        if (list === undefined) kits.set(member.kit, [member]);
        else list.push(member);
    }
    const byName = cultureCompare(lang);
    for (const [kit, members] of kits)
        kits.set(kit, sortBy(members, (a, b) => byName(stock.byId.get(a.item)!.name, stock.byId.get(b.item)!.name)));
    return kits;
}

/** The items of the members whose quantity per kit is 0 or less, in the members' order. */
export const withoutQuantity = (stock: ReportItems, members: readonly KitMember[]): ReportItem[] =>
    members.filter((m) => m.perKit <= 0).map((m) => stock.byId.get(m.item)!);

/** The members with less in stock than one kit takes, the largest gap first, else in the members' order; none without a quantity per kit. */
export function shortfalls(stock: ReportItems, members: readonly KitMember[]): Shortfall[] {
    const short = members.flatMap(({ item: id, perKit }) => {
        const item = stock.byId.get(id)!;
        const available = stock.available.of(item);
        return perKit > 0 && available < perKit ? [{ item, perKit, available, short: perKit - available }] : [];
    });
    return sortBy(short, (a, b) => descending(a.short, b.short));
}

export interface PendingLine {
    readonly itemId: number;
    /** The item's name, or its Id when its row is gone */
    readonly itemName: string;
    readonly allocated: number;
}

export interface PendingReconciliation {
    readonly kitCheckoutId: number;
    readonly kitItemId: number;
    /** The kit's name, or its Id when its row is gone */
    readonly kitName: string;
    readonly checkedOutBy: string;
    readonly checkedOutAt: string;
    readonly checkedInAt: string | null;
    readonly lines: readonly PendingLine[];
}

/** The kits that came back and whose consumables nobody counted yet, the last to come back first. */
export function pendingReconciliations(db: Db): PendingReconciliation[] {
    const lines = new Map<number, PendingLine[]>();
    for (const r of all(db, `SELECT "a"."KitCheckoutId", "a"."ConsumableItemId", "a"."AllocatedQuantity", "i"."Name"
        FROM "KitConsumableAllocations" AS "a" INNER JOIN "KitCheckouts" AS "k" ON "a"."KitCheckoutId" = "k"."Id"
        LEFT JOIN "InventoryItems" AS "i" ON "a"."ConsumableItemId" = "i"."Id"
        WHERE "k"."NeedsReconciliation" <> 0 AND "a"."ReconciledAt" IS NULL ORDER BY "a"."Id"`)) {
        const kit = int32(r['KitCheckoutId'], 'KitCheckoutId'), itemId = int32(r['ConsumableItemId'], 'ConsumableItemId');
        const line = { itemId, itemName: textColumn(r['Name']) ?? String(itemId), allocated: int32(r['AllocatedQuantity'], 'AllocatedQuantity') };
        const list = lines.get(kit);
        if (list === undefined) lines.set(kit, [line]);
        else list.push(line);
    }
    return all(db, `SELECT "k"."Id", "k"."KitItemId", "k"."CheckedOutBy", "k"."CheckedOutAt", "k"."CheckedInAt", "i"."Name"
        FROM "KitCheckouts" AS "k" LEFT JOIN "InventoryItems" AS "i" ON "k"."KitItemId" = "i"."Id"
        WHERE "k"."NeedsReconciliation" <> 0 ORDER BY "k"."CheckedInAt" DESC NULLS LAST, "k"."Id"`).map((r) => {
        const kitCheckoutId = int32(r['Id'], 'Id'), kitItemId = int32(r['KitItemId'], 'KitItemId');
        return {
            kitCheckoutId, kitItemId, kitName: textColumn(r['Name']) ?? String(kitItemId), checkedOutBy: String(r['CheckedOutBy']),
            checkedOutAt: String(r['CheckedOutAt']), checkedInAt: textColumn(r['CheckedInAt']), lines: lines.get(kitCheckoutId) ?? [],
        };
    });
}

export interface KitCheckout {
    readonly id: number;
    readonly kitItemId: number;
    readonly checkedOutBy: string;
    readonly clientId: number | null;
    readonly jobNumber: string | null;
}

/** Every checkout of a kit, by Id: the kit a checkout record belongs to, and the kits taken for a job. */
export async function kitCheckouts(db: Db): Promise<Map<number, KitCheckout>> {
    const checkouts = new Map<number, KitCheckout>();
    await pagedRows(db, `SELECT "i"."Id", "i"."KitItemId", "i"."CheckedOutBy", "i"."ClientId", "i"."JobNumber" FROM "KitCheckouts" AS "i"
        WHERE "i"."Id" > ? ORDER BY "i"."Id" LIMIT ?`, (r) => {
        const id = int32(r['Id'], 'Id');
        checkouts.set(id, {
            id, kitItemId: int32(r['KitItemId'], 'KitItemId'), checkedOutBy: String(r['CheckedOutBy']),
            clientId: idColumn(r['ClientId'], 'ClientId'), jobNumber: textColumn(r['JobNumber']),
        });
    });
    return checkouts;
}
