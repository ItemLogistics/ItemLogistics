// What is set aside in a prepared order (#454, orders.ts) leaves it: put back, handed over, or all of it at once when the order is cancelled. Each
// booking reads the order again in its own transaction and names lines (order-lines.ts), never records, and one whose lines are no longer there is
// refused as a whole: the page shows the order again then.
//
// A handed over piece is an ordinary checkout from then on. Its record in the order ends and the checkout begins at the same moment, so which
// piece it can be stays known (unit-places.ts). Whether it is on the shelf is not asked: it is in the order, whatever a kit or maintenance took by
// count since. A consumable left the stock when it was set aside, so only now it counts as used, and the stock stays as it is.
import { int, run } from '../db/db.ts';
import { Refused, type StockChange } from './change.ts';
import { intoCheck } from './check.ts';
import { isCheckPlace, storedOrder } from './check-places.ts';
import { INT_MAX, setQuantity, useUp } from './consume.ts';
import type { RecordRow, RecordUnit } from './dto.ts';
import { takeFrom, type Group } from './groups.ts';
import { placeOr, setUnitPlace, type Place } from './item-location.ts';
import { CONSUMABLE } from './items.ts';
import { groupsIn, lineKey, setAsideIn, type OrderLine } from './order-lines.ts';
import { log, openOrder, ORDER_LOG, type Outcome, type PreparedOrder } from './orders.ts';
import { atLeastOne, closeRecords, itemOr, itemPayload, lend } from './records.ts';
import { once } from './scan-requests.ts';
import { serviceFor } from './services.ts';
import { itemText } from './units.ts';

/** One line of an order, or a part of it. */
export type Named = Pick<OrderLine, 'itemId' | 'unitId' | 'quantity'>;
/** An order after a booking; outcome: how it ended, null while it is open. */
export type Booked = { readonly id: number; readonly outcome: Outcome | null };

const changed = ({ t }: StockChange): Refused => new Refused(t('The prepared order was changed meanwhile. Look at it again.'));

/** What the lines of a request name, each of them once, in the order of the lines of the order; refused when one is not there, or not as much of it. */
function named(change: StockChange, there: readonly OrderLine[], lines: readonly Named[]): { readonly line: OrderLine; readonly quantity: number }[] {
    const wanted = new Map<string, number>();
    for (const line of lines) {
        atLeastOne(change, line.quantity);
        wanted.set(lineKey(line), (wanted.get(lineKey(line)) ?? 0) + line.quantity);
    }
    const found = there.flatMap((line) => {
        const quantity = wanted.get(lineKey(line));
        return quantity === undefined ? [] : [{ line, quantity }];
    });
    if (found.length !== wanted.size || found.some(({ line, quantity }) => quantity > line.quantity)) throw changed(change);
    return found;
}

/** An order whose lines are booked: what is in it, and its records. */
interface Contents { readonly order: PreparedOrder; readonly groups: ReadonlyMap<string, Group> }
const contentsOf = (change: StockChange, order: PreparedOrder): Contents =>
    ({ order, groups: groupsIn(change.db, { id: order.id, name: order.forName, location: order.location?.name ?? null }) });

/** Pieces of a line are no longer set aside; the answer is their records, the piece these name, and what they are called. */
function leave(change: StockChange, { groups }: Contents, line: OrderLine, quantity: number): { readonly records: RecordRow[]; readonly unit: RecordUnit | null; readonly what: string } {
    const item = itemOr(change, line.itemId), records = takeFrom(change, item, groups.get(lineKey(line))!, quantity, null), closed = closeRecords(change, item, records, null);
    return { records, unit: closed.unit, what: itemText(item, closed) };
}

const logBack = (change: StockChange, { id }: PreparedOrder, itemId: number, quantity: number, what: string): void =>
    change.log(ORDER_LOG.back, itemId, `${quantity}x '${what}' put back from '${storedOrder(id)}'`);
const logHanded = (change: StockChange, { id }: PreparedOrder, itemId: number, quantity: number, what: string): void =>
    change.log(ORDER_LOG.handed, itemId, `${quantity}x '${what}' handed over from '${storedOrder(id)}'`);

/** Pieces of a consumable are in the stock again. One that was made reusable since gets them too, as they are there. */
function restored(change: StockChange, order: PreparedOrder, line: OrderLine, quantity: number): void {
    const item = itemOr(change, line.itemId), left = item.quantity + quantity;
    if (left > INT_MAX) throw new Refused(change.t('Quantity must be at most {0}.', INT_MAX));
    setQuantity(change, item, left);
    logBack(change, order, item.id, quantity, item.name);
    change.event('item.updated', { item: itemPayload(item, left), actor: change.actor.username });
}

/** Lines, or parts of them, go back to where they belong; the order stays open, also when nothing is left in it, and is no longer ready. */
export function putBack(change: StockChange, orderId: number, requestId: string | null, lines: readonly Named[]): Booked {
    return once(change, requestId, `back ${orderId}`, () => {
        const { db, t } = change, order = openOrder(change, orderId);
        if (lines.length === 0) throw new Refused(t('Nothing is chosen to put back.'));
        const contents = contentsOf(change, order);
        for (const { line, quantity } of named(change, setAsideIn(db, order.id), lines)) {
            if (line.consumable) {
                restored(change, order, line, quantity);
                run(db, 'UPDATE "PreparedConsumables" SET "Quantity" = "Quantity" - ? WHERE "OrderId" = ? AND "InventoryItemId" = ?', int(quantity), int(order.id), int(line.itemId));
                run(db, 'DELETE FROM "PreparedConsumables" WHERE "OrderId" = ? AND "InventoryItemId" = ? AND "Quantity" = 0 AND "HandedOver" = 0', int(order.id), int(line.itemId));
                continue;
            }
            const { records, what } = leave(change, contents, line, quantity);
            for (const { id } of records) run(db, 'DELETE FROM "PreparedRecords" WHERE "CheckoutRecordId" = ?', int(id));
            logBack(change, order, line.itemId, quantity, what);
        }
        if (order.readyAt !== null) run(db, 'UPDATE "PreparedOrders" SET "ReadyAt" = NULL, "ReadyBy" = NULL WHERE "Id" = ?', int(order.id));
        return { id: order.id, outcome: null };
    });
}

/**
 * The order is over, for good. If a part was handed over before a cancellation, it ends as handed over too: somebody has that part.
 */
function end(change: StockChange, { id, handedOverAt }: PreparedOrder, isCancelled: boolean): Booked {
    const isPart = isCancelled && handedOverAt !== null, outcome: Outcome = isCancelled && !isPart ? 'Cancelled' : 'HandedOver';
    run(change.db, 'UPDATE "PreparedOrders" SET "EndedAt" = ?, "EndedBy" = ?, "Outcome" = ? WHERE "Id" = ?', change.at, change.actor.username, outcome, int(id));
    log(change, ORDER_LOG.ended, id, `'${storedOrder(id)}' ${isPart ? 'finished' : isCancelled ? 'cancelled' : 'handed over'}`);
    return { id, outcome };
}

export interface HandOver {
    readonly requestId: string | null;
    readonly lines: readonly Named[];
    /** Who gets it and for which job, as the page showed them */
    readonly clientId: number | null;
    readonly forName: string | null;
    readonly jobNumber: string | null;
    /** What was agreed with the client that the checkouts of this hand over belong to (#461). The order knows nothing of it, and one that does not fit counts as none. */
    readonly serviceId?: number | null;
}

/** Lines of an order, or parts of them, go to who it is for. With nothing left in it the order ends. */
export function handOver(change: StockChange, orderId: number, { requestId, lines, clientId, forName, jobNumber, serviceId: wanted }: HandOver): Booked {
    return once(change, requestId, `hand over ${orderId}`, () => {
        const { db, t } = change, order = openOrder(change, orderId), { client, goneClient, forName: name, jobNumber: job } = order;
        if (lines.length === 0) throw new Refused(t('Nothing is chosen to hand over.'));
        if (clientId !== (client?.id ?? null) || forName !== name || (jobNumber ?? '') !== (job ?? '')) throw changed(change);
        const contents = contentsOf(change, order), all = named(change, setAsideIn(db, order.id), lines), serviceId = serviceFor(change, client?.id ?? null, wanted);
        if (order.handedOverAt === null) run(db, 'UPDATE "PreparedOrders" SET "HandedOverAt" = ? WHERE "Id" = ?', change.at, int(order.id));
        // The movement keeps the Id of a deleted client, as those from before the deletion do
        const user = client !== null ? { id: client.id, displayName: client.name } : goneClient !== null ? { id: goneClient, displayName: null } : null;
        for (const { line, quantity } of all) {
            if (line.consumable) {
                const item = itemOr(change, line.itemId);
                if (item.type !== CONSUMABLE) throw new Refused(t('{0} is no longer a consumable. Put it back and set it aside again.', item.name));
                run(db, 'UPDATE "PreparedConsumables" SET "Quantity" = "Quantity" - ?1, "HandedOver" = "HandedOver" + ?1 WHERE "OrderId" = ?2 AND "InventoryItemId" = ?3', int(quantity), int(order.id), int(item.id));
                logHanded(change, order, item.id, quantity, item.name);
                useUp(change, item, item.quantity, { quantity, notes: null, job, client: user, usedBy: name });
                continue;
            }
            const { records, unit, what } = leave(change, contents, line, quantity);
            for (const { id } of records) run(db, 'UPDATE "PreparedRecords" SET "HandedOverAt" = ? WHERE "CheckoutRecordId" = ?', change.at, int(id));
            logHanded(change, order, line.itemId, quantity, what);
            lend(change, itemOr(change, line.itemId), { quantity, unit, notes: null, clientId: client?.id ?? null, name, job, serviceId });
        }
        return setAsideIn(db, order.id).length === 0 ? end(change, order, false) : { id: order.id, outcome: null };
    });
}

export interface Cancel {
    readonly requestId: string | null;
    /** Everything in the order, as the page showed it */
    readonly lines: readonly Named[];
    /** Where what comes back goes: numbered pieces have their place there from now on, and a check place gets every reusable piece; null: where it belongs */
    readonly locationId: number | null;
}

/** One line goes back as the order ends. place: what Cancel says. */
function goBack(change: StockChange, contents: Contents, line: OrderLine, place: Place | null, isCheck: boolean): void {
    if (line.consumable) return restored(change, contents.order, line, line.quantity);
    const { unit, what } = leave(change, contents, line, line.quantity);
    logBack(change, contents.order, line.itemId, line.quantity, what);
    if (place === null) return;
    if (isCheck) intoCheck(change, itemOr(change, line.itemId), { records: [], mark: null, machine: null, quantity: line.quantity, unit }, place);
    else if (line.unitId !== null) setUnitPlace(change, line.itemId, line.unitId, place.id);
}

/**
 * Everything in the order goes back, and it ends. Its rows stay, so it still says what was in it.
 */
export function cancelOrder(change: StockChange, orderId: number, { requestId, lines, locationId }: Cancel): Booked {
    return once(change, requestId, `cancel ${orderId}`, () => {
        const { db } = change, order = openOrder(change, orderId), there = setAsideIn(db, order.id), all = named(change, there, lines);
        if (all.length !== there.length || all.some(({ line, quantity }) => quantity !== line.quantity)) throw changed(change);
        const place = locationId === null ? null : placeOr(change, locationId), isCheck = place !== null && isCheckPlace(db, place.id), contents = contentsOf(change, order);
        for (const { line } of all) goBack(change, contents, line, place, isCheck);
        return end(change, order, true);
    });
}
