// The count of the consumables of a kit that came back (#65 step 10e), with the rules of the .NET app's KitService. What
// went out with a kit counts as used (KitConsumableAllocations.UsedQuantity); a count puts the rest back into the stock.
// It is made with the check-in, or later for a kit that was checked in without one (KitCheckouts.NeedsReconciliation).
import { all, get, int, run, type Db } from '../../db/sqlite.ts';
import { apiDate } from '../../lib/answers.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { kits } from './module.ts';
import { read, readStored } from '../manifest.ts';
import { isOn } from '../registry.ts';
import { Refused, type StockChange } from '../../stock/change.ts';
import { addMovement, INT_MAX, setQuantity } from '../../stock/consume.ts';
import { flag, intOrNull, textOrNull } from '../../stock/dto.ts';
import { itemById } from '../../stock/item-row.ts';
import { int32, KIT } from '../../stock/items.ts';
import type { PendingReconciliation } from '../../stock/kits.ts';

/** A row of KitCheckouts, the parts a booking needs. The times are the stored texts. */
export interface KitOut {
    readonly id: number;
    readonly kitItemId: number;
    /** The name of the kit; null when its item is gone. */
    readonly kitName: string | null;
    readonly checkedOutBy: string;
    readonly quantity: number;
    readonly jobNumber: string | null;
    readonly checkedInAt: string | null;
    readonly reconciledAt: string | null;
    readonly isLost: boolean;
}

/** How many of a consumable were used; the last line about an item counts. */
export interface Usage {
    readonly consumableItemId: number;
    readonly usedQuantity: number;
}

/** What went out of one consumable and is not counted yet. */
interface Allocation {
    readonly id: number;
    readonly itemId: number;
    readonly allocated: number;
}

/** The checkout of a kit, or the refusal every booking gives without it. */
export function kitOutOr(change: StockChange, id: number): KitOut {
    const r = get(change.db, `SELECT "k"."Id", "k"."KitItemId", "k"."CheckedOutBy", "k"."Quantity", "k"."JobNumber", "k"."CheckedInAt",
        "k"."ReconciledAt", "k"."IsLost", "i"."Name" FROM "KitCheckouts" AS "k" LEFT JOIN "InventoryItems" AS "i" ON "k"."KitItemId" = "i"."Id"
        WHERE "k"."Id" = ?`, int(id));
    if (r === undefined) throw new Refused(change.t('Kit checkout not found.'));
    return {
        id: int32(r['Id'], 'Id'), kitItemId: int32(r['KitItemId'], 'KitItemId'), kitName: textOrNull(r['Name']), checkedOutBy: String(r['CheckedOutBy']),
        quantity: int32(r['Quantity'], 'Quantity'), jobNumber: textOrNull(r['JobNumber']), checkedInAt: textOrNull(r['CheckedInAt']),
        reconciledAt: textOrNull(r['ReconciledAt']), isLost: flag(r['IsLost']),
    };
}

/** The kit in a log line. */
export const kitLabel = (out: KitOut): string => out.kitName ?? String(out.kitItemId);

export const uncounted = (db: Db, kitCheckoutId: number): Allocation[] =>
    all(db, `SELECT "Id", "ConsumableItemId", "AllocatedQuantity" FROM "KitConsumableAllocations" WHERE "KitCheckoutId" = ? AND "ReconciledAt" IS NULL
        ORDER BY "Id"`, int(kitCheckoutId))
        .map((r) => ({ id: int32(r['Id'], 'Id'), itemId: int32(r['ConsumableItemId'], 'ConsumableItemId'), allocated: int32(r['AllocatedQuantity'], 'AllocatedQuantity') }));

/** Pieces that went out with a kit and were not used come back, also into an item that has become a reusable one since. */
function putBack(change: StockChange, out: KitOut, itemId: number, quantity: number): void {
    const item = itemById(change.db, itemId);
    if (item === null || item.type === KIT) return;
    if (item.quantity + quantity > INT_MAX) throw new Refused(change.t('Quantity must be at most {0}.', INT_MAX));
    setQuantity(change, item, item.quantity + quantity);
    // Older versions did not store the client of what went out, then it is missing here as well
    const wentOut = get(change.db, `SELECT "ClientId", "UsedBy" FROM "StockMovements" WHERE "InventoryItemId" = ? AND "KitCheckoutId" = ?
        ORDER BY "Timestamp" DESC, "Id" LIMIT 1`, int(itemId), int(out.id));
    addMovement(change, item, {
        type: 'Restock', quantity, notes: 'Kit reconcile: unused consumable returned', jobNumber: out.jobNumber,
        clientId: intOrNull(wentOut?.['ClientId'] ?? null, 'ClientId'), usedBy: textOrNull(wentOut?.['UsedBy'] ?? null), kitCheckoutId: wentOut === undefined ? null : out.id,
    });
    change.event('item.restocked', { item: { id: item.id, name: item.name }, actor: change.actor.username, quantity });
}

/** Counts a kit: a number is held between 0 and what went out, and a consumable without one was used up. */
export function count(change: StockChange, out: KitOut, usage: readonly Usage[]): void {
    const used = new Map(usage.map((u) => [u.consumableItemId, u.usedQuantity]));
    for (const line of uncounted(change.db, out.id)) {
        const spent = Math.min(line.allocated, Math.max(0, used.get(line.itemId) ?? line.allocated));
        run(change.db, 'UPDATE "KitConsumableAllocations" SET "UsedQuantity" = ?, "ReconciledAt" = ? WHERE "Id" = ?', int(spent), change.at, int(line.id));
        if (spent < line.allocated) putBack(change, out, line.itemId, line.allocated - spent);
    }
    run(change.db, 'UPDATE "KitCheckouts" SET "NeedsReconciliation" = 0, "ReconciledAt" = ? WHERE "Id" = ?', change.at, int(out.id));
    change.log('KitReconcile', out.kitItemId, `Reconciled consumables for kit '${kitLabel(out)}' (checked out by '${out.checkedOutBy}')`);
}

/** Counts a kit that came back before. Only once, and never a lost kit, which keeps its consumables. */
export function reconcileKit(change: StockChange, kitCheckoutId: number, usage: readonly Usage[]): void {
    const out = kitOutOr(change, kitCheckoutId);
    if (out.isLost) throw new Refused(change.t('This kit was marked lost and cannot be reconciled.'));
    if (out.checkedInAt === null) throw new Refused(change.t('This kit is not checked in yet. Check it in before reconciling.'));
    if (out.reconciledAt !== null) throw new Refused(change.t('This kit is already reconciled.'));
    count(change, out, usage);
}

/** Whether kits are counted when they come back: the module and its setting. */
export const countsKits = (db: Db): boolean => isOn(db, 'kits') && read(db, kits.form.reconcileEnabled);

/**
 * Whether a kit that comes back without a count is set aside for one. The list of those kits is a report, so while the
 * reports are off nobody could count it later: what went out then counts as used.
 */
export const setsKitsAside = (db: Db): boolean => countsKits(db) && isOn(db, 'reports');

/** What the check-in window asks for: whether kits are counted, what the number means (as it is stored), and the consumables to count. */
export function countRequest(db: Db, kitCheckoutId: number): Json {
    if (!countsKits(db)) return { enabled: false, mode: kits.form.mode.default, lines: [] };
    const lines = uncounted(db, kitCheckoutId).map(({ itemId, allocated }) => lineJson({ itemId, itemName: itemName(db, itemId), allocated }));
    return { enabled: true, mode: readStored(db, kits.form.mode) ?? kits.form.mode.default, lines };
}

const itemName = (db: Db, id: number): string => textOrNull(get(db, 'SELECT "Name" FROM "InventoryItems" WHERE "Id" = ?', int(id))?.['Name'] ?? null) ?? String(id);

const lineJson = (line: PendingReconciliation['lines'][number]): Json =>
    ({ consumableItemId: line.itemId, name: line.itemName, allocatedQuantity: line.allocated });

/** A kit that waits for its count, as the API writes it. */
export const pendingJson = (kit: PendingReconciliation): Json => ({
    kitCheckoutId: kit.kitCheckoutId, kitItemId: kit.kitItemId, kitName: kit.kitName, checkedOutBy: kit.checkedOutBy,
    checkedOutAt: apiDate(kit.checkedOutAt), checkedInAt: apiDate(kit.checkedInAt), lines: kit.lines.map(lineJson),
});
