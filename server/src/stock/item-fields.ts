// Single fields of an item that the Settings page writes (#65 step 11), each in a stock change.
import { get, int, run } from '../db/sqlite.ts';
import { Refused, type StockChange } from './change.ts';
import { flag } from './dto.ts';
import { ensureLocation } from './item-location.ts';
import { itemById } from './item-row.ts';

/** Puts an item into a category, or into none; refused when the category needs a location and the item has none. */
export function setItemCategory(change: StockChange, itemId: number, categoryId: number | null): void {
    const { db, t } = change, item = itemById(db, itemId);
    if (item === null) throw new Refused(t('Item {0} not found.', itemId));
    const row = categoryId === null ? null : get(db, 'SELECT "Name", "LocationRequired" FROM "Categories" WHERE "Id" = ?', int(categoryId));
    if (row === undefined) throw new Refused(t('This category no longer exists. Choose another one.'));
    const category = row === null ? null : { name: String(row['Name']), locationRequired: flag(row['LocationRequired']) };
    ensureLocation(change, { ...item, category }, item.location);
    run(db, 'UPDATE "InventoryItems" SET "CategoryId" = ?, "UpdatedAt" = ? WHERE "Id" = ?', categoryId === null ? null : int(categoryId), change.at, int(itemId));
    change.log('CategoryChanged', itemId, `'${item.name}' category changed from '${item.category?.name ?? 'none'}' to '${category?.name ?? 'none'}'`);
}

/** Gives an item a tag or takes it away. A tag that is gone changes nothing; the activity log has its number then, as before. */
export function setItemTag(change: StockChange, itemId: number, tagId: number, assigned: boolean): void {
    const { db } = change, item = get(db, 'SELECT "Name" FROM "InventoryItems" WHERE "Id" = ?', int(itemId));
    if (item === undefined) throw new Refused(change.t('Item {0} not found.', itemId));
    const tag = get(db, 'SELECT "Name" FROM "Tags" WHERE "Id" = ?', int(tagId));
    if (!assigned) run(db, 'DELETE FROM "InventoryItemTags" WHERE "InventoryItemId" = ? AND "TagId" = ?', int(itemId), int(tagId));
    else if (tag !== undefined) run(db, 'INSERT INTO "InventoryItemTags" ("InventoryItemId", "TagId") VALUES (?, ?) ON CONFLICT DO NOTHING', int(itemId), int(tagId));
    change.log(assigned ? 'TagAdded' : 'TagRemoved', itemId, `'${String(item['Name'])}' tag '${String(tag?.['Name'] ?? tagId)}' ${assigned ? 'added' : 'removed'}`);
}

/** Whether the public page shows an item. No row of the activity log, as before. */
export function setItemPublic(change: StockChange, itemId: number, isPublic: boolean): void {
    if (run(change.db, 'UPDATE "InventoryItems" SET "IsPublic" = ?, "UpdatedAt" = ? WHERE "Id" = ?', int(isPublic ? 1 : 0), change.at, int(itemId)) === 0)
        throw new Refused(change.t('Item {0} not found.', itemId));
}
