// The two stock changes of the Public API (#65 step 10a), answered as the .NET handlers answered them (PublicApi.cs before
// 10a; tests/contract/writes/v1.mjs). The key was checked (check.ts); then, the first that fails is the answer:
//   the body            400 INVALID_REQUEST: null, no JSON (a quantity that is no whole number too), another content type
//   quantity below 1    400 INVALID_QUANTITY
//   notes above 500     400 INVALID_REQUEST; blank notes are none, others are trimmed
//   the item            404 ITEM_NOT_FOUND, 409 NOT_CONSUMABLE
//   the booking         409 INSUFFICIENT_QUANTITY with requested and available, 409 CONFLICT for any other refusal
//   not in time         503 DATABASE_BUSY, nothing booked: the database stayed busy, or held back for a restore, to the deadline
// The item is read and changed in one transaction, so previousQuantity is exact. The change is logged as api:<name of the
// key>, without an account. English only, like all of /api/v1.
import type { Context } from 'hono';
import { whoKey } from '../../audit/who.ts';
import { ok } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { isBlank, trimNet } from '../../lib/dotnet-case.ts';
import { bookingTime } from '../../lib/guard.ts';
import { isJsonNull, isJsonType, mediaType, readBody, utf8Body } from '../../lib/json-body.ts';
import { errorText } from '../../log.ts';
import { isBusy, type Log } from '../../signin/store.ts';
import { bookStock, NotEnough, Refused } from '../../stock/change.ts';
import { consume, restock } from '../../stock/consume.ts';
import { itemById } from '../../stock/item-row.ts';
import { CONSUMABLE, isLowStock, type ItemType } from '../../stock/items.ts';
import { apiError, type Key } from './check.ts';

const MAX_NOTES = 500;
const TYPE_NAMES: Readonly<Record<number, string>> = { 1: 'reusable', 2: 'kit' };

const english = (text: string, ...values: unknown[]): string => text.replace(/\{(\d)\}/g, (_, i: string) => String(values[Number(i)]));

export const itemNotFound = (c: Context): Response => apiError(c, 404, 'ITEM_NOT_FOUND', 'No item with that id or SKU exists.');
export const notConsumable = (c: Context, name: string, type: ItemType | number): Response =>
    apiError(c, 409, 'NOT_CONSUMABLE', `'${name}' is a ${TYPE_NAMES[type] ?? String(type)} item. The API only handles consumables.`);

export interface ApiChange {
    readonly change: 'consume' | 'restock';
    readonly id: number;
    readonly key: Key;
    readonly now: () => number;
    readonly log: Log;
}

/** Whether the body can be read as JSON at all: a JSON type, in an encoding that is known. */
function readableType(type: string | undefined): boolean {
    if (!isJsonType(type)) return false;
    try {
        utf8Body(new Uint8Array(), mediaType(type)!.charset);
        return true;
    } catch {
        return false;
    }
}

export async function changeStock(c: Context, db: DbAccess, { change, id, key, now, log }: ApiChange): Promise<Response> {
    const invalid = (message: string): Response => apiError(c, 400, 'INVALID_REQUEST', message);
    if (!readableType(c.req.header('Content-Type'))) return invalid('Content-Type must be application/json.');
    if (await isJsonNull(c)) return invalid('A JSON request body is required.');
    const input = await readBody(c, { quantity: 'int', notes: 'string?' });
    if (typeof input === 'number') return invalid('The request body is not valid JSON. Expected {"quantity": 1, "notes": "optional"}.');
    if (input.quantity <= 0) return apiError(c, 400, 'INVALID_QUANTITY', 'quantity must be a whole number greater than zero.');
    if (input.notes !== null && input.notes.length > MAX_NOTES) return invalid(`notes must be ${MAX_NOTES} characters or fewer.`);
    const booking = { itemId: id, quantity: input.quantity, notes: isBlank(input.notes) ? null : trimNet(input.notes!) };
    try {
        return await bookStock(db, whoKey(key), english, now, (stock) => {
            const item = itemById(stock.db, id);
            if (item === null) return itemNotFound(c);
            if (item.type !== CONSUMABLE) return notConsumable(c, item.name, item.type);
            const { quantity } = (change === 'consume' ? consume : restock)(stock, booking);
            return ok(c, {
                id, name: item.name, sku: item.sku, change, amount: booking.quantity, previousQuantity: item.quantity, quantity,
                isLowStock: isLowStock({ ...item, quantity }, quantity),
            });
        }, { request: bookingTime(c) });
    } catch (error) {
        if (error instanceof NotEnough)
            return apiError(c, 409, 'INSUFFICIENT_QUANTITY', error.message, {}, { requested: error.requested, available: error.available });
        if (error instanceof Refused) return apiError(c, 409, 'CONFLICT', error.message);
        if (!isBusy(error)) throw error;
        log('warn', 'a booking was not made in time', { path: c.req.path, error: errorText(error) });
        return apiError(c, 503, 'DATABASE_BUSY', 'The data is in use right now. Nothing was booked. Try again.');
    }
}
