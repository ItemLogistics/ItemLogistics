// What comes back with a seal (#460): one piece (comeBack), or the rows of a scanned list (answerRows). The answer whether the seal is intact is
// written first (seal-rules.ts). Then it is known where the piece goes: an intact one into stock, a broken one, and one that was opened while it was
// out, to a check place, and its usual place stays as it is.
//
// An answer that was sent counts also while the module is off: a broken case is not put into stock because somebody switched it off meanwhile.
import { Question, type StockChange } from './change.ts';
import { intoCheck } from './check.ts';
import { isMarked } from './check-places.ts';
import type { Place } from './item-location.ts';
import { itemById, type StockItem } from './item-row.ts';
import { REUSABLE } from './items.ts';
import type { ScanList, ScanRow, Target } from './move.ts';
import { cannotInstall, returnOf, type Before } from './move-unit.ts';
import { checkIn, openRecord, returnable, type Booked } from './records.ts';
import { inRow } from './scan-requests.ts';
import { goesToStock, outOfDate, type ScanView } from './scan-view.ts';
import { lastSeal, mustCheck, sealsOn } from './seal-read.ts';
import { answerSeal, askedAbout, isOpen, sealPlace, type SealAnswer } from './seal-rules.ts';
import { linkNamed } from './unit-write.ts';
import { itemText, unitById } from './units.ts';

interface Said {
    readonly sealId?: number | null;
    readonly sealIntact?: boolean | null;
}

/** What was said about a seal; null: nothing. Half of an answer is none a page sends. */
function answerIn(change: StockChange, { sealId = null, sealIntact = null }: Said): SealAnswer | null {
    if (sealId === null && sealIntact === null) return null;
    if (sealId === null || sealIntact === null) throw outOfDate(change);
    return { sealId, isIntact: sealIntact };
}

export interface ComeBack extends Said {
    readonly recordId: number;
    readonly notes: string | null;
    /** As for checkIn (records.ts) */
    readonly unitId: number | null;
    /** The check place for a piece whose seal is not intact; null: the only one there is. */
    readonly sealPlaceId?: number | null;
}

/** A return as checkIn books it. inCheck: the check place its piece is at now, when it could not go into stock. */
export interface CameBack extends Booked {
    readonly inCheck?: Place;
}

/**
 * The pieces of a record come back, as with checkIn. That one is asked first whether they still can: a return that is sent again after a lost answer
 * says that they are back already, and not that their seal was changed.
 */
export function comeBack(change: StockChange, input: ComeBack): CameBack {
    const { db } = change, { recordId, notes, unitId, sealPlaceId = null } = input, isSaid = input.sealId != null || input.sealIntact != null || sealPlaceId !== null;
    if (!isSaid && !sealsOn(db)) return checkIn(change, recordId, notes, { unitId });
    const { record: named, item } = returnable(change, recordId), answer = answerIn(change, input), isRelease = isMarked(db, named.id);
    // Nobody is asked about what is in check, and neither a broken seal nor a page that meant to bring it there may release it
    if (isRelease && (answer !== null || sealPlaceId !== null)) throw outOfDate(change);
    if (isRelease) return checkIn(change, recordId, notes, { unitId });

    const record = unitId !== null && named.unit?.id !== unitId ? linkNamed(change, item, named, unitId) : named, { unit } = record;
    if (answer !== null) {
        if (unit === null) throw outOfDate(change);
        answerSeal(change, item, unit, answer);
    }
    // Broken is said here and not read again, as the clock of a server can have been set back since the loan began
    if (unit === null || (answer?.isIntact !== false && !mustCheck(db, record))) return { ...checkIn(change, record.id, notes), ...(answer === null || notes === null ? {} : { notesBefore: record.notes }) };
    const place = sealPlace(change, itemText(item, record), lastSeal(db, unit.id)!, sealPlaceId, answer === null);
    intoCheck(change, item, { records: [record], mark: null, machine: record.installedIn, quantity: record.quantity, unit }, place, notes);
    return { record: openRecord(change, record.id), item, inCheck: place };
}

/** Where the piece of a row goes: where the list goes, back to its usual place, or to this check place. */
export type Goes = 'list' | 'stock' | Place;

/**
 * Writes the answers of a list, before its first row is booked, and says where each row goes. A row whose piece comes back sealed without an answer is
 * refused here, with its seal, so that nothing before it is booked for nothing. rows: with the piece each is about; items: as they were before the list.
 */
export function answerRows(change: StockChange, rows: readonly ScanRow[], { sealPlaceId = null }: ScanList, target: Target, view: ScanView | null, items: ReadonlyMap<number, Before | null>): Goes[] {
    const { db, t } = change, asks = sealsOn(db), known = new Map<number, StockItem | null>();
    const goesOf = (row: ScanRow): Goes => {
        const answer = answerIn(change, row), usual = view !== null && goesToStock(view, row) ? 'stock' : 'list';
        if (answer === null && !asks && sealPlaceId === null) return usual;
        // What somebody takes is no return
        if (row.unitId === null || target.person !== null) {
            if (answer !== null) throw outOfDate(change);
            return usual;
        }
        if (!known.has(row.itemId)) known.set(row.itemId, itemById(db, row.itemId));
        const item = known.get(row.itemId)!, piece = unitById(db, row.unitId), seal = lastSeal(db, row.unitId);
        // The booking says what is wrong with the piece
        if (item === null || item.type !== REUSABLE || piece === null || piece.retired || piece.itemId !== item.id || (answer === null && seal === null)) return usual;

        const what = itemText(item, { unit: piece }), record = returnOf(change, item, piece, row.recordId, items.get(item.id) ?? null, target.into?.machine ?? null);
        // Nothing comes back then, and the booking says why
        if (target.into !== null && cannotInstall(change, item, piece, row.recordId, record, target.into.machine)) return usual;
        if (answer !== null) answerSeal(change, item, piece, answer);
        else if (asks && record !== null && seal!.endedAt === null)
            throw new Question(t('{0} is sealed. Return it on its own and say whether the seal is intact.', what), 'seal', undefined, undefined, undefined, askedAbout(change, seal!));
        if (answer?.isIntact === false || (record !== null && mustCheck(db, record, piece.id))) {
            if (target.into !== null) throw isOpen(change, what);
            return target.check ? 'list' : sealPlace(change, what, lastSeal(db, piece.id)!, sealPlaceId, answer === null);
        }
        return target.check && record !== null && goesToStock(null, row) ? 'stock' : usual;
    };
    return rows.map((row, i) => inRow(i, () => goesOf(row)));
}
