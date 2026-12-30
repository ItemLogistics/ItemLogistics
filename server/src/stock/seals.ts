// What is done with a seal itself (#460): it is put on a case or a server, looked at, or opened, and a wrong answer or a wrong number can be taken
// back for a few minutes. A number is used once and never again, whatever becomes of its piece; only a number that was typed wrong is free again, as
// that seal still lies in the drawer. What a return and a change inside need of it is in seal-rules.ts and seal-return.ts.
//
// A piece is sealed on the shelf, in check, or set aside in a prepared order, and only while there is a check place to go to when it comes back
// broken. A free piece can be one of those that are out without a number, as a kit takes them by count: then it is asked where it was, as when it
// is set aside in an order (whereFrom in order-add.ts).
import { all, get, insert, int, run, type Db } from '../db/db.ts';
import { moment } from '../lib/ef-date.ts';
import { isBlank, trimNet } from '../lib/dotnet-case.ts';
import { Question, Refused, type StockChange } from './change.ts';
import { intoCheck } from './check.ts';
import { checkPlaces, isMarked, orderOf } from './check-places.ts';
import { codeForms } from './code-forms.ts';
import type { RecordRow } from './dto.ts';
import { groupWithout, openGroups } from './groups.ts';
import type { Place } from './item-location.ts';
import type { StockItem } from './item-row.ts';
import { int32 } from './items.ts';
import { labelledId } from './location-label.ts';
import { machinesNow, whereIs } from './machines.ts';
import { linkIn } from './move-unit.ts';
import { numbersInUse } from './numbers.ts';
import { whereFrom } from './order-add.ts';
import { itemOr } from './records.ts';
import { UNDO_MS } from './reopen.ts';
import { changedInside, changedSince, currentSeal, isUsed, lastSeal, lostInside, sealById, sealOf, type Seal, type SealNow } from './seal-read.ts';
import { answerSeal, askedAbout, endSeal, noCheckPlace, sealChanged, sealPlace } from './seal-rules.ts';
import { refuseUnlessReusable, SERIAL_MAX, UNPRINTABLE } from './unit-edit.ts';
import { notOnShelf, pieceOf, refuseUnlessFree, refuseUnlessOnShelf } from './unit-write.ts';
import { freeAndAvailable, itemText, openRecordOf, serialKey, unitById, type Unit } from './units.ts';

/** A piece whose seal something is done with. */
interface Sealed {
    readonly item: StockItem;
    readonly piece: Unit;
    readonly seal: Seal;
    /** Case (S/N C1) */
    readonly what: string;
}

const pieceWith = (change: StockChange, piece: Unit): Omit<Sealed, 'seal'> => {
    const item = itemOr(change, piece.itemId);
    return { item, piece, what: itemText(item, { unit: piece }) };
};

/** The seal a page names, with its piece; refused when that has none that counts any more. */
function sealedOr(change: StockChange, sealId: number): Sealed {
    const seal = sealById(change.db, sealId), piece = seal === null ? null : unitById(change.db, seal.unitId);
    if (seal === null || piece === null || piece.retired) throw new Refused(change.t('This seal number is no longer valid.'));
    return { ...pieceWith(change, piece), seal };
}

/** The same, refused unless the seal is on the piece now. */
function onNow(change: StockChange, sealId: number): Sealed {
    const sealed = sealedOr(change, sealId);
    if (currentSeal(change.db, sealed.piece.id)?.id !== sealId) throw sealChanged(change, sealed.what);
    return sealed;
}

/** A seal number as it is stored, by the rules of a serial number (unit-edit.ts). */
function numberText({ t }: StockChange, entered: string | null): string {
    if (isBlank(entered)) throw new Refused(t('Enter or scan a seal number.'));
    const number = trimNet(entered!);
    if (number.length > SERIAL_MAX) throw new Refused(t('A seal number can have at most {0} characters.', SERIAL_MAX));
    if (number.includes(';')) throw new Refused(t('The number cannot contain a semicolon.'));
    if (UNPRINTABLE.test(number)) throw new Refused(t('The number contains characters that cannot be printed.'));
    return number;
}

/** Whether a scan of this number would find something else: an item, a piece by either of its numbers, a client, one of their machines, or the label of a location. */
function isOtherCode(db: Db, number: string): boolean {
    // numbersInUse gives every number there is when one asked about is not ASCII
    const forms = codeForms(number), used = numbersInUse(db, forms), has = (sql: string): boolean => forms.some((form) => get(db, sql, serialKey(form)) !== undefined);
    return labelledId(number) !== null || forms.some((form) => used.has(serialKey(form))) || has('SELECT 1 FROM "ItemUnits" WHERE "AssetKey" = ?')
        || has('SELECT 1 FROM "ClientMachines" WHERE "NumberKey" = ? LIMIT 1 -- any order');
}

/**
 * Where a free piece is: on a record in check without a number, which gets it, or on the shelf (null). recordId: what was said about it, as for setAside
 * (order-add.ts). nowhere: the refusal when nothing of its item is available, so that it is neither.
 */
function placeOfFree(change: StockChange, { item, piece }: Pick<Sealed, 'item' | 'piece'>, recordId: number | null, nowhere: () => Refused): RecordRow | null {
    const { db } = change, isThere = freeAndAvailable(db, item, piece);
    if (!isThere && !openGroups(db, item.id, machinesNow(db, [item.id])).some((g) => groupWithout(g) && g.mark !== null)) throw nowhere();
    const { group, before } = whereFrom(change, item, piece, recordId);
    if (group === null && !isThere) throw nowhere();
    if (group === null) return null;
    // Somebody or a machine has it: refused as in a checkout
    if (group.mark === null) refuseUnlessOnShelf(change, item, piece, group.records[0]!.id, before.free.get(piece.id)!.can);
    return linkIn(change, item, piece, group, recordId, before);
}

export interface PutSeal {
    readonly unitId: number;
    readonly number: string | null;
    /** Where a free piece was: its record in check, 0: on the shelf; null: not said. */
    readonly recordId: number | null;
}

/** A piece gets a seal. */
export function putSeal(change: StockChange, { unitId, number: entered, recordId }: PutSeal): SealNow {
    const { db, t } = change, number = numberText(change, entered), on = pieceWith(change, pieceOf(change, null, unitId)), { item, piece, what } = on;
    refuseUnlessReusable(change, item);
    const now = currentSeal(db, piece.id);
    if (now !== null) throw new Refused(t('{0} is sealed already ({1}).', what, now.number));
    if (isUsed(db, number)) throw new Refused(t('{0} was used before. Every seal needs a new number.', number));
    if (isOtherCode(db, number)) throw new Refused(t('{0} is already in use as another code.', number));
    if (checkPlaces(db).size === 0) throw noCheckPlace(change, what);
    if (lostInside(db, piece.id)) throw new Refused(t('A part in {0} is marked as lost. Mark it as found or write it off first.', what));
    const open = openRecordOf(db, piece.id), nowhere = (): Refused => new Refused(t('{0} can only be sealed on the shelf or in check.', what));
    if (open === null) placeOfFree(change, on, recordId, nowhere);
    else if (open.isLost || !isMarked(db, open.id)) throw nowhere();

    // One that was still on it when the piece was removed: it is brought back, and has no seal until now
    for (const row of all(db, 'SELECT "Id", "Number" FROM "Seals" WHERE "UnitId" = ? AND "EndedAt" IS NULL ORDER BY "Id"', int(piece.id)))
        endSeal(change, item, piece, { id: int32(row['Id'], 'Id'), number: String(row['Number']) }, 'Opened');
    insert(db, 'INSERT INTO "Seals" ("UnitId", "Number", "NumberKey", "SealedAt", "SealedBy", "LookedAt", "LookedBy") VALUES (?1, ?2, ?3, ?4, ?5, ?4, ?5)',
        int(piece.id), number, serialKey(number), change.at, change.actor.username);
    change.log('SealPut', item.id, `'${what}' sealed with '${number}'`);
    return sealOf(db, piece.id)!;
}

export interface LookAt {
    readonly sealId: number;
    /** null: not said, so it is asked */
    readonly isIntact: boolean | null;
    /** The check place for a piece on the shelf whose seal is not intact; null: the only one there is. */
    readonly placeId: number | null;
    /** As for putSeal */
    readonly recordId: number | null;
}

/** Refuses a piece that is on loan or lost, or in a machine that is: its return asks for the seal. */
function refuseAway(change: StockChange, piece: Unit): void {
    const { chain, state } = whereIs(change.db, { kind: 'own', id: piece.id }), outermost = chain.at(-1);
    if (state !== 'out' && state !== 'lost') return;
    refuseUnlessFree(change, (outermost?.ref.kind === 'own' ? unitById(change.db, outermost.ref.id) : null) ?? piece);
}

/** Somebody looks at the seal of a piece that is at home. When it is broken, a piece from the shelf goes into check. inCheck: where it is then. The question has the places only when it can go there. */
export function lookAt(change: StockChange, { sealId, isIntact, placeId, recordId }: LookAt): { readonly seal: SealNow; readonly inCheck?: Place } {
    const { db, t } = change, sealed = onNow(change, sealId), { item, piece, seal, what } = sealed;
    refuseAway(change, piece);
    const record = openRecordOf(db, piece.id) ?? placeOfFree(change, sealed, recordId, () => notOnShelf(change, item, piece));
    if (isIntact === null) {
        const { places, ...asked } = askedAbout(change, seal);
        throw new Question(t('{0} is sealed. Is the seal intact? Reload this page to answer.', what), 'seal', undefined, undefined, undefined, record === null ? { ...asked, places: places! } : asked);
    }
    if (record !== null && !isIntact) {
        if (orderOf(db, record.id) !== null) throw new Refused(t('Take it out of the prepared order first.'));
        if (!isMarked(db, record.id)) refuseUnlessFree(change, piece);
    }
    answerSeal(change, item, piece, { sealId, isIntact });
    if (isIntact || record !== null) return { seal: sealOf(db, piece.id)! };
    const place = sealPlace(change, what, seal, placeId);
    intoCheck(change, item, { records: [], mark: null, machine: null, quantity: 1, unit: { id: piece.id, serialNumber: piece.serialNumber } }, place);
    return { seal: sealOf(db, piece.id)!, inCheck: place };
}

/** Somebody opens a piece on purpose. It stays where it is. */
export function openSeal(change: StockChange, sealId: number): SealNow {
    const { item, piece, seal } = onNow(change, sealId);
    endSeal(change, item, piece, seal, 'Opened');
    return sealOf(change.db, piece.id)!;
}

const isRecent = (at: string, now: Date): boolean => now.getTime() - moment(at).ms <= UNDO_MS;

/**
 * Whether the answer that a seal is broken can still be taken back: only in the check that began with that answer, or was there already, and only while
 * nothing inside was changed. TouchedAt says that for what makes no record, the records for what was booked while nobody asked.
 */
export function canBeIntact(db: Db, seal: Seal, now: Date): boolean {
    const { id, unitId, outcome, endedAt, touchedAt } = seal;
    if (outcome !== 'Broken' || endedAt === null || touchedAt !== null || !isRecent(endedAt, now) || lastSeal(db, unitId)?.id !== id) return false;
    const record = openRecordOf(db, unitId);
    return record !== null && !record.isLost && isMarked(db, record.id) && orderOf(db, record.id) === null && record.checkedOutAt <= endedAt && !changedInside(db, unitId, endedAt);
}

/** Whether a number can still be taken back as a wrong one: nobody looked at the seal since, and nothing was booked of its piece or inside it. */
export function canBeWrong(db: Db, { id, unitId, sealedAt, lookedAt }: Seal, now: Date): boolean {
    return isRecent(sealedAt, now) && lookedAt === sealedAt && currentSeal(db, unitId)?.id === id && !changedSince(db, unitId, sealedAt) && !changedInside(db, unitId, sealedAt);
}

const tooLate = ({ t }: StockChange): Refused => new Refused(t('This can no longer be undone.'));

/** The answer "broken" was a wrong press. The piece stays in check. */
export function intactAfterAll(change: StockChange, sealId: number): SealNow {
    const { db } = change, { item, piece, seal, what } = sealedOr(change, sealId);
    if (!canBeIntact(db, seal, change.now)) throw tooLate(change);
    run(db, 'UPDATE "Seals" SET "EndedAt" = NULL, "EndedBy" = NULL, "Outcome" = NULL, "LookedAt" = ?, "LookedBy" = ? WHERE "Id" = ?', change.at, change.actor.username, int(seal.id));
    change.log('SealIntactAgain', item.id, `Seal '${seal.number}' of '${what}' is intact after all`);
    return sealOf(db, piece.id)!;
}

/** The number was a wrong one: its row goes, and the number is free again. */
export function wrongNumber(change: StockChange, sealId: number): void {
    const { item, seal, what } = sealedOr(change, sealId);
    if (!canBeWrong(change.db, seal, change.now)) throw tooLate(change);
    run(change.db, 'DELETE FROM "Seals" WHERE "Id" = ?', int(seal.id));
    change.log('SealWrongNumber', item.id, `Seal number '${seal.number}' of '${what}' was wrong and is free again`);
}
