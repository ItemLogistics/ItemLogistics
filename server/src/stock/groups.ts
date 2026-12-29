// Which open records of an item belong together (#9, #11). A button releases a record in check, or marks it lost, by its own. But nobody is
// asked to tell two of them apart: all open records in check of one item at one place are one group, and every other open record is a
// group of its own. So whoever names one of them, in a list or with a button, names the whole group, and which of them the booking
// ends is chosen here: one that no numbered piece needs (unit-places.ts). A loan of a person is never exchanged for another one.
// scan-list-core.js has the same rules, to say what a row will do, and scan-pieces.js those for one piece.
//
// A piece with a serial number (#10) can be told apart: its record is always a group of its own, also in check, and only a row
// that is about this piece books it (move-unit.ts).
//
// The parts of one item in one machine (#11, machines.ts) are one group too, so nobody is asked which of them is meant. Those that
// stay with the client who has the machine are one, those that are expected back another. A group that stays is out for years, so
// it is only taken when a row names it: an item of which nothing else is out is like one of which nothing is out, as long as
// something is on the shelf.
//
// What is set aside in one prepared order (#454, orders.ts) without a number is one group as well. Such a group is taken only when it is named,
// like one that stays, and then the booking is refused, as only the order itself books it.
//
// What was lost from one check place or out of one machine is one group in the same way, apart from what is still there.
import { all, int, type Db } from '../db/db.ts';
import type { StockChange } from './change.ts';
import { marksOf, type Mark } from './check-places.ts';
import { flag, RECORD_COLUMNS, recordRow, type RecordRow, type RecordUnit } from './dto.ts';
import type { StockItem } from './item-row.ts';
import { machinesNow, stays, type MachineRef, type Where } from './machines.ts';
import { splitOff } from './record-rows.ts';
import { FreePlaces, type Possible } from './unit-places.ts';

export interface Group {
    /** The oldest first */
    readonly records: readonly RecordRow[];
    /** Where they are in check; null for the record of a person, and in a machine. */
    readonly mark: Mark | null;
    /** The machine they are in; it can be gone. */
    readonly machine: MachineRef | null;
    /** They stay with the client who has the machine, or are set aside in a prepared order: a row means them only when it names them. */
    readonly stays: boolean;
    readonly quantity: number;
    /** The numbered piece it is about; null: its pieces have no number, or it was removed since. */
    readonly unit: RecordUnit | null;
}

/** The pieces of a group have no serial number. */
export const groupWithout = (group: Group): boolean => group.unit === null;

/**
 * The records of an item that are out, as groups; marks whose location is gone count as one place. at: where the machines were before
 * the booking (machinesNow). lost: those that are lost instead.
 */
export function openGroups(db: Db, itemId: number, at: Where, lost = false): Group[] {
    const marks = marksOf(db, itemId), held = new Map<string, RecordRow[]>();
    const groups: Omit<Group, 'quantity'>[] = [];
    for (const row of all(db, `SELECT ${RECORD_COLUMNS}, "n"."Id" IS NOT NULL AS "Numbered" FROM "CheckoutRecords" AS "r"
        LEFT JOIN "ItemUnits" AS "n" ON "n"."Id" = "r"."UnitId" AND "n"."RetiredAt" IS NULL
        WHERE "r"."InventoryItemId" = ? AND ${lost ? '"r"."IsLost" <> 0' : '"r"."CheckedInAt" IS NULL AND "r"."IsLost" = 0'} ORDER BY "r"."CheckedOutAt", "r"."Id"`, int(itemId))) {
        const record = recordRow(row), mark = marks.get(record.id) ?? null;
        const machine = mark === null ? record.installedIn : null, order = mark?.order;
        const there = { mark, machine, stays: order !== undefined || (machine !== null && stays(record, at(machine))) };
        if (flag(row['Numbered'])) {
            groups.push({ records: [record], ...there, unit: record.unit });
            continue;
        }
        const place = order !== undefined ? `order ${order.id}` : mark !== null ? `check ${mark.id}` : machine !== null ? `${machine.kind} ${machine.id} ${there.stays}` : null;
        const known = place === null ? undefined : held.get(place);
        if (known !== undefined) {
            known.push(record);
            continue;
        }
        const records = [record];
        groups.push({ records, ...there, unit: null });
        if (place !== null) held.set(place, records);
    }
    return groups.map((group) => ({ ...group, quantity: group.records.reduce((sum, r) => sum + r.quantity, 0) }));
}

/** The group an open or lost record is in. */
export const groupOf = (db: Db, { id, itemId, isLost }: RecordRow): Group =>
    openGroups(db, itemId, machinesNow(db, [itemId]), isLost).find((g) => g.records.some((r) => r.id === id))!;

/**
 * Records with this many pieces of a group, which are not more than it has: the named one first, then the oldest; one is split if it has
 * more. A record that a numbered piece may be on is left as long as another one can go (unit-places.ts).
 */
export function takeFrom(change: StockChange, item: StockItem, group: Group, quantity: number, recordId: number | null): RecordRow[] {
    const order = [...group.records].sort((a, b) => Number(b.id === recordId) - Number(a.id === recordId));
    if (order.length === 1) return quantity < order[0]!.quantity ? [splitOff(change, order[0]!, quantity)] : order;
    const parts = new FreePlaces(change.db, item).leaving(order.map((r) => r.id), quantity);
    return order.flatMap((record) => {
        const part = parts.get(record.id) ?? 0;
        return part === 0 ? [] : [part < record.quantity ? splitOff(change, record, part) : record];
    });
}

/** The records a button on one of them means when it says no piece: as many pieces of its group as it has. One about a numbered piece means only itself. */
export const meantBy = (change: StockChange, item: StockItem, record: RecordRow): RecordRow[] =>
    takeFrom(change, item, groupOf(change.db, record), record.quantity, record.id);

/**
 * The record of a group that becomes the one of a free piece: the named one if the others can do without it, and one about a piece whose
 * number was removed last, as it is all that says where that piece is. can: every place the piece can be at; null: it is not in this group.
 */
export function recordFor(places: FreePlaces, piece: number, can: Possible, group: readonly RecordRow[], named: number | null): number | null {
    const fit = new Set([...can.records, ...can.lost]), records = group.filter((r) => fit.has(r.id)), parts = [records.filter((r) => r.unit === null), records.filter((r) => r.unit !== null)];
    const [wanted, last] = parts.map((part) => [...part.filter((r) => r.id === named), ...part.filter((r) => r.id !== named)].map((r) => r.id)) as [number[], number[]];
    return places.settle(piece, [...wanted, ...last], wanted, group.map((r) => r.id));
}
