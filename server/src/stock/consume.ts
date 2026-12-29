// Use and restock of consumables (#65 step 10), with the rules of the .NET app's CheckoutService. Each writes a line of the
// ledger (StockMovements), which the forecast and the reports read, whether their modules are on or off.
import { int, run } from '../db/db.ts';
import { clientById, jobNumber, jobSuffix } from './borrower.ts';
import { NotEnough, Refused, type StockChange } from './change.ts';
import type { StockItem } from './item-row.ts';
import { CONSUMABLE, int32, isLowStock } from './items.ts';
import { atLeastOne, itemOr, itemPayload } from './records.ts';

export const INT_MAX = 2_147_483_647;

export interface Consume {
    readonly itemId: number;
    readonly quantity: number;
    readonly notes: string | null;
    readonly jobNumber?: string | null;
    readonly clientId?: number | null;
    /** Who used it, when that is not the client's name. */
    readonly usedBy?: string | null;
}

export interface Restock {
    readonly itemId: number;
    readonly quantity: number;
    readonly notes: string | null;
}

/** The item from before the change, and its quantity after it. */
export interface Changed {
    readonly item: StockItem;
    readonly quantity: number;
}

interface Movement {
    readonly type: 'Consume' | 'Restock';
    readonly quantity: number;
    readonly notes: string | null;
    readonly jobNumber: string | null;
    readonly clientId: number | null;
    readonly usedBy: string | null;
    /** The kit checkout it belongs to */
    readonly kitCheckoutId?: number | null;
}

export function setQuantity(change: StockChange, item: StockItem, quantity: number): void {
    run(change.db, 'UPDATE "InventoryItems" SET "Quantity" = ?, "UpdatedAt" = ? WHERE "Id" = ?', int(int32(quantity, 'Quantity')), change.at, int(item.id));
}

export function addMovement(change: StockChange, item: StockItem, m: Movement): void {
    run(change.db, `INSERT INTO "StockMovements" ("InventoryItemId", "ChangeType", "Quantity", "UserId", "Username", "Notes", "Timestamp",
        "JobNumber", "ClientId", "UsedBy", "KitCheckoutId") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, int(item.id), m.type, int(m.quantity),
    change.actor.id === null ? null : int(change.actor.id), change.actor.username, m.notes, change.at, m.jobNumber,
    m.clientId === null ? null : int(m.clientId), m.usedBy, m.kitCheckoutId === undefined || m.kitCheckoutId === null ? null : int(m.kitCheckoutId));
}

/** Says that a use left a consumable at its minimum or below: the push and mail notice, and the event of the webhooks. */
export function tellLowStock(change: StockChange, item: StockItem, quantity: number): void {
    if (!isLowStock({ ...item, quantity }, quantity)) return;
    change.notice('lowstock', { itemId: item.id, item: item.name, available: quantity, minimum: item.minimum });
    change.event('item.lowstock', { item: itemPayload(item, quantity), available: quantity, minimum: item.minimum });
}

/** Pieces of a consumable are used up, for a client or a job if given. */
export function consume(change: StockChange, input: Consume): Changed {
    const { t } = change;
    atLeastOne(change, input.quantity);
    const item = itemOr(change, input.itemId);
    if (item.type !== CONSUMABLE) throw new Refused(t('Use checkout/checkin for reusable items.'));
    if (item.quantity < input.quantity)
        throw new NotEnough(t('Only {0} in stock. Cannot consume {1}.', item.quantity, input.quantity), input.quantity, item.quantity);
    const client = input.clientId === undefined || input.clientId === null ? null : clientById(change.db, input.clientId);
    if (client === null && input.clientId !== undefined && input.clientId !== null) throw new Refused(t('Client not found.'));

    const quantity = item.quantity - input.quantity;
    setQuantity(change, item, quantity);
    useUp(change, item, quantity, { quantity: input.quantity, notes: input.notes, job: jobNumber(input.jobNumber), client, usedBy: input.usedBy ?? client?.displayName ?? null });
    tellLowStock(change, item, quantity);
    return { item, quantity };
}

/** What is used up by whom. */
export interface Use {
    readonly quantity: number;
    readonly notes: string | null;
    readonly job: string | null;
    /** displayName: null for one that is deleted */
    readonly client: { readonly id: number; readonly displayName: string | null } | null;
    readonly usedBy: string | null;
}

/** The booking of a use, of which the stock already knows: left is what it has now. The pieces left it just before (consume), or when they were set aside (order-book.ts). */
export function useUp(change: StockChange, item: StockItem, left: number, { quantity, notes, job, client, usedBy }: Use): void {
    change.log('Consume', item.id, `Consumed ${quantity}x '${item.name}'${client === null || client.displayName === null ? '' : ` for '${client.displayName}'`}${jobSuffix(job)}`
        + (notes === null ? '' : `: ${notes}`));
    addMovement(change, item, { type: 'Consume', quantity, notes, jobNumber: job, clientId: client?.id ?? null, usedBy });
    change.event('item.consumed', { item: itemPayload(item, left), actor: change.actor.username, quantity, notes });
}

/** Pieces of a consumable are added. */
export function restock(change: StockChange, input: Restock): Changed {
    atLeastOne(change, input.quantity);
    const item = itemOr(change, input.itemId);
    if (item.type !== CONSUMABLE)
        throw new Refused(change.t('Restock is only for consumable items. Edit quantity directly for reusable items.'));
    const quantity = item.quantity + input.quantity;
    // The .NET app reads the column as an int; it wrapped around to a negative number here
    if (quantity > INT_MAX) throw new Refused(change.t('Quantity must be at most {0}.', INT_MAX));
    const { notes } = input;
    setQuantity(change, item, quantity);
    change.log('Restock', item.id, `Restocked ${input.quantity}x '${item.name}'${notes === null ? '' : `: ${notes}`}`);
    addMovement(change, item, { type: 'Restock', quantity: input.quantity, notes, jobNumber: null, clientId: null, usedBy: null });
    change.event('item.restocked', { item: itemPayload(item, quantity), actor: change.actor.username, quantity: input.quantity, notes });
    return { item, quantity };
}
