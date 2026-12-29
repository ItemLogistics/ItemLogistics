// The prepared orders as a list, and one of them with everything in it (#454, orders.ts), read only: what the page /Orders and its window show.
// An order that waits is due from the day it is looked at again on, in the time zone of the site; the caller says which day today is.
import { all, get, int, type Db, type Row } from '../db/db.ts';
import { SET_ASIDE } from './check-places.ts';
import { dateOnly, textOrNull } from './dto.ts';
import { idsIn } from './in-list.ts';
import { int32 } from './items.ts';
import { piecesInMachines } from './machines.ts';
import { handedOverOf, setAsideIn, wentBackOf, type HandedLine, type OrderLine } from './order-lines.ts';
import { orderById, type Outcome, type PreparedOrder } from './orders.ts';
import { CONDITION, conditionOf, WITH_CONDITION, type Condition } from './units.ts';

export type OrderState = 'preparation' | 'ready' | 'handedOver' | 'cancelled';
export const outcomeState = (outcome: Outcome): OrderState => (outcome === 'HandedOver' ? 'handedOver' : 'cancelled');
const stateOf = ({ outcome, readyAt }: Pick<PreparedOrder, 'outcome' | 'readyAt'>): OrderState => (outcome !== null ? outcomeState(outcome) : readyAt === null ? 'preparation' : 'ready');

/** Whether a day (yyyy-MM-dd) of a review has come. */
export const isDue = (reviewOn: string, today: string): boolean => reviewOn <= today;

/** Whether any order still waits: then its page has a link, also while the module is off. */
export const anyOpenOrder = (db: Db): boolean => get(db, 'SELECT 1 FROM "PreparedOrders" WHERE "EndedAt" IS NULL LIMIT 1') !== undefined;

export interface OrderRow {
    readonly id: number;
    readonly forName: string;
    readonly jobNumber: string | null;
    /** The name of the location it stands at */
    readonly location: string | null;
    /** yyyy-MM-dd */
    readonly reviewOn: string;
    readonly state: OrderState;
    /** Its day has come, and it still waits */
    readonly isOverdue: boolean;
    /** What is set aside in it; of an ended one what was in it when it ended or was handed over before */
    readonly pieces: number;
    readonly endedAt: string | null;
}

/** The most ended orders a list shows, the last ones. */
export const MOST_ENDED = 100;

const COLUMNS = '"o"."Id", "o"."ForName", "o"."JobNumber", "o"."ReviewOn", "o"."ReadyAt", "o"."EndedAt", "o"."Outcome", "l"."Name" AS "Place"';
const FROM = '"PreparedOrders" AS "o" LEFT JOIN "Locations" AS "l" ON "l"."Id" = "o"."LocationId"';

const waitingPieces = (db: Db): Row[] => [
    ...all(db, `SELECT "o"."Id", sum("r"."Quantity") AS "Pieces" FROM ${SET_ASIDE} WHERE "o"."Id" IS NOT NULL GROUP BY "o"."Id" -- any order`),
    ...all(db, `SELECT "o"."Id", sum("c"."Quantity") AS "Pieces" FROM "PreparedOrders" AS "o" INNER JOIN "PreparedConsumables" AS "c" ON "c"."OrderId" = "o"."Id"
        INNER JOIN "InventoryItems" AS "i" ON "i"."Id" = "c"."InventoryItemId" WHERE "o"."EndedAt" IS NULL GROUP BY "o"."Id" -- any order`),
];
/** As handedOverOf and wentBackOf name them (order-lines.ts). */
const endedPieces = (db: Db, orders: string): Row[] => [
    ...all(db, `SELECT "o"."Id", sum("r"."Quantity") AS "Pieces" FROM "PreparedOrders" AS "o" INNER JOIN "PreparedRecords" AS "p" ON "p"."OrderId" = "o"."Id"
        INNER JOIN "CheckoutRecords" AS "r" ON "r"."Id" = "p"."CheckoutRecordId" INNER JOIN "InventoryItems" AS "i" ON "i"."Id" = "r"."InventoryItemId"
        WHERE "o"."Id" IN ${idsIn()} AND ("p"."HandedOverAt" IS NOT NULL OR ("r"."CheckedInAt" = "o"."EndedAt" AND "r"."IsLost" = 0 AND "r"."CheckedOutBy" = 'Prepared order ' || "o"."Id"))
        GROUP BY "o"."Id" -- any order`, orders),
    ...all(db, `SELECT "c"."OrderId" AS "Id", sum("c"."Quantity" + "c"."HandedOver") AS "Pieces" FROM "PreparedConsumables" AS "c"
        INNER JOIN "InventoryItems" AS "i" ON "i"."Id" = "c"."InventoryItemId" WHERE "c"."OrderId" IN ${idsIn()} GROUP BY "c"."OrderId" -- any order`, orders),
];

/** The orders that wait, the earliest day first, so that the overdue ones lead; or the last ones that ended, the newest first. client: only those of this one. */
export function orderRows(db: Db, ended: boolean, today: string, client: number | null = null): OrderRow[] {
    const whose = client === null ? '' : ' AND "o"."ClientId" = ?', id = client === null ? [] : [int(client)];
    const orders = ended ? all(db, `SELECT ${COLUMNS} FROM ${FROM} WHERE "o"."EndedAt" IS NOT NULL${whose} ORDER BY "o"."EndedAt" DESC, "o"."Id" DESC LIMIT ?`, ...id, int(MOST_ENDED))
        : all(db, `SELECT ${COLUMNS} FROM ${FROM} WHERE "o"."EndedAt" IS NULL${whose} ORDER BY "o"."ReviewOn", "o"."Id"`, ...id);
    if (orders.length === 0) return [];
    const pieces = new Map<number, number>();
    for (const r of ended ? endedPieces(db, JSON.stringify(orders.map((o) => Number(o['Id'])))) : waitingPieces(db)) {
        const id = int32(r['Id'], 'Id');
        pieces.set(id, (pieces.get(id) ?? 0) + Number(r['Pieces']));
    }
    return orders.map((r) => {
        const id = int32(r['Id'], 'Id'), endedAt = textOrNull(r['EndedAt']), reviewOn = String(r['ReviewOn']);
        const outcome: Outcome | null = endedAt === null ? null : r['Outcome'] === 'HandedOver' ? 'HandedOver' : 'Cancelled';
        return {
            id, forName: String(r['ForName']), jobNumber: textOrNull(r['JobNumber']), location: textOrNull(r['Place']), reviewOn,
            state: stateOf({ outcome, readyAt: textOrNull(r['ReadyAt']) }), isOverdue: endedAt === null && isDue(reviewOn, today), pieces: pieces.get(id) ?? 0, endedAt,
        };
    });
}

/** A line that is set aside now, with what is worth knowing before it is handed over; each only when there is some of it. */
export interface PreparedLine extends OrderLine {
    readonly condition?: Condition;
    /** How many parts are installed in the piece */
    readonly installed?: number;
    /** The expiry date of a consumable, yyyy-MM-dd */
    readonly expiry?: string;
}
export interface OrderContents extends PreparedOrder {
    readonly state: OrderState;
    readonly isOverdue: boolean;
    readonly lines: readonly PreparedLine[];
    readonly handedOver: readonly HandedLine[];
    /** Empty while it is open */
    readonly wentBack: readonly OrderLine[];
}

function withNotes(db: Db, lines: readonly OrderLine[]): PreparedLine[] {
    const units = JSON.stringify(lines.flatMap(({ unitId }) => (unitId === null ? [] : [unitId]))), items = JSON.stringify(lines.filter((l) => l.consumable).map((l) => l.itemId));
    const conditions = units === '[]' ? new Map<number, Condition | null>() : new Map(all(db, `SELECT "u"."Id", ${CONDITION} FROM "ItemUnits" AS "u" ${WITH_CONDITION}
        WHERE "u"."ConditionId" IS NOT NULL AND "u"."Id" IN ${idsIn()} -- any order`, units).map((r) => [int32(r['Id'], 'Id'), conditionOf(r)]));
    const parts = units === '[]' ? new Map<number, number>() : piecesInMachines(db, units);
    const expiry = items === '[]' ? new Map<number, string | null>() : new Map(all(db, `SELECT "Id", "ExpiryDate" FROM "InventoryItems"
        WHERE "ExpiryDate" IS NOT NULL AND "Id" IN ${idsIn()} -- any order`, items).map((r) => [int32(r['Id'], 'Id'), dateOnly(r['ExpiryDate'])]));
    return lines.map((line) => {
        const condition = conditions.get(line.unitId ?? 0) ?? null, installed = parts.get(line.unitId ?? 0) ?? 0, day = line.consumable ? expiry.get(line.itemId) ?? null : null;
        return { ...line, ...(condition === null ? {} : { condition }), ...(installed === 0 ? {} : { installed }), ...(day === null ? {} : { expiry: day }) };
    });
}

/** An order with everything in it; null: there is none. */
export function orderContents(db: Db, id: number, today: string): OrderContents | null {
    const order = orderById(db, id);
    return order === null ? null : {
        ...order, state: stateOf(order), isOverdue: order.outcome === null && isDue(order.reviewOn, today),
        lines: withNotes(db, setAsideIn(db, id)), handedOver: handedOverOf(db, id), wentBack: wentBackOf(db, id),
    };
}
