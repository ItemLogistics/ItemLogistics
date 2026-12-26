// Rows for the tests of the stock reads (stock-status, stock-list, stock-numbers, stock-read-routes, clients-read), written
// straight into a database file of this release.
import { CONSUMABLE, KIT, REUSABLE } from '../src/stock/items.ts';
import { serialKey } from '../src/stock/units.ts';
import type { At } from './any-db.ts';
import { write } from './signin-helpers.ts';
import { rows } from './step7-helpers.ts';

export { CONSUMABLE, KIT, REUSABLE };
export type Value = string | number | null;
export type Cells = Record<string, Value>;
export const AT = '2026-01-05 08:00:00';

/** Adds a row. */
export function add(file: At, table: string, row: Cells): void {
    const names = Object.keys(row);
    write(file, [`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, ...Object.values(row)]);
}

export const addItem = (file: At, id: number, type: number, row: Cells = {}): void => add(file, 'InventoryItems', {
    Id: id, Name: `item ${id}`, Quantity: 1, LocationRequired: 0, MinimumQuantity: 0, IsPublic: 0, IsMetadataMatched: 0,
    CreatedAt: AT, UpdatedAt: AT, CreatedByUserId: 1, ItemType: type, ...row,
});

export const addPart = (file: At, kit: number, item: number, perKit: number): void =>
    add(file, 'KitComponents', { KitItemId: kit, ComponentItemId: item, Quantity: perKit });

export const addRecord = (file: At, id: number, item: number, row: Cells = {}): void =>
    add(file, 'CheckoutRecords', { Id: id, InventoryItemId: item, CheckedOutBy: 'Sam', Quantity: 1, CheckedOutAt: AT, IsLost: 0, ...row });

export const addClient = (file: At, id: number, first: string, last: string | null, row: Cells = {}): void =>
    add(file, 'Clients', { Id: id, FirstName: first, LastName: last, CreatedAt: AT, UpdatedAt: AT, ...row });

/** A tag, given to some items. */
export function addTag(file: At, id: number, name: string, ...items: number[]): void {
    add(file, 'Tags', { Id: id, Name: name });
    for (const item of items) add(file, 'InventoryItemTags', { InventoryItemId: item, TagId: id });
}

/** A numbered piece of an item; its Id. */
export function addUnit(file: At, item: number, serial: string, row: Cells = {}): number {
    add(file, 'ItemUnits', { InventoryItemId: item, SerialNumber: serial, SerialKey: serialKey(serial), CreatedAt: AT, ...row });
    return Number(rows(file, 'SELECT max(Id) AS n FROM ItemUnits')[0]!['n']);
}
