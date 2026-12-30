// One decision about something in check (#462, the view Review): it is fine and goes back to its usual place, or it is not and stays. What
// can be decided about is an entry of the worklist (waiting.ts): a piece with a serial number, or some of what an item without one has at one
// check place. Everything is booked by the functions that every other page books it with, in one transaction, and once for each request.
//
// Nothing of it makes a device available by itself: only "ok" releases, and "bad" leaves it in check whatever its new condition is kept at.
//
// "Not OK" can leave a record open and where it is, so an open record alone does not say that a colleague found the device broken since the page
// was read. So the page sends what it showed (seen), and a decision about something that is no longer so is refused. How many there are is
// not part of it: two people may release pieces of one group one after the other.
import { get, int, run } from '../db/db.ts';
import { isBlank, trimNet } from '../lib/dotnet-case.ts';
import type { Json } from '../lib/dotnet-json.ts';
import { Refused, type StockChange } from './change.ts';
import { isCheckPlace } from './check-places.ts';
import { intoCheck, tooMany } from './check.ts';
import { RECORD_COLUMNS, recordRow, type RecordRow } from './dto.ts';
import { openGroups, takeFrom, type Group } from './groups.ts';
import { placeOr, type Place } from './item-location.ts';
import type { StockItem } from './item-row.ts';
import { machinesNow } from './machines.ts';
import { release, reusableOf, type Booked } from './records.ts';
import { once } from './scan-requests.ts';
import { setCondition } from './unit-condition.ts';
import { unitById, type Condition } from './units.ts';
import { notesOf } from './waiting.ts';

/** A note as it is sent, and with what the record says already */
const NOTE_MAX = 500, NOTES_MAX = 2_000, QUANTITY_MAX = 1_000_000;

export interface Review {
    readonly requestId: string | null;
    /** Any record of the entry */
    readonly recordId: number;
    readonly quantity: number;
    /** ok: back to its usual place; bad: it stays in check. */
    readonly result: string | null;
    /** The piece has no condition any more. */
    readonly removeCondition: boolean;
    /** With bad: its new condition, the check place it goes to, and what is added to its notes; null: none */
    readonly conditionId: number | null;
    readonly locationId: number | null;
    readonly notes: string | null;
    /** What the page showed, null for none */
    readonly seenConditionId: number | null;
    readonly seenPlaceId: number | null;
    readonly seenNotes: string | null;
}

/** What no page of ours sends */
const invalid = ({ t }: StockChange): Refused => new Refused(t('The request is not valid.'));
const outOfDate = ({ t }: StockChange): Refused => new Refused(t('This page is out of date. Reload it and try again.'));
const tooLong = ({ t }: StockChange, most: number): Refused => new Refused(t('The notes can have at most {0} characters.', most));

function checkValues(change: StockChange, { recordId, quantity, result, conditionId, locationId, notes }: Review): void {
    if ([recordId, quantity, conditionId, locationId].some((n) => n !== null && n < 1) || quantity > QUANTITY_MAX || (result !== 'ok' && result !== 'bad')) throw invalid(change);
    if (notes !== null && notes.length > NOTE_MAX) throw tooLong(change, NOTE_MAX);
}

/** What the entry of this record is now; refused when it is not in check any more, also when an order has it. */
function groupInCheck(change: StockChange, recordId: number): { item: StockItem; group: Group; place: Place | null } {
    const { db, t } = change, gone = (): Refused => new Refused(t('No longer in check.'));
    const row = get(db, `SELECT ${RECORD_COLUMNS} FROM "CheckoutRecords" AS "r" WHERE "r"."Id" = ? AND "r"."CheckedInAt" IS NULL AND "r"."IsLost" = 0`, int(recordId));
    if (row === undefined) throw gone();
    const item = reusableOf(change, recordRow(row)), group = openGroups(db, item.id, machinesNow(db, [item.id])).find((g) => g.records.some((r) => r.id === recordId));
    if (group === undefined || group.mark === null || group.mark.order !== undefined) throw gone();
    const { id, name } = group.mark;
    return { item, group, place: id === null ? null : { id, name: name! } };
}

/** The note comes below what the record says already. */
function addNote(change: StockChange, { id, notes }: RecordRow, note: string): void {
    const next = isBlank(notes) ? note : `${notes!}\n${note}`;
    if (next.length > NOTES_MAX) throw tooLong(change, NOTES_MAX);
    run(change.db, 'UPDATE "CheckoutRecords" SET "Notes" = ? WHERE "Id" = ?', next, int(id));
}

const oldest = (records: readonly RecordRow[]): RecordRow =>
    records.reduce((a, b) => (b.checkedOutAt < a.checkedOutAt || (b.checkedOutAt === a.checkedOutAt && b.id < a.id) ? b : a));

/** It stays in check: exactly what was sent is written, and where that leaves it is the answer. */
function stay(change: StockChange, { item, group, place }: ReturnType<typeof groupInCheck>, { recordId, quantity, removeCondition, conditionId, locationId, notes }: Review, before: Condition | null): Json {
    const { db, t } = change, { unit } = group, note = isBlank(notes) ? null : trimNet(notes!);
    if (conditionId === null && !removeCondition && locationId === null && note === null) throw new Refused(t('Choose a condition or a check place, or write a note.'));
    const to = locationId === null ? place : placeOr(change, locationId);
    if (locationId !== null && !isCheckPlace(db, locationId)) throw new Refused(t("'{0}' is no longer a check place. Scan its label again.", to!.name));

    const condition = conditionId === null && !removeCondition ? before : setCondition(change, { id: unit!.id, conditionId }).condition;
    let records = group.records;
    if (to !== null && to.id !== place?.id) {
        records = takeFrom(change, item, group, quantity, recordId);
        // As a hand-in does (check.ts): one record keeps what it says of a number that was removed
        intoCheck(change, item, { records, mark: group.mark, machine: null, quantity, unit: records.length === 1 ? records[0]!.unit : null }, to);
    }
    const about = oldest(records);
    if (note !== null) addNote(change, about, note);
    const said = records.map(({ id, notes: old }) => (id === about.id && note !== null ? notesOf([old, note]) : old));
    return { recordId: about.id, place: to === null ? null : { ...to }, condition: condition === null ? null : { ...condition }, notes: notesOf(said) };
}

/** released: the answer of a release, as any other return has it (modules/stock/book-routes.ts), which can be undone in the same way. */
export function review(change: StockChange, input: Review, released: (booked: Booked) => Json): Json {
    checkValues(change, input);
    const { recordId, quantity, result, removeCondition, conditionId, locationId, notes, seenConditionId, seenPlaceId, seenNotes } = input;
    return once(change, input.requestId, `review ${recordId}`, () => {
        const found = groupInCheck(change, recordId), { item, group, place } = found, { unit } = group;
        if (quantity > group.quantity) throw tooMany(change, group);
        const condition = unit === null ? null : unitById(change.db, unit.id)!.condition;
        if ((condition?.id ?? null) !== seenConditionId || (place?.id ?? null) !== seenPlaceId || notesOf(group.records.map((r) => r.notes)) !== seenNotes)
            throw new Refused(change.t('This entry was changed in the meantime. Open it again.'));
        // Only a piece with a number has a condition
        if (unit === null && (conditionId !== null || removeCondition) || conditionId !== null && removeCondition) throw outOfDate(change);
        if (result === 'bad') return stay(change, found, input, condition) as object;
        if (conditionId !== null || locationId !== null || !isBlank(notes)) throw outOfDate(change);
        if (removeCondition) setCondition(change, { id: unit!.id, conditionId: null });
        // A note can be about those that stay, as nobody can say which pieces it means: those without one go first
        const records = group.records.toSorted((a, b) => Number(!isBlank(a.notes)) - Number(!isBlank(b.notes)));
        return released({ record: release(change, item, takeFrom(change, item, { ...group, records }, quantity, null), null), item }) as object;
    }) as Json;
}
