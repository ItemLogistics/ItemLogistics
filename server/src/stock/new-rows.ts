// The rows of new items (item-write.ts insertNew): those of one item, or of thousands from an import. They are kept until writeRows, so
// that PostgreSQL gets many of them with one statement (db/db.ts insertMany).
import { insertMany, int, takeIds, type Value } from '../db/db.ts';
import type { StockChange } from './change.ts';
import { serialKey } from './units.ts';

const ITEM = ['Id', 'Name', 'Quantity', 'Description', 'Location', 'LocationRequired', 'SKU', 'MinimumQuantity', 'ScanWarning', 'ExpiryDate', 'CategoryId', 'IsPublic',
    'IsMetadataMatched', 'SelectedMetadataId', 'CreatedAt', 'UpdatedAt', 'CreatedByUserId', 'ItemType', 'AllowPartial', 'CheckedOutCount', 'LostCount', 'OutForMaintenanceCount'] as const;
const TAG = ['InventoryItemId', 'TagId'], UNIT = ['InventoryItemId', 'SerialNumber', 'SerialKey', 'CreatedAt'];
const LINE = ['UserId', 'Username', 'Action', 'EntityType', 'EntityId', 'Details', 'Timestamp'];
/** The columns of an item but its Id, which add gives. */
export type ItemRow = Readonly<Record<Exclude<typeof ITEM[number], 'Id'>, Value>>;

export class NewRows {
    private readonly count: number;
    private next: number | null = null;
    private readonly begun = new Set<Value[][]>();
    readonly items: Value[][] = [];
    readonly tags: Value[][] = [];
    readonly units: Value[][] = [];
    readonly lines: Value[][] = [];
    /** Whether a row went into a table for the first time since writeRows. */
    isFirst = false;

    /** count: how many items there are at most. */
    constructor(count: number) {
        this.count = count;
    }

    private add(rows: Value[][], row: Value[]): void {
        rows.push(row);
        if (this.begun.has(rows)) return;
        this.begun.add(rows);
        this.isFirst = true;
    }

    /** The Id of the item. */
    item(change: StockChange, row: ItemRow): number {
        this.next ??= takeIds(change.db, 'InventoryItems', this.count);
        const id = this.next++;
        this.add(this.items, ITEM.map((column) => (column === 'Id' ? int(id) : row[column])));
        return id;
    }
    tag(itemId: number, tagId: number): void {
        this.add(this.tags, [int(itemId), int(tagId)]);
    }
    /** A piece with a number that is good, as insertUnit (unit-edit.ts) adds one. */
    unit(change: StockChange, itemId: number, serial: string): void {
        this.add(this.units, [int(itemId), serial, serialKey(serial), change.at]);
    }
    /** A line of the activity log, as change.log writes one. */
    line({ actor, at }: StockChange, action: string, itemId: number, details: string): void {
        this.add(this.lines, [actor.id === null ? null : int(actor.id), actor.username, action, 'InventoryItem', int(itemId), details, at]);
    }
}

/** Writes the rows, an item before what belongs to it. */
export function writeRows(change: StockChange, rows: NewRows): void {
    const { db } = change;
    insertMany(db, 'InventoryItems', ITEM, rows.items.splice(0));
    insertMany(db, 'InventoryItemTags', TAG, rows.tags.splice(0));
    insertMany(db, 'ActivityLogs', LINE, rows.lines.splice(0));
    insertMany(db, 'ItemUnits', UNIT, rows.units.splice(0));
    rows.isFirst = false;
}
