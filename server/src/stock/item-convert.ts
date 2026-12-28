// A consumable item made reusable and back (#65 step 10i), with the rules of the .NET app's InventoryService: not a kit, and
// not while pieces are out, lost or in maintenance, because a consumable has no counters for them, nor serial numbers (#10), and not
// while a prepared order (#454) has some of it, as they would come back as something else.
import { int, run } from '../db/db.ts';
import { Refused, type StockChange } from './change.ts';
import { CONSUMABLE, KIT, REUSABLE } from './items.ts';
import { checkedOutOf } from './machines.ts';
import { consumableIn } from './order-lines.ts';
import { itemOr, itemPayload } from './records.ts';
import { pieceCounts } from './units.ts';

/** Turns the item into the other kind, which is the answer. UpdatedAt stays, as in the .NET app. */
export function convertItem(change: StockChange, id: number): 'Consumable' | 'Reusable' {
    const { t } = change;
    const tn = (count: number, one: string, many: string): string => t(count === 1 ? one : many, count);
    const item = itemOr(change, id);
    if (item.type === KIT) throw new Refused(t('Kits cannot be converted to another item type.'));
    // The counters of a consumable are read as 0
    const { out, inCheck, installed, orders } = checkedOutOf(change.db, item), order = orders[0] ?? consumableIn(change.db, id)[0]?.order.id;
    if (out > 0) throw new Refused(tn(out, 'Cannot convert: {0} unit is currently checked out.', 'Cannot convert: {0} units are currently checked out.'));
    if (inCheck > 0) throw new Refused(tn(inCheck, 'Cannot convert: {0} unit is in check.', 'Cannot convert: {0} units are in check.'));
    if (order !== undefined) throw new Refused(t('Cannot convert: prepared order {0} has pieces of it. Put them back first.', order));
    if (installed > 0)
        throw new Refused(tn(installed, 'Cannot convert: {0} piece is installed in a machine.', 'Cannot convert: {0} pieces are installed in machines.'));
    if (item.lost > 0) throw new Refused(tn(item.lost, 'Cannot convert: {0} unit is marked as lost.', 'Cannot convert: {0} units are marked as lost.'));
    if (item.maintenance > 0)
        throw new Refused(tn(item.maintenance, 'Cannot convert: {0} unit is in maintenance.', 'Cannot convert: {0} units are in maintenance.'));
    // Only on the way to a consumable: pieces an older release left on one could not be removed there
    const pieces = pieceCounts(change.db, item)?.active ?? 0;
    if (pieces > 0)
        throw new Refused(tn(pieces, 'Cannot convert: {0} piece has a serial number. Remove the serial numbers first.', 'Cannot convert: {0} pieces have a serial number. Remove the serial numbers first.'));
    const [from, to] = item.type === REUSABLE ? (['Reusable', 'Consumable'] as const) : (['Consumable', 'Reusable'] as const);
    // Older versions allowed converting while maintenance was open, so that count comes from the visits
    run(change.db, `UPDATE "InventoryItems" SET "ItemType" = ?2, "CheckedOutCount" = 0, "LostCount" = 0, "OutForMaintenanceCount" =
        (SELECT coalesce(sum("Quantity"), 0) FROM "MaintenanceVisits" WHERE "InventoryItemId" = ?1 AND "ReturnedAt" IS NULL) WHERE "Id" = ?1`,
    int(id), int(to === 'Reusable' ? REUSABLE : CONSUMABLE));
    change.log('TypeConverted', id, `Converted '${item.name}' from ${from} to ${to}`);
    change.event('item.updated', { item: itemPayload(item), actor: change.actor.username });
    return to;
}
