// The rules of the seals (#460) inside the bookings. Whoever takes a sealed piece back, from a person or out of a machine, says whether its seal is
// intact; whoever wants to change what is inside opens the seal first. No page can forget it: a booking without the answer is refused, and nothing
// of it is saved. They count only while the module is on, but an answer that was sent counts always, as a list can have waited on a device.
//
// The answer is written before the booking, in the same change and so with the same time (answerSeal). That is how the booking knows it: a seal that
// was looked at in this very change was answered (guardReturn), so no function on the way to it has to hand it on.
//
// A release from check is no return and asks nothing. What is set aside in a prepared order never left the house.
import { int, run } from '../db/db.ts';
import { Question, Refused, type SealAsked, type StockChange } from './change.ts';
import { checkPlaces, isCheckPlace, placesInCheck } from './check-places.ts';
import type { MachineRef, RecordRow, RecordUnit } from './dto.ts';
import { itemById, type StockItem } from './item-row.ts';
import { machineOf, machinesAround } from './machines.ts';
import { currentSeal, lastSeal, mustCheck, needCheckPlace, sealsOn, type Outcome, type Seal } from './seal-read.ts';
import { itemText } from './units.ts';

type Named = Pick<StockItem, 'id' | 'name'>;

export interface SealAnswer {
    /** The seal the page asked about: an answer never counts for another one. */
    readonly sealId: number;
    readonly isIntact: boolean;
}

/** What a question about a seal says of it; with the places its piece can go to when it is broken. */
export const askedAbout = ({ db }: StockChange, { id, number, unitId }: Seal): SealAsked => ({ id, number, unitId, places: placesInCheck(db) });

export const sealChanged = ({ t }: StockChange, what: string): Refused => new Refused(t('The seal of {0} was changed in the meantime. Scan it again.', what));

/** The piece was sealed and is open, so nobody knows what is in it. */
export const isOpen = ({ t }: StockChange, what: string): Refused => new Refused(t('{0} was sealed and is open. It has to go to a check place first.', what));

export const noCheckPlace = ({ t }: StockChange, what: string): Refused => new Refused(t('There is no check place for {0}. An administrator can add one under Settings > Locations.', what));

/** A seal is over, for good. */
export function endSeal(change: StockChange, item: Named, piece: RecordUnit, { id, number }: Pick<Seal, 'id' | 'number'>, outcome: Outcome): void {
    run(change.db, 'UPDATE "Seals" SET "EndedAt" = ?, "EndedBy" = ?, "Outcome" = ? WHERE "Id" = ?', change.at, change.actor.username, outcome, int(id));
    const what = itemText(item, { unit: piece });
    if (outcome === 'Broken') change.log('SealBroken', item.id, `Seal '${number}' of '${what}' is broken`);
    else change.log('SealOpened', item.id, `Seal '${number}' of '${what}' opened`);
}

/** Somebody looked at the seal of a piece. Refused when it is not the one that is on it now, so a page that is out of date books nothing. */
export function answerSeal(change: StockChange, item: Named, piece: RecordUnit, { sealId, isIntact }: SealAnswer): void {
    const seal = currentSeal(change.db, piece.id);
    if (seal === null || seal.id !== sealId) throw sealChanged(change, itemText(item, { unit: piece }));
    if (isIntact) run(change.db, 'UPDATE "Seals" SET "LookedAt" = ?, "LookedBy" = ? WHERE "Id" = ?', change.at, change.actor.username, int(seal.id));
    else endSeal(change, item, piece, seal, 'Broken');
}

/** The pieces of a record come back from a person or out of a machine: refused while nobody said whether their seal is intact, and when what was sealed is open and does not go into check. */
export function guardReturn(change: StockChange, item: Named, record: RecordRow, isIntoCheck: boolean): void {
    const { db, t } = change, { unit } = record;
    if (unit === null || !sealsOn(db)) return;
    const seal = currentSeal(db, unit.id), what = itemText(item, record);
    if (seal !== null && seal.lookedAt !== change.at) throw new Question(t('{0} is sealed. Is the seal intact? Reload this page to answer.', what), 'seal', undefined, undefined, undefined, askedAbout(change, seal));
    if (seal === null && !isIntoCheck && mustCheck(db, record)) throw isOpen(change, what);
}

/**
 * Something goes into a machine, comes out of it or is lost in it. That opens the machine and every one it is in, so none of them may be sealed. One
 * whose seal was found broken before is changed now: that answer can no longer be taken back (seals.ts).
 */
export function guardInside(change: StockChange, machine: MachineRef): void {
    const { db, t } = change;
    if (machine.kind !== 'own' || !sealsOn(db)) return;
    for (const id of [...machinesAround(db, machine.id)].sort((a, b) => Number(b === machine.id) - Number(a === machine.id) || a - b)) {
        const seal = lastSeal(db, id);
        if (seal === null) continue;
        if (seal.endedAt === null) throw new Question(t('{0} is sealed ({1}). Open the seal first.', machineOf(db, { kind: 'own', id })?.text ?? '', seal.number), 'openSeal', undefined, undefined, undefined,
            { id: seal.id, number: seal.number, unitId: id });
        if (seal.outcome === 'Broken' && seal.touchedAt === null) run(db, 'UPDATE "Seals" SET "TouchedAt" = ? WHERE "Id" = ?', change.at, int(seal.id));
    }
}

/** Where a piece goes whose seal is not intact: the check place that was chosen, else the only one there is. seal: its last one; hasEnded: nobody has to say whether it is intact. */
export function sealPlace(change: StockChange, what: string, seal: Seal, placeId: number | null, hasEnded = false): { readonly id: number; readonly name: string } {
    const asked: SealAsked = { ...askedAbout(change, seal), ...(hasEnded ? { mustCheck: true } : {}) }, places = asked.places!, [only, ...more] = places, chosen = places.find(({ id }) => id === placeId);
    if (only === undefined) throw noCheckPlace(change, what);
    if (chosen === undefined && more.length > 0) throw new Question(change.t('Choose a check place for {0}.', what), 'seal', undefined, undefined, undefined, asked);
    const { id, name } = chosen ?? only;
    return { id, name };
}

/** A record that comes back with others, where nobody can say whether its seal is intact: refused when its piece is sealed, or has to go to a check place. */
export function refuseSealed(change: StockChange, record: RecordRow): void {
    const { db, t } = change, { unit } = record;
    if (unit === null || !sealsOn(db) || (currentSeal(db, unit.id) === null && !mustCheck(db, record))) return;
    throw new Refused(t('{0} is sealed. Return it on its own first.', itemText({ name: itemById(db, record.itemId)?.name ?? '' }, record)));
}

/** Why there is less to take by count than the page shows. sealed: freeSealed (seal-read.ts) */
export const sealedText = ({ t }: Pick<StockChange, 't'>, sealed: number): string => t('{0} of the available pieces are sealed. Open the seal first.', sealed);

/** The last check place stays as long as something is sealed: a piece whose seal is broken would have nowhere to go, and only the wrong answer could be booked. */
export function refuseLastCheckPlace(change: StockChange, location: number): void {
    const { db, t } = change;
    if (sealsOn(db) && isCheckPlace(db, location) && checkPlaces(db).size === 1 && needCheckPlace(db)) throw new Refused(t('Sealed items need a check place. Add another one first.'));
}
