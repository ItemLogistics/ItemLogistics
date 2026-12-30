// An item deleted (#65 step 10i), with the rules of the .NET app's InventoryService. Foreign keys are off on Node's
// connections (db/sqlite.ts), so every row that hangs on the item is deleted here by hand; stock-item-delete.test.ts follows
// the references of the database and fails when a table is missing in ITEM_TABLES.
import { get, int, run } from '../db/db.ts';
import { Refused, type StockChange } from './change.ts';
import { refuseFilled } from './install.ts';
import { KIT } from './items.ts';
import { checkedOutOf, overAtHome } from './machines.ts';
import { consumableIn } from './order-lines.ts';
import { endAnswer } from './record-rows.ts';
import { itemOr, itemPayload } from './records.ts';
import { unitsOf } from './units.ts';

const ITS_CHECKOUTS = 'SELECT "Id" FROM "KitCheckouts" WHERE "KitItemId" = ?1';

/**
 * The tables whose rows go with an item, and which rows (?1 is the item), in the order they are deleted. Not Seals (#460): a seal number is used once,
 * also when its case is gone, as the old seal can still be on it (db/v0007-seals.ts).
 */
export const ITEM_TABLES: Readonly<Record<string, string>> = {
    // A row that names the item only as the consumable of another kit's checkout stays with that checkout
    KitConsumableAllocations: `"KitCheckoutId" IN (${ITS_CHECKOUTS})`,
    KitCheckouts: '"KitItemId" = ?1',
    KitComponents: '"KitItemId" = ?1 OR "ComponentItemId" = ?1',
    PreparedRecords: '"CheckoutRecordId" IN (SELECT "Id" FROM "CheckoutRecords" WHERE "InventoryItemId" = ?1)',
    CheckRecords: '"CheckoutRecordId" IN (SELECT "Id" FROM "CheckoutRecords" WHERE "InventoryItemId" = ?1)',
    CheckoutRecords: '"InventoryItemId" = ?1',
    DeviceSoftware: '"UnitId" IN (SELECT "Id" FROM "ItemUnits" WHERE "InventoryItemId" = ?1)',
    ItemUnits: '"InventoryItemId" = ?1',
    InventoryItemTags: '"InventoryItemId" = ?1',
    ItemCosts: '"InventoryItemId" = ?1',
    MaintenanceSchedules: '"InventoryItemId" = ?1',
    MaintenanceVisits: '"InventoryItemId" = ?1',
    SafetyDataSheets: '"InventoryItemId" = ?1',
    StockMovements: '"InventoryItemId" = ?1',
    PreparedConsumables: '"InventoryItemId" = ?1',
};

/**
 * Deletes an item with everything that hangs on it. A kit that is out is refused: its members would stay checked out with no
 * way to return them. An item with pieces out is refused too, as their checkouts would go with it, and one with parts in
 * a piece of it (#11), or with pieces in an open prepared order (#454). The records of a kit's
 * members stay, as some may still be lost and the members' counters include them.
 */
export function deleteItem(change: StockChange, id: number): void {
    const { db } = change;
    const item = itemOr(change, id);
    if (item.type === KIT && get(db, 'SELECT "Id" FROM "KitCheckouts" WHERE "KitItemId" = ? AND "CheckedInAt" IS NULL AND "IsLost" = 0 -- any order', int(id)) !== undefined)
        throw new Refused(change.t('This kit is currently checked out. Check it in before deleting.'));
    const { out, inCheck, installed, orders } = checkedOutOf(db, item), order = orders[0] ?? consumableIn(db, id)[0]?.order.id;
    if (out === 1) throw new Refused(change.t('This item cannot be deleted: {0} piece is checked out. Check it in first.', out));
    if (out > 1) throw new Refused(change.t('This item cannot be deleted: {0} pieces are checked out. Check them in first.', out));
    if (inCheck === 1) throw new Refused(change.t('This item cannot be deleted: {0} piece is in check. Release it first.', inCheck));
    if (inCheck > 1) throw new Refused(change.t('This item cannot be deleted: {0} pieces are in check. Release them first.', inCheck));
    if (order !== undefined) throw new Refused(change.t('This item cannot be deleted: prepared order {0} has pieces of it. Put them back first.', order));
    if (installed === 1) throw new Refused(change.t('This item cannot be deleted: {0} piece is installed in a machine. Take it out first.', installed));
    if (installed > 1) throw new Refused(change.t('This item cannot be deleted: {0} pieces are installed in machines. Take them out first.', installed));
    for (const piece of unitsOf(db, id)) refuseFilled(change, { kind: 'own', id: piece.id });
    run(db, `UPDATE "CheckoutRecords" SET "KitCheckoutId" = NULL WHERE "KitCheckoutId" IN (${ITS_CHECKOUTS})`, int(id));
    // That another machine was at home in one of its pieces is forgotten with it: an answer that is over by that says so itself from now on
    const over = get(db, `SELECT 1 FROM "CheckoutRecords" WHERE "InstalledInUnitId" IN (SELECT "Id" FROM "ItemUnits" WHERE "InventoryItemId" = ?)`, int(id)) === undefined ? new Set<number>() : overAtHome(db);
    // What was once installed in one of its pieces keeps the text of it
    run(db, `UPDATE "CheckoutRecords" SET "InstalledInUnitId" = NULL WHERE "InstalledInUnitId" IN (SELECT "Id" FROM "ItemUnits" WHERE "InventoryItemId" = ?)
        AND "InventoryItemId" <> ?`, int(id), int(id));
    for (const [table, rows] of Object.entries(ITEM_TABLES)) run(db, `DELETE FROM "${table}" WHERE ${rows}`, int(id));
    run(db, 'DELETE FROM "InventoryItems" WHERE "Id" = ?', int(id));
    if (over.size > 0) {
        const still = overAtHome(db);
        for (const record of over) if (!still.has(record)) endAnswer(change, record);
    }
    change.log('Deleted', id, `Deleted item '${item.name}'`);
    change.event('item.deleted', { item: itemPayload(item), actor: change.actor.username });
}
