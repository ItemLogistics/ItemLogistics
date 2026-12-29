// Prepared orders (#454) on a database file of this release, for the order-*.test.ts: an order made, filled and booked as alex, what is in it, and
// what the rows say then. withOrders is a test at whose end the counters are those of the records, and each order fits its rows.
import assert from 'node:assert/strict';
import { all } from '../src/db/db.ts';
import { cancelOrder, handOver, putBack, type Booked, type Named } from '../src/stock/order-book.ts';
import { setAside, type Added, type SetAside } from '../src/stock/order-add.ts';
import { handedOverOf, setAsideIn, wentBackOf, type OrderLine } from '../src/stock/order-lines.ts';
import { changeOrder, createOrder, orderById, setReady, type OrderInput, type PreparedOrder } from '../src/stock/orders.ts';
import { rows } from './stock-helpers.ts';
import { books, type Pieces } from './unit-helpers.ts';

export const REVIEW = '2027-01-20';
export const CHANGED = 'The prepared order was changed meanwhile. Look at it again.';
export const belongs = (what: string, order: number): string => `${what} belongs to prepared order ${order}. Open it to book it.`;
export const input = (more: Partial<OrderInput> = {}): OrderInput => ({ forName: 'Miller', clientId: null, wanted: null, jobNumber: null, locationId: null, reviewOn: REVIEW, ...more });
/** A line as a booking names it. */
export const line = (itemId: number, quantity = 1, unitId: number | null = null): Named => ({ itemId, unitId, quantity });
export const namesOf = (lines: readonly OrderLine[]): Named[] => lines.map(({ itemId, unitId, quantity }) => ({ itemId, unitId, quantity }));

let requests = 0;
export const requestId = (): string => `order-${++requests}`;

export function withOrdersOf<P extends Omit<Pieces, 'link'>>(s: P) {
    const lines = (order: number) => s.read((db) => setAsideIn(db, order)), order = (id: number): PreparedOrder => s.read((db) => orderById(db, id))!;
    return {
        ...s, lines, order,
        make: async (more: Partial<OrderInput> = {}): Promise<number> => (await s.book((c) => createOrder(c, requestId(), input(more)))).id,
        change: (id: number, more: Partial<OrderInput>) => s.book((c) => changeOrder(c, id, requestId(), input(more))),
        ready: (id: number, on = true) => s.book((c) => setReady(c, id, on)),
        aside: (id: number, itemId: number, quantity = 1, unitId: number | null = null, more: Partial<SetAside> = {}): Promise<Added> =>
            s.book((c) => setAside(c, id, { requestId: requestId(), itemId, unitId, quantity, recordId: null, ...more })),
        putBack: (id: number, named: Named | readonly Named[], request = requestId()): Promise<Booked> => s.book((c) => putBack(c, id, request, 'itemId' in named ? [named] : named)),
        /** Hands over these lines, or all; as: what the page showed when it is not what the order has. */
        hand: (id: number, named: readonly Named[] | null = null, as: { clientId?: number | null; forName?: string; jobNumber?: string | null; requestId?: string; serviceId?: number | null } = {}): Promise<Booked> => {
            const { client, forName, jobNumber } = order(id);
            return s.book((c) => handOver(c, id, { requestId: requestId(), lines: named ?? namesOf(lines(id)), clientId: client?.id ?? null, forName, jobNumber, ...as }), { batch: true });
        },
        cancel: (id: number, named: readonly Named[] | null = null, locationId: number | null = null, request = requestId()): Promise<Booked> =>
            s.book((c) => cancelOrder(c, id, { requestId: request, lines: named ?? namesOf(lines(id)), locationId })),
        /** Name or number and quantity of what is set aside, handed over and went back. */
        has: (id: number): string[] => lines(id).map(said),
        handed: (id: number): string[] => s.read((db) => handedOverOf(db, id)).map(said),
        went: (id: number): string[] => s.read((db) => wentBackOf(db, id)).map(said),
        /** Quantity, out, and what is still there of an item. */
        counted: (item: number): [number, number, number] => { const { quantity, checkedOut } = s.counters(item); return [quantity, checkedOut, quantity - checkedOut - s.counters(item).lost]; },
        /** The open records of an item: who has them and how many. */
        holders: (item: number): string[] => rows(s.file, 'SELECT CheckedOutBy, Quantity FROM CheckoutRecords WHERE InventoryItemId = ? AND CheckedInAt IS NULL ORDER BY Id', item)
            .map((r) => `${String(r['CheckedOutBy'])}: ${Number(r['Quantity'])}`),
        named: (): string[] => s.messages().map(([kind, name]) => `${kind} ${name}`),
        /** Refused with this text, and nothing is written, in the tables of the orders too. */
        refused: async (booking: () => Promise<unknown>, text: string): Promise<void> => {
            const all = (): string => JSON.stringify(['PreparedOrders', 'PreparedRecords', 'PreparedConsumables', 'ScanRequests'].map((table) => rows(s.file, `SELECT * FROM ${table}`)));
            const before = all();
            await s.refuses(booking, text);
            assert.equal(all(), before);
        },
        /** Each record of an open order is in check without a place and says the order; one that is out is in an open order, or in none. */
        fits: (): void => assert.deepEqual(s.read((db) => all(db, `SELECT "p"."CheckoutRecordId", "o"."Outcome", "p"."HandedOverAt", "r"."CheckedInAt" FROM "PreparedRecords" AS "p"
            LEFT JOIN "PreparedOrders" AS "o" ON "o"."Id" = "p"."OrderId" LEFT JOIN "CheckoutRecords" AS "r" ON "r"."Id" = "p"."CheckoutRecordId"
            LEFT JOIN "CheckRecords" AS "m" ON "m"."CheckoutRecordId" = "r"."Id"
            WHERE "o"."Id" IS NULL OR "r"."Id" IS NULL OR "m"."CheckoutRecordId" IS NULL OR "m"."LocationId" IS NOT NULL OR "r"."CheckedOutBy" <> 'Prepared order ' || "o"."Id"
                OR ("r"."CheckedInAt" IS NULL) <> ("o"."EndedAt" IS NULL AND "p"."HandedOverAt" IS NULL)`)), []),
    };
}
const said = ({ name, serialNumber, quantity }: OrderLine): string => (serialNumber === null ? `${quantity}x ${name}` : `${name} ${serialNumber}`);

export type Orders = ReturnType<typeof withOrdersOf<Pieces>>;

export const withOrders = (name: string, body: (s: Orders) => Promise<void>): Promise<void> => books(name, async (pieces) => {
    const s = withOrdersOf(pieces);
    await body(s);
    s.fits();
});
