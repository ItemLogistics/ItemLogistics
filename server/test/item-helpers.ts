// Items made, edited, deleted and converted (src/stock/item-*.ts, #65 step 10i) on a database file of this release: the
// fields of the two forms with their defaults, the whole database as text, and its foreign keys, which Node's own
// connections do not check.
import assert from 'node:assert/strict';
import { isBehindIndex, isDerived } from '../src/db/search-names.ts';
import { CONSUMABLE, REUSABLE } from '../src/stock/items.ts';
import type { ItemEdit, NewItem } from '../src/stock/item-write.ts';
import { ITEM_NUMBER } from '../src/stock/numbers.ts';
import { setting } from './step7-helpers.ts';
import { rows, stock } from './stock-helpers.ts';
import { add, type Cells } from './stock-read-helpers.ts';

export const newItem = (more: Partial<NewItem> = {}): NewItem => ({
    name: 'Drill', quantity: 1, minimum: 0, type: REUSABLE, sku: null, location: null, locationRequired: false, categoryId: null, metadataId: null,
    expiry: null, scanWarning: null, description: null, tags: [], allowPartial: false, templateId: null, ...more,
});

export const itemEdit = (more: Partial<ItemEdit> = {}): ItemEdit => ({
    name: 'Renamed', quantity: 1, openingQuantity: null, minimum: 0, sku: null, location: null, openingLocation: null, locationRequired: null,
    categoryId: null, selectedMetadataId: null, expiry: null, scanWarning: null, description: null, tags: [], allowPartial: false, templateId: null, ...more,
});

export function items(t: { after(fn: () => void): void }) {
    const s = stock(t);
    const lastId = (table: string): number => Number(rows(s.file, `SELECT max(Id) AS n FROM ${table}`)[0]!['n']);
    const insert = (table: string, row: Cells): number => {
        add(s.file, table, row);
        return lastId(table);
    };
    return {
        ...s, insert, lastId,
        category: (name: string, locationRequired = false): number => insert('Categories', { Name: name, LocationRequired: locationRequired ? 1 : 0 }),
        product: (): number => insert('ProductMetadata', { Barcode: '4006381333931', Source: 'test', Name: 'Pen', FetchedAt: '2026-01-01 00:00:00' }),
        /** A template for SKUs, with the module on. */
        template: (prefix: string, next = 1, digits = 1, kind = ITEM_NUMBER): number => {
            setting(s.file, 'module.numbers.enabled', 'true');
            return insert('NumberTemplates', { Kind: kind, Prefix: prefix, NextNumber: next, Digits: digits });
        },
        next: (): unknown[] => rows(s.file, 'SELECT NextNumber FROM NumberTemplates ORDER BY Id').map((r) => r['NextNumber']),
        names: (table: string): unknown[] => rows(s.file, `SELECT Name FROM ${table} ORDER BY Id`).map((r) => r['Name']),
        tagsOf: (id: number): unknown[] => rows(s.file, `SELECT t.Name FROM InventoryItemTags it JOIN Tags t ON t.Id = it.TagId
            WHERE it.InventoryItemId = ? ORDER BY t.Id`, id).map((r) => r['Name']),
        /** Every table with every row, but for the index of the search. */
        whole: (): string => JSON.stringify(rows(s.file, "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
            .filter(({ name }) => !isDerived(String(name)) && !isBehindIndex(String(name))).map(({ name }) => [name, rows(s.file, `SELECT * FROM "${String(name)}" ORDER BY rowid`)])),
        /** No row points at one that is gone, and the counters are those of the records. */
        sound: (): void => assert.deepEqual([rows(s.file, 'PRAGMA foreign_key_check'), s.differences()], [[], []]),
    };
}

export { add, CONSUMABLE, REUSABLE, rows };
