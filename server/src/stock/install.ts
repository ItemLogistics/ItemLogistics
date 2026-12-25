// What is refused because of the parts in a machine (#11, machines.ts): a machine with something inside is not deleted, not
// written off and keeps its number, or its parts would be in nothing; and no machine gets into itself. Installing is in
// move-install.ts.
import { Refused, type StockChange } from './change.ts';
import type { Db } from '../db/sqlite.ts';
import type { MachineRef, RecordRow } from './dto.ts';
import { itemById, type StockItem } from './item-row.ts';
import { countsIn, machineOf, machinesAround, unsaidTop } from './machines.ts';
import { FreePlaces } from './unit-places.ts';
import { freePieces, itemText, pieceCounts, stillOutSince } from './units.ts';

/** Refuses while something is in the machine; the lost parts only count when nothing else is left, as they cannot be taken out. */
export function refuseFilled({ db, t }: StockChange, ref: MachineRef): void {
    const { installed, lost, text } = countsIn(db, ref);
    if (installed + lost === 0) return;
    const name = machineOf(db, ref)?.text ?? text;
    if (installed === 1) throw new Refused(t('{0} part is still installed in {1}. Take it out first.', installed, name));
    if (installed > 1) throw new Refused(t('{0} parts are still installed in {1}. Take them out first.', installed, name));
    if (lost === 1) throw new Refused(t('{0} lost part is still listed in {1}. Mark it as found and take it out, or write it off.', lost, name));
    throw new Refused(t('{0} lost parts are still listed in {1}. Mark them as found and take them out, or write them off.', lost, name));
}

type Into = { readonly ref: MachineRef; readonly text: string };
const insideOf = ({ t }: StockChange, what: string, { text }: Into): Refused => new Refused(t('{0} cannot be installed in {1}, because {1} is inside {0}.', what, text));

/** Refuses a numbered piece (what: its name) that would be inside itself: it is the machine, or that machine is in it, at any depth. */
export function refuseCircle(change: StockChange, unitId: number, what: string, machine: Into): void {
    const { ref: { kind, id } } = machine;
    if (kind !== 'own') return;
    if (id === unitId) throw new Refused(change.t('{0} cannot be installed in itself.', what));
    if (machinesAround(change.db, id).has(unitId)) throw insideOf(change, what, machine);
}

/**
 * The same for pieces that are out without a number, on these records: one of them is the machine, or the one it is in, when
 * there are not enough others they can be. The others are the pieces without a number, and the free ones that did not come
 * back since the loan began. It needs an item with numbered pieces.
 */
export function refuseItself(change: StockChange, item: StockItem, records: readonly RecordRow[], machine: Into): void {
    const { db } = change, top = records.length === 0 ? null : unsaidTop(db, machine.ref);
    if (top === null || top.itemId !== item.id) return;
    const without = Math.max(0, item.quantity - pieceCounts(db, item)!.active), others = freePieces(db, item.id).filter((piece) => piece.id !== top.id);
    let taken = 0;
    // The oldest loan has the fewest to choose from
    for (const record of [...records].sort((a, b) => (a.checkedOutAt < b.checkedOutAt ? -1 : Number(a.checkedOutAt > b.checkedOutAt)))) {
        taken += record.quantity;
        if (taken > without + others.filter(({ back }) => stillOutSince(back, record.checkedOutAt)).length) refuseCircle(change, top.id, itemText(item, { unit: top }), machine);
    }
}

/**
 * Whether a machine can be anywhere at all. It cannot when each piece without a number that the outermost one may be is inside that
 * one itself, directly or by way of other machines of which the same is true, and others need the shelf. strict: as for
 * FreePlaces. seen: those looked at already.
 */
export function hasPlace(db: Db, ref: MachineRef, strict: boolean, seen: Set<number> = new Set()): boolean {
    const top = unsaidTop(db, ref), item = top === null ? null : itemById(db, top.itemId);
    if (top === null || item === null) return true;
    if (seen.has(top.id)) return false;
    seen.add(top.id);
    return new FreePlaces(db, item, undefined, strict).machines(top.id).some((id) => id === null || hasPlace(db, { kind: 'own', id }, strict, seen));
}

/** Refuses what was just installed when the machine is now certainly inside itself, though no number says so. strict: how it had a place before. */
export function refuseNoPlace(change: StockChange, what: string, machine: Into, strict: boolean): void {
    if (!hasPlace(change.db, machine.ref, strict)) throw insideOf(change, what, machine);
}
