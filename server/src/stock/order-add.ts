// Something is set aside in a prepared order (#454, orders.ts). A reusable piece gets a checkout record in check without a place, which the order
// holds, so it counts as out and nobody else can take it. A consumable leaves the stock, and its row in the order has it; no movement is written,
// as nothing was used yet. Nobody is told by a push or a checkout event, as nobody has it.
//
// Pieces without a number come from the shelf. One with a number comes from there or straight from a check place, which releases it in the same
// booking. If others of its item are out without a number, it may be one of those: then it is asked where it was, as for a machine that gets its
// number (unit-edit.ts), and the same request comes again with the answer. If it is one that is in this order already, that one gets the number.
import { get, insert, int, run } from '../db/db.ts';
import { NotEnough, Question, Refused, type Choice, type StockChange } from './change.ts';
import { marksOf, storedOrder } from './check-places.ts';
import { setQuantity, tellLowStock } from './consume.ts';
import type { RecordRow, RecordUnit } from './dto.ts';
import type { Group } from './groups.ts';
import { availableOf, type StockItem } from './item-row.ts';
import { CONSUMABLE, KIT } from './items.ts';
import { machinesNow } from './machines.ts';
import { beforeList, linkIn, type Before } from './move-unit.ts';
import { MAX_QUANTITY } from './move.ts';
import { lineKey, setAsideIn, type OrderLine } from './order-lines.ts';
import { openOrder, ORDER_LOG, type PreparedOrder } from './orders.ts';
import { insertRecord } from './record-rows.ts';
import { atLeastOne, itemOr, itemPayload, refuseUnlessWithout, release, setCheckedOut } from './records.ts';
import { once } from './scan-requests.ts';
import { placeOf } from './unit-edit.ts';
import { pieceOf, refuseUnlessFree, refuseUnlessOnShelf, refuseUnlessTakeable, whereWas } from './unit-write.ts';
import { itemText, openRecordOf, type Unit } from './units.ts';

/** The most lines of an order, so that all of it can be handed over in one step. */
export const MAX_LINES = 500;

export interface SetAside {
    readonly requestId: string | null;
    readonly itemId: number;
    /** The piece with a serial number; null: pieces without one, or of a consumable */
    readonly unitId: number | null;
    readonly quantity: number;
    /** The answer to the question where that piece was: its open record, 0: on the shelf; null: not said. */
    readonly recordId: number | null;
}
export type Added = {
    readonly id: number;
    /** The line it is in now, with everything of it */
    readonly line: OrderLine;
    /** The check place the piece came from; null: from the shelf */
    readonly wasInCheckAt: string | null;
};

/** Pieces of a reusable item are in the order now, on a record of their own. The item is read again, as what they came from has changed its counters. */
function hold(change: StockChange, order: PreparedOrder, itemId: number, quantity: number, unit: RecordUnit | null): void {
    const item = itemOr(change, itemId), holder = storedOrder(order.id);
    const { id } = insertRecord(change, {
        itemId, checkedOutBy: holder, quantity, checkedOutAt: change.at, checkedInAt: null, isLost: false, notes: null,
        clientId: null, jobNumber: null, writtenOffAt: null, writtenOffBy: null, kitCheckoutId: null, unit, installedIn: null, comesBack: null, installedFor: null, serviceId: null,
    });
    run(change.db, 'INSERT INTO "CheckRecords" ("CheckoutRecordId", "LocationId") VALUES (?, NULL)', int(id));
    run(change.db, 'INSERT INTO "PreparedRecords" ("CheckoutRecordId", "OrderId") VALUES (?, ?)', int(id), int(order.id));
    setCheckedOut(change, item, item.checkedOut + quantity);
    change.log(ORDER_LOG.aside, item.id, `${quantity}x '${itemText(item, { unit })}' set aside in '${holder}'`);
}

/** The name of the shelf of a piece. */
const shelfOf = ({ db }: StockChange, item: StockItem, { locationId }: Unit): string | null =>
    (locationId === null ? null : (get(db, 'SELECT "Name" FROM "Locations" WHERE "Id" = ?', int(locationId))?.['Name'] as string | undefined)) ?? item.location;

/**
 * The group without a number that a free piece was in; null: it was on the shelf. Asked when several places are possible, and again when the
 * answer cannot be right. An answer that no longer holds counts as none.
 */
export function whereFrom(change: StockChange, item: StockItem, piece: Unit, recordId: number | null): { readonly group: Group | null; readonly before: Before } {
    const at = machinesNow(change.db, [item.id]), read = (said: number | null): Before => beforeList(change, item.id, [{ unitId: piece.id, recordId: said, quantity: 1 }], at, false)!;
    const before = read(recordId);
    if (recordId === 0) return { group: null, before };
    const named = recordId === null ? undefined : before.groups.find((g) => g.unit === null && g.records.some((r) => r.id === recordId));
    if (named !== undefined && before.wrong === null) return { group: named, before };
    const unsaid = recordId === null ? before : read(null), { can, groups } = unsaid.free.get(piece.id)!;
    if (groups.length + Number(can.there) + Number(can.lost.length > 0) > 1) {
        const choices: Choice[] = groups.map((g) => placeOf(change, g, g.records.filter((r) => can.records.includes(r.id)), at).choice);
        if (can.there) choices.unshift({ recordId: 0, holder: shelfOf(change, item, piece), quantity: availableOf(item) });
        throw new Question(whereWas(change, item, piece).message, 'where', undefined, choices);
    }
    // Only a lost one is left
    if (can.lost.length > 0) refuseUnlessOnShelf(change, item, piece, null, can);
    return { group: groups[0] ?? null, before: unsaid };
}

/** A numbered piece goes into the order; the check place it was at, if any. */
function holdPiece(change: StockChange, order: PreparedOrder, item: StockItem, unitId: number, recordId: number | null): string | null {
    const { db, t } = change, piece = pieceOf(change, item.id, unitId), { id, serialNumber } = piece, open = openRecordOf(db, id);
    // Somewhere else than the answer says
    if (open !== null && recordId !== null && recordId !== open.id && marksOf(db, item.id).get(open.id)?.order?.id !== order.id) refuseUnlessFree(change, piece);
    let record: RecordRow | null = open;
    if (open === null) {
        const { group, before } = whereFrom(change, item, piece, recordId);
        if (group === null) refuseUnlessTakeable(change, item, piece);
        else {
            const isHere = group.mark?.order?.id === order.id;
            // A person, a machine or another order has it
            if (!isHere && (group.mark === null || group.mark.order !== undefined)) refuseUnlessOnShelf(change, item, piece, group.records[0]!.id, before.free.get(id)!.can);
            record = linkIn(change, item, piece, group, recordId, before);
            if (isHere) return null;
        }
    }
    const mark = record === null ? null : marksOf(db, item.id).get(record.id) ?? null;
    if (record !== null) {
        if (mark?.order?.id === order.id) throw new Refused(t('S/N {0} is already in this prepared order.', serialNumber));
        if (record.isLost || mark === null || mark.order !== undefined) refuseUnlessFree(change, piece);
        // The record says where the piece is, so its shelf is not looked at
        release(change, item, [record], null);
    }
    hold(change, order, item.id, 1, { id, serialNumber });
    return mark?.name ?? null;
}

/** Pieces of a consumable leave the stock. */
function holdConsumable(change: StockChange, order: PreparedOrder, item: StockItem, quantity: number): void {
    const { db, t } = change, left = item.quantity - quantity;
    if (left < 0) throw new NotEnough(t('Only {0} in stock. Cannot consume {1}.', item.quantity, quantity), quantity, item.quantity);
    setQuantity(change, item, left);
    if (run(db, 'UPDATE "PreparedConsumables" SET "Quantity" = "Quantity" + ? WHERE "OrderId" = ? AND "InventoryItemId" = ?', int(quantity), int(order.id), int(item.id)) === 0)
        insert(db, 'INSERT INTO "PreparedConsumables" ("OrderId", "InventoryItemId", "Quantity") VALUES (?, ?, ?)', int(order.id), int(item.id), int(quantity));
    change.log(ORDER_LOG.aside, item.id, `${quantity}x '${item.name}' set aside in '${storedOrder(order.id)}'`);
    change.event('item.updated', { item: itemPayload(item, left), actor: change.actor.username });
    tellLowStock(change, item, left);
}

/** Sets pieces of one item aside in an open order. */
export function setAside(change: StockChange, orderId: number, { requestId, itemId, unitId, quantity, recordId }: SetAside): Added {
    return once(change, requestId, `add ${orderId}`, () => {
        const { db, t } = change, order = openOrder(change, orderId);
        atLeastOne(change, quantity);
        if (quantity > MAX_QUANTITY) throw new Refused(t('Quantity must be at most {0}.', MAX_QUANTITY));
        const item = itemOr(change, itemId);
        if (item.type === KIT) throw new Refused(t('{0} is a kit. Add its parts one by one.', item.name));
        if (unitId !== null && quantity !== 1) throw new Refused(t('The quantity of a piece with a serial number is always 1.'));
        if (unitId !== null && item.type === CONSUMABLE) throw new Refused(t('This serial number no longer exists.'));
        const before = setAsideIn(db, order.id), key = lineKey({ itemId, unitId }), line = before.find((l) => lineKey(l) === key);
        // A line means one thing: the row of a consumable that was made reusable since goes first
        if (item.type !== CONSUMABLE && before.some((l) => l.consumable && l.itemId === itemId)) throw new Refused(t('{0} is no longer a consumable. Put it back and set it aside again.', item.name));

        let wasInCheckAt: string | null = null;
        if (unitId !== null) wasInCheckAt = holdPiece(change, order, item, unitId, recordId);
        else {
            // All of a line can be named in one booking
            if ((line?.quantity ?? 0) + quantity > MAX_QUANTITY) throw new Refused(t('Quantity must be at most {0}.', MAX_QUANTITY));
            if (item.type === CONSUMABLE) holdConsumable(change, order, item, quantity);
            else {
                refuseUnlessWithout(change, item, quantity);
                hold(change, order, item.id, quantity, null);
            }
        }
        const lines = setAsideIn(db, order.id);
        if (lines.length > MAX_LINES && lines.length > before.length) throw new Refused(t('A prepared order can have at most {0} lines.', MAX_LINES));
        return { id: order.id, line: lines.find((l) => lineKey(l) === key)!, wasInCheckAt };
    });
}
