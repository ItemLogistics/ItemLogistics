// The check place (#9): returned items are put into it, the loan ends, and the pieces are not available until somebody says they
// are fine. Pieces in check are on a checkout record like those a person has, with a mark (CheckRecords, check-places.ts), so the
// counters stay the sum of the open records.
//
// Every hand-in makes a record of its own, so that a button releases it, or marks it lost, alone. Nobody is asked to tell two of
// them apart: all open records in check of one item at one place are one group, and every other open record is a group of its
// own. A record named in a list stands for its whole group. scan-list-core.js has the same rules, to say what a row will do.
import { all, int, run, type Db } from '../db/sqlite.ts';
import { Refused, type StockChange } from './change.ts';
import { CHECK_LOG, marksOf, storedHolder, type Mark } from './check-places.ts';
import { RECORD_COLUMNS, recordRow, type RecordRow, type RecordUnit } from './dto.ts';
import type { Place } from './item-location.ts';
import { availableOf, type StockItem } from './item-row.ts';
import { REUSABLE } from './items.ts';
import { insertRecord, splitOff } from './record-rows.ts';
import { checkIn, itemOr, setCheckedOut } from './records.ts';
import { itemText } from './units.ts';

export interface Group {
    /** The oldest first */
    readonly records: readonly RecordRow[];
    /** Where they are in check; null for the record of a person. */
    readonly mark: Mark | null;
    readonly quantity: number;
}

/** The records of an item that are out, as groups; marks whose location is gone count as one place. */
export function openGroups(db: Db, itemId: number): Group[] {
    const marks = marksOf(db, itemId), held = new Map<number | null, RecordRow[]>();
    const groups: { records: RecordRow[]; mark: Mark | null }[] = [];
    for (const record of all(db, `SELECT ${RECORD_COLUMNS} FROM "CheckoutRecords" AS "r"
        WHERE "r"."InventoryItemId" = ? AND "r"."CheckedInAt" IS NULL AND "r"."IsLost" = 0 ORDER BY "r"."CheckedOutAt", "r"."Id"`, int(itemId)).map(recordRow)) {
        const mark = marks.get(record.id) ?? null, known = mark === null ? undefined : held.get(mark.id);
        if (known !== undefined) {
            known.push(record);
            continue;
        }
        const records = [record];
        groups.push({ records, mark });
        if (mark !== null) held.set(mark.id, records);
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
const ask = (change: StockChange, item: StockItem, groups: readonly Group[]): Refused => new Refused(groups.every((g) => g.mark === null)
    ? change.t('Several people have {0}. Choose whose it is.', item.name)
    : change.t('Some pieces of {0} are in check. Choose which ones are meant.', item.name));

/** The only group, of at least one. */
export function chosenGroup(change: StockChange, item: StockItem, groups: readonly Group[]): Group {
    if (groups.length > 1) throw ask(change, item, groups);
    return groups[0]!;
}

export const tooMany = (change: StockChange, { records, mark, quantity }: Group): Refused => new Refused(mark === null
    ? change.t('{0} has only {1} of them.', records[0]!.checkedOutBy, quantity)
    : change.t('Only {0} in check at {1}.', quantity, mark.name ?? '-'));

/** Records with this many pieces of a group: the named one first, then the oldest; the last one is split if it has more. */
export function takeFrom(change: StockChange, group: Group, quantity: number, recordId: number | null): RecordRow[] {
    const taken: RecordRow[] = [];
    let left = quantity;
    for (const record of [...group.records].sort((a, b) => Number(b.id === recordId) - Number(a.id === recordId))) {
        if (left === 0) break;
        const part = left < record.quantity ? splitOff(change, record, left) : record;
        taken.push(part);
        left -= part.quantity;
    }
    if (left > 0) throw new RangeError(`${left} pieces are missing`);
    return taken;
}

/** Where the pieces of a row come from: a group, or the shelf (null). */
function sourceOf(change: StockChange, item: StockItem, row: { readonly quantity: number; readonly recordId: number | null }, place: Place): Group | null {
    const { t } = change, available = availableOf(item);
    const all = openGroups(change.db, item.id), here = all.find((g) => g.mark?.id === place.id), others = all.filter((g) => g !== here);
    const already = (): Refused => new Refused(t('{0} is already in check at {1}.', item.name, place.name));
    if (row.recordId !== null && row.recordId !== 0) {
        const group = namedGroup(change, item, all, row.recordId);
        if (group === here) throw already();
        return group;
    }
    if (row.recordId === null) {
        // One person has it: theirs comes back, also when others are on the shelf, as with every return by scan
        if (others.length === 1 && (others[0]!.mark === null || available === 0)) return others[0]!;
        if (others.length > 0) throw ask(change, item, others);
        if (available === 0 && here !== undefined) throw already();
    }
    if (available < row.quantity) throw new Refused(t('Only {0} available. Cannot check out {1}.', available, row.quantity));
    return null;
}

/** Pieces of nobody go into check: a record of their own. No message, as nobody takes them. */
function startCheck(change: StockChange, itemId: number, quantity: number, place: Place, unit: RecordUnit | null): void {
    const item = itemOr(change, itemId);
    const { id } = insertRecord(change, {
        itemId, checkedOutBy: storedHolder(place.name), quantity, checkedOutAt: change.at, checkedInAt: null, isLost: false, notes: null,
        clientId: null, jobNumber: null, writtenOffAt: null, writtenOffBy: null, kitCheckoutId: null, unit,
    });
    run(change.db, 'INSERT INTO "CheckRecords" ("CheckoutRecordId", "LocationId") VALUES (?, ?)', int(id), int(place.id));
    setCheckedOut(change, item, item.checkedOut + quantity);
}

/**
 * Puts the pieces of a row into check at a place: from the person who has them, whose loan ends with its usual messages, from the
 * shelf, or from another check place. The usual place never changes. The answer is the kit checkout they came back from, if any.
 */
export function handIn(change: StockChange, item: StockItem, row: { readonly quantity: number; readonly recordId: number | null }, place: Place): number | null {
    if (item.type !== REUSABLE) throw new Refused(change.t('{0} is a consumable. Only reusable items can go into check.', item.name));
    const { quantity } = row, source = sourceOf(change, item, row, place);
    let kit: number | null = null, unit: RecordUnit | null = null;
    if (source !== null) {
        if (quantity > source.quantity) throw tooMany(change, source);
        const records = takeFrom(change, source, quantity, row.recordId);
        if (records.length === 1) unit = records[0]!.unit; // a person's group is one record
        if (source.mark === null) for (const record of records) {
            checkIn(change, record.id, null, { intoCheck: place.name });
            kit = record.kitCheckoutId;
        } else for (const { id } of records) {
            run(change.db, 'UPDATE "CheckRecords" SET "LocationId" = ? WHERE "CheckoutRecordId" = ?', int(place.id), int(id));
            run(change.db, 'UPDATE "CheckoutRecords" SET "CheckedOutBy" = ? WHERE "Id" = ?', storedHolder(place.name), int(id));
        }
    }
    if (source === null || source.mark === null) startCheck(change, item.id, quantity, place, unit);
    change.log(CHECK_LOG.start, item.id, `${quantity}x '${itemText(item, { unit })}' put into check at '${place.name}'`);
    return kit;
}
