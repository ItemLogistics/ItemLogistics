// The check place (#9): returned items are put into it, the loan ends, and the pieces are not available until somebody says they
// are fine. Pieces in check are on a checkout record like those a person has, with a mark (CheckRecords, check-places.ts), so the
// counters stay the sum of the open records.
//
// Every hand-in makes a record of its own, so that a button releases it, or marks it lost, alone. Nobody is asked to tell two of
// them apart: all open records in check of one item at one place are one group, and every other open record is a group of its
// own. A record named in a list stands for its whole group. scan-list-core.js has the same rules, to say what a row will do,
// and scan-pieces.js those for one piece.
//
// A piece with a serial number (#10) can be told apart: its record is always a group of its own, also in check, and only a row
// that is about this piece books it (move-unit.ts). handIn is for the pieces without a number.
//
// The parts of one item in one machine (#11, machines.ts) are one group too, so nobody is asked which of them is meant. Those that
// stay with the client who has the machine are one, those that are expected back another. A group that stays is out for years, so
// it is only taken when a row names it: an item of which nothing else is out is like one of which nothing is out, as long as
// something is on the shelf.
import { all, int, run, type Db } from '../db/sqlite.ts';
import { Refused, type StockChange } from './change.ts';
import { CHECK_LOG, marksOf, storedHolder, type Mark } from './check-places.ts';
import { flag, RECORD_COLUMNS, recordRow, type RecordRow, type RecordUnit } from './dto.ts';
import type { Place } from './item-location.ts';
import { availableOf, type StockItem } from './item-row.ts';
import { REUSABLE } from './items.ts';
import { machineText, stays, type MachineRef, type Where } from './machines.ts';
import { insertRecord, splitOff } from './record-rows.ts';
import { checkIn, itemOr, refuseUnlessWithout, setCheckedOut, takeOut } from './records.ts';
import { FreePlaces } from './unit-places.ts';
import { itemText, pieceCounts } from './units.ts';

export interface Group {
    /** The oldest first */
    readonly records: readonly RecordRow[];
    /** Where they are in check; null for the record of a person, and in a machine. */
    readonly mark: Mark | null;
    /** The machine they are in; it can be gone. */
    readonly machine: MachineRef | null;
    /** They stay with the client who has the machine: a row means them only when it names them. */
    readonly stays: boolean;
    readonly quantity: number;
    /** The numbered piece it is about; null: its pieces have no number, or it was removed since. */
    readonly unit: RecordUnit | null;
}

/** The pieces of a group have no serial number. */
export const groupWithout = (group: Group): boolean => group.unit === null;

/** The records of an item that are out, as groups; marks whose location is gone count as one place. at: where the machines were before the booking (machinesNow). */
export function openGroups(db: Db, itemId: number, at: Where): Group[] {
    const marks = marksOf(db, itemId), held = new Map<string, RecordRow[]>();
    const groups: Omit<Group, 'quantity'>[] = [];
    for (const row of all(db, `SELECT ${RECORD_COLUMNS}, "n"."Id" IS NOT NULL AS "Numbered" FROM "CheckoutRecords" AS "r"
        LEFT JOIN "ItemUnits" AS "n" ON "n"."Id" = "r"."UnitId" AND "n"."RetiredAt" IS NULL
        WHERE "r"."InventoryItemId" = ? AND "r"."CheckedInAt" IS NULL AND "r"."IsLost" = 0 ORDER BY "r"."CheckedOutAt", "r"."Id"`, int(itemId))) {
        const record = recordRow(row), mark = marks.get(record.id) ?? null;
        const machine = mark === null ? record.installedIn : null, there = { mark, machine, stays: machine !== null && stays(record, at(machine)) };
        if (flag(row['Numbered'])) {
            groups.push({ records: [record], ...there, unit: record.unit });
            continue;
        }
        const place = mark !== null ? `check ${mark.id}` : machine !== null ? `${machine.kind} ${machine.id} ${there.stays}` : null;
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

/** The group with this record; refused when none is open. */
export function namedGroup(change: StockChange, item: StockItem, groups: readonly Group[], recordId: number): Group {
    const group = groups.find((g) => g.records.some((r) => r.id === recordId));
    if (group === undefined) throw new Refused(change.t('This checkout of {0} is no longer open.', item.name));
    return group;
}

/** Several readings are possible, and none is guessed. */
export const ask = (change: StockChange, item: StockItem, groups: readonly Group[]): Refused => new Refused(groups.some((g) => g.machine !== null)
    ? change.t('Some pieces of {0} are installed or with somebody. Choose which ones are meant.', item.name) : groups.every((g) => g.mark === null)
    ? change.t('Several people have {0}. Choose whose it is.', item.name)
    : change.t('Some pieces of {0} are in check. Choose which ones are meant.', item.name));

/** The pieces on the shelf that have no serial number. */
const onShelf = (change: StockChange, item: StockItem): number => pieceCounts(change.db, item)?.withoutNumber ?? availableOf(item);

/** The group a row means that names none: the only one that does not stay with a client. null: nothing but such is out, and something is on the shelf. */
export function chosenGroup(change: StockChange, item: StockItem, groups: readonly Group[]): Group | null {
    const [only, ...more] = groups.filter((g) => !g.stays);
    if (more.length > 0 || (only === undefined && groups.length > 0 && onShelf(change, item) < 1)) throw ask(change, item, groups);
    return only ?? null;
}

export function tooMany(change: StockChange, { records, mark, machine, quantity }: Group): Refused {
    if (mark !== null) return new Refused(change.t('Only {0} in check at {1}.', quantity, mark.name ?? '-'));
    return new Refused(machine !== null ? change.t('Only {0} installed in {1}.', quantity, machineText(change.db, records[0]!)!)
        : change.t('{0} has only {1} of them.', records[0]!.checkedOutBy, quantity));
}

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

/** Where the pieces of a row without a serial number come from: a group, or the shelf (null). */
function sourceOf(change: StockChange, item: StockItem, row: { readonly quantity: number; readonly recordId: number | null }, place: Place, at: Where): Group | null {
    const { t } = change, without = onShelf(change, item);
    const all = openGroups(change.db, item.id, at).filter(groupWithout), here = all.find((g) => g.mark?.id === place.id), others = all.filter((g) => g !== here);
    const already = (): Refused => new Refused(t('{0} is already in check at {1}.', item.name, place.name));
    if (row.recordId !== null && row.recordId !== 0) {
        const group = namedGroup(change, item, all, row.recordId);
        if (group === here) throw already();
        return group;
    }
    if (row.recordId === null) {
        // One person or machine has it: it comes from there, also when others are on the shelf, as with every return by scan
        const [only, ...more] = others.filter((g) => !g.stays);
        if (only !== undefined && more.length === 0 && (only.mark === null || without === 0)) return only;
        if (only !== undefined) throw ask(change, item, others);
        if (without === 0 && here !== undefined) throw already();
        // Only parts that stay with a client are left
        if (without === 0 && others.length > 0) throw ask(change, item, others);
    }
    refuseUnlessWithout(change, item, row.quantity);
    return null;
}

/** Pieces of nobody go into check: a record of their own. No message, as nobody takes them. */
function startCheck(change: StockChange, itemId: number, quantity: number, place: Place, unit: RecordUnit | null): void {
    const item = itemOr(change, itemId);
    const { id } = insertRecord(change, {
        itemId, checkedOutBy: storedHolder(place.name), quantity, checkedOutAt: change.at, checkedInAt: null, isLost: false, notes: null,
        clientId: null, jobNumber: null, writtenOffAt: null, writtenOffBy: null, kitCheckoutId: null, unit, installedIn: null, comesBack: null,
    });
    run(change.db, 'INSERT INTO "CheckRecords" ("CheckoutRecordId", "LocationId") VALUES (?, ?)', int(id), int(place.id));
    setCheckedOut(change, item, item.checkedOut + quantity);
}

/**
 * Puts pieces into check at a place: from the person who has them, whose loan ends with its usual messages, from another check
 * place, out of a machine, or, without a record, from the shelf. The usual place never changes. The answer is the kit checkout
 * they came back from, if any.
 */
export function intoCheck(change: StockChange, item: StockItem, { records, mark, machine, quantity, unit }: Omit<Group, 'stays'>, place: Place): number | null {
    let kit: number | null = null;
    if (mark === null) {
        if (machine !== null) takeOut(change, item, records, null, place.name);
        else for (const record of records) {
            checkIn(change, record.id, null, { intoCheck: place.name });
            kit = record.kitCheckoutId;
        }
        startCheck(change, item.id, quantity, place, unit);
    } else for (const { id } of records) {
        run(change.db, 'UPDATE "CheckRecords" SET "LocationId" = ? WHERE "CheckoutRecordId" = ?', int(place.id), int(id));
        run(change.db, 'UPDATE "CheckoutRecords" SET "CheckedOutBy" = ? WHERE "Id" = ?', storedHolder(place.name), int(id));
    }
    change.log(CHECK_LOG.start, item.id, `${quantity}x '${itemText(item, { unit })}' put into check at '${place.name}'`);
    return kit;
}

/** Puts the pieces of a row without a serial number into check at a place. at: as for openGroups. */
export function handIn(change: StockChange, item: StockItem, row: { readonly quantity: number; readonly recordId: number | null }, place: Place, at: Where): number | null {
    if (item.type !== REUSABLE) throw new Refused(change.t('{0} is a consumable. Only reusable items can go into check.', item.name));
    const { quantity } = row, source = sourceOf(change, item, row, place, at);
    if (source === null) return intoCheck(change, item, { records: [], mark: null, machine: null, quantity, unit: null }, place);
    if (quantity > source.quantity) throw tooMany(change, source);
    const records = takeFrom(change, item, source, quantity, row.recordId);
    // One record keeps what it says of a number that was removed
    return intoCheck(change, item, { records, mark: source.mark, machine: source.machine, quantity, unit: records.length === 1 ? records[0]!.unit : null }, place);
}
