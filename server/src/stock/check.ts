// The check place (#9): returned items are put into it, the loan ends, and the pieces are not available until somebody says they
// are fine. Pieces in check are on a checkout record like those a person has, with a mark (CheckRecords, check-places.ts), so the
// counters stay the sum of the open records.
//
// Every hand-in makes a record of its own. Which of them belong together is in groups.ts. handIn is for the pieces without a
// number; a row about one with a number is in move-unit.ts.
import { int, run } from '../db/db.ts';
import { Refused, type StockChange } from './change.ts';
import { CHECK_LOG, storedHolder } from './check-places.ts';
import type { RecordUnit } from './dto.ts';
import { groupWithout, openGroups, takeFrom, type Group } from './groups.ts';
import type { Place } from './item-location.ts';
import { availableOf, type StockItem } from './item-row.ts';
import { REUSABLE } from './items.ts';
import { machineText, type Where } from './machines.ts';
import { insertRecord } from './record-rows.ts';
import { checkIn, itemOr, refuseUnlessWithout, setCheckedOut, takeOut } from './records.ts';
import { setAsideIn } from './unit-write.ts';
import { itemText, pieceCounts } from './units.ts';

/** The group with this record, to be booked; refused when none is open, and when it is set aside in a prepared order. */
export function namedGroup(change: StockChange, item: StockItem, groups: readonly Group[], recordId: number): Group {
    const group = groups.find((g) => g.records.some((r) => r.id === recordId));
    if (group === undefined) throw new Refused(change.t('This checkout of {0} is no longer open.', item.name));
    if (group.mark?.order !== undefined) throw setAsideIn(change, itemText(item, group), group.mark.order);
    return group;
}

/** Several readings are possible, and none is guessed. What is set aside in a prepared order is none of them, but says why nothing is left. */
export function ask(change: StockChange, item: StockItem, all: readonly Group[]): Refused {
    const groups = all.filter((g) => g.mark?.order === undefined), order = all[0]?.mark?.order;
    if (groups.length === 0 && order !== undefined) return setAsideIn(change, item.name, order);
    return new Refused(groups.some((g) => g.machine !== null)
        ? change.t('Some pieces of {0} are installed or with somebody. Choose which ones are meant.', item.name) : groups.every((g) => g.mark === null)
        ? change.t('Several people have {0}. Choose whose it is.', item.name)
        : change.t('Some pieces of {0} are in check. Choose which ones are meant.', item.name));
}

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
function startCheck(change: StockChange, itemId: number, quantity: number, place: Place, unit: RecordUnit | null, notes: string | null): void {
    const item = itemOr(change, itemId);
    const { id } = insertRecord(change, {
        itemId, checkedOutBy: storedHolder(place.name), quantity, checkedOutAt: change.at, checkedInAt: null, isLost: false, notes,
        clientId: null, jobNumber: null, writtenOffAt: null, writtenOffBy: null, kitCheckoutId: null, unit, installedIn: null, comesBack: null, installedFor: null, serviceId: null,
    });
    run(change.db, 'INSERT INTO "CheckRecords" ("CheckoutRecordId", "LocationId") VALUES (?, ?)', int(id), int(place.id));
    setCheckedOut(change, item, item.checkedOut + quantity);
}

/**
 * Puts pieces into check at a place: from the person who has them, whose loan ends with its usual messages, from another check
 * place, out of a machine, or, without a record, from the shelf. The usual place never changes. The answer is the kit checkout
 * they came back from, if any. notes: what somebody said about it, for the loan that ends and for the check.
 */
export function intoCheck(change: StockChange, item: StockItem, { records, mark, machine, quantity, unit }: Omit<Group, 'stays'>, place: Place, notes: string | null = null): number | null {
    let kit: number | null = null;
    if (mark?.order !== undefined) throw setAsideIn(change, itemText(item, { unit }), mark.order);
    if (mark === null) {
        if (machine !== null) takeOut(change, item, records, notes, place.name);
        else for (const record of records) {
            checkIn(change, record.id, notes, { intoCheck: place.name });
            kit = record.kitCheckoutId;
        }
        startCheck(change, item.id, quantity, place, unit, notes);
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
