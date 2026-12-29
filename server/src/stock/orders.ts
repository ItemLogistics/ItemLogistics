// The prepared orders (#454): what a team sets aside for somebody some days before it is handed over. An order is a row of PreparedOrders, with
// who gets it, what is wanted as free text, a job number, where it stands and the day it is looked at again. This file is about that row; what is
// in an order is read in order-lines.ts, and booked in order-add.ts and order-book.ts.
//
// An order is open until everything in it is handed over or it is cancelled, and then it stays as it was, for good. Its number is its Id.
//
// Who gets it is a client, or only a name. The name is kept beside the client: a client that is deleted leaves it, as in a checkout, and its Id too,
// as in a movement of the stock (db/v0004-prepared-orders.ts). No line of the log about an order has the name, nor has the audit history. A client
// or a location that is not there any more counts as none.
import { all, get, insert, int, run, type Db } from '../db/db.ts';
import { parseDateInput } from '../lib/date-input.ts';
import { isBlank, trimNet } from '../lib/dotnet-case.ts';
import { displayName } from '../modules/dashboard/summary.ts';
import { clientById, findBorrower, jobNumber, type Borrower } from './borrower.ts';
import { Refused, type StockChange } from './change.ts';
import { storedOrder } from './check-places.ts';
import { intOrNull, textOrNull } from './dto.ts';
import { placeOr, type Place } from './item-location.ts';
import { int32 } from './items.ts';
import { once } from './scan-requests.ts';

const N = (text: string): string => text;
/** What the activity log calls the bookings of an order, translated where it is shown. The first three are about an item. */
export const ORDER_LOG = {
    aside: N('SetAside'), back: N('PutBack'), handed: N('HandedOver'), created: N('OrderCreated'), changed: N('OrderChanged'), ready: N('OrderReady'), ended: N('OrderEnded'),
};

/** How an order ended; one of which a part was handed over is never cancelled, as somebody has that part. */
export type Outcome = 'HandedOver' | 'Cancelled';

export interface PreparedOrder {
    readonly id: number;
    readonly client: { readonly id: number; readonly name: string } | null;
    /** The Id of its client when that one is deleted: forName is still that name. Only for what is written, never shown */
    readonly goneClient: number | null;
    /** Who gets it: the typed name, or that of the client when it was chosen */
    readonly forName: string;
    readonly wanted: string | null;
    readonly jobNumber: string | null;
    /** Where it stands */
    readonly location: Place | null;
    /** yyyy-MM-dd */
    readonly reviewOn: string;
    /** Since when it is ready to hand over; null while it is in preparation */
    readonly readyAt: string | null;
    readonly readyBy: string | null;
    readonly createdAt: string;
    readonly createdBy: string;
    /** When something of it was first handed over; null: nothing was yet */
    readonly handedOverAt: string | null;
    readonly endedAt: string | null;
    readonly endedBy: string | null;
    /** null while it is open */
    readonly outcome: Outcome | null;
}

/** null: there is none. */
export function orderById(db: Db, id: number): PreparedOrder | null {
    const r = get(db, `SELECT "o".*, "c"."Id" AS "Client", "c"."FirstName", "c"."LastName", "l"."Id" AS "Place", "l"."Name" AS "PlaceName" FROM "PreparedOrders" AS "o"
        LEFT JOIN "Clients" AS "c" ON "c"."Id" = "o"."ClientId" LEFT JOIN "Locations" AS "l" ON "l"."Id" = "o"."LocationId" WHERE "o"."Id" = ?`, int(id));
    if (r === undefined) return null;
    const client = intOrNull(r['Client'], 'ClientId'), place = intOrNull(r['Place'], 'LocationId'), endedAt = textOrNull(r['EndedAt']);
    return {
        id: int32(r['Id'], 'Id'), client: client === null ? null : { id: client, name: displayName(String(r['FirstName']), textOrNull(r['LastName'])) },
        goneClient: client === null ? intOrNull(r['ClientId'], 'ClientId') : null,
        forName: String(r['ForName']), wanted: textOrNull(r['Wanted']), jobNumber: textOrNull(r['JobNumber']), location: place === null ? null : { id: place, name: String(r['PlaceName']) },
        reviewOn: String(r['ReviewOn']), readyAt: textOrNull(r['ReadyAt']), readyBy: textOrNull(r['ReadyBy']), createdAt: String(r['CreatedAt']), createdBy: String(r['CreatedBy']),
        handedOverAt: textOrNull(r['HandedOverAt']), endedAt, endedBy: textOrNull(r['EndedBy']), outcome: endedAt === null ? null : r['Outcome'] === 'HandedOver' ? 'HandedOver' : 'Cancelled',
    };
}

/** The order as it is now, for a booking of it; refused when there is none, or when it has ended. */
export function openOrder(change: StockChange, id: number): PreparedOrder {
    const { db, t } = change, order = orderById(db, id);
    if (order === null) throw new Refused(t('Prepared order not found.'));
    if (order.outcome !== null) throw new Refused(order.outcome === 'HandedOver' ? t('This prepared order was already handed over.') : t('This prepared order was already cancelled.'));
    return order;
}

/** A line of the activity log about an order itself. */
export function log(change: StockChange, action: string, order: number, details: string): void {
    run(change.db, `INSERT INTO "ActivityLogs" ("UserId", "Username", "Action", "EntityType", "EntityId", "Details", "Timestamp")
        VALUES (?, ?, ?, 'PreparedOrder', ?, ?, ?)`, change.actor.id === null ? null : int(change.actor.id), change.actor.username, action, int(order), details, change.at);
}

/** What is entered about an order. */
export interface OrderInput {
    /** Without a client who gets it; with one its name as the page has it, null: as it is now */
    readonly forName: string | null;
    readonly clientId: number | null;
    readonly wanted: string | null;
    readonly jobNumber: string | null;
    readonly locationId: number | null;
    readonly reviewOn: string | null;
}

function whoFor({ db, t }: StockChange, { clientId, forName }: OrderInput): Borrower {
    const client = clientId === null ? null : clientById(db, clientId);
    if (clientId !== null && client === null) throw new Refused(t('Client not found.'));
    if (client !== null) return { clientId, name: isBlank(forName) ? client.displayName : trimNet(forName!) };
    if (isBlank(forName)) throw new Refused(t('Enter who gets the prepared order.'));
    return findBorrower(db, null, trimNet(forName!));
}

/** The fields as they are stored, in the order of COLUMNS. */
function fieldsOf(change: StockChange, input: OrderInput): (bigint | string | null)[] {
    const { t } = change, { clientId, name } = whoFor(change, input), place = input.locationId === null ? null : placeOr(change, input.locationId);
    if (isBlank(input.reviewOn)) throw new Refused(t('Enter the day of the review.'));
    const day = parseDateInput(input.reviewOn);
    if (day === null) throw new Refused(t('The day of the review is not a valid date.'));
    return [clientId === null ? null : int(clientId), name, isBlank(input.wanted) ? null : trimNet(input.wanted!), jobNumber(input.jobNumber), place === null ? null : int(place.id), day];
}

/** A new order, with nothing in it yet. */
export function createOrder(change: StockChange, requestId: string | null, input: OrderInput): { id: number } {
    return once(change, requestId, 'create', () => {
        const id = insert(change.db, `INSERT INTO "PreparedOrders" ("ClientId", "ForName", "Wanted", "JobNumber", "LocationId", "ReviewOn", "CreatedAt", "CreatedBy")
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, ...fieldsOf(change, input), change.at, change.actor.username);
        log(change, ORDER_LOG.created, id, `'${storedOrder(id)}' created`);
        return { id };
    });
}

/** What is entered about an order changes; what is in it stays where it is. */
export function changeOrder(change: StockChange, id: number, requestId: string | null, input: OrderInput): { id: number } {
    return once(change, requestId, `change ${id}`, () => {
        const { client, goneClient, forName, wanted, jobNumber: job, location, reviewOn } = openOrder(change, id), fields = fieldsOf(change, input), of = client?.id ?? goneClient;
        // The name of a deleted client that stays as it is was not typed now
        if (goneClient !== null && fields[0] === null && fields[1] === forName) fields[0] = int(goneClient);
        const before = [of === null ? null : int(of), forName, wanted, job, location === null ? null : int(location.id), reviewOn];
        if (fields.every((field, i) => field === before[i])) return { id };
        run(change.db, `UPDATE "PreparedOrders" SET "ClientId" = ?, "ForName" = ?, "Wanted" = ?, "JobNumber" = ?, "LocationId" = ?, "ReviewOn" = ? WHERE "Id" = ?`, ...fields, int(id));
        log(change, ORDER_LOG.changed, id, `'${storedOrder(id)}' changed`);
        return { id };
    });
}

/** Says that an order is ready to hand over, or in preparation again. It blocks nothing. */
export function setReady(change: StockChange, id: number, ready: boolean): { id: number } {
    if ((openOrder(change, id).readyAt !== null) === ready) return { id };
    run(change.db, 'UPDATE "PreparedOrders" SET "ReadyAt" = ?, "ReadyBy" = ? WHERE "Id" = ?', ready ? change.at : null, ready ? change.actor.username : null, int(id));
    log(change, ORDER_LOG.ready, id, `'${storedOrder(id)}' is ${ready ? 'ready to hand over' : 'in preparation again'}`);
    return { id };
}

/** The orders that stand at one location stand at another one, or nowhere (null): it goes (locations.ts). */
export function moveOrders(change: StockChange, from: number, to: number | null): void {
    run(change.db, 'UPDATE "PreparedOrders" SET "LocationId" = ? WHERE "LocationId" = ?', to === null ? null : int(to), int(from));
}

/** How many open orders stand at each location, by its Id; one without any is not in it. */
export const ordersByPlace = (db: Db): Map<number, number> => new Map(all(db, `SELECT "LocationId", count(*) AS "Orders" FROM "PreparedOrders"
    WHERE "EndedAt" IS NULL AND "LocationId" IS NOT NULL GROUP BY "LocationId" -- any order`).map((r) => [int32(r['LocationId'], 'LocationId'), int32(r['Orders'], 'Orders')]));
