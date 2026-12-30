// A row of a scanned list whose target is a machine (#11, machines.ts): its pieces are installed there, from wherever they are. A
// loan or a check they come from ends first, with its usual messages, and what was in another machine is taken out of it, so the
// history has both. Then they are on an open record of their own with a link to the machine: they count as checked out, are not
// available, and stay in the quantity. A consumable is used up instead.
//
// Pieces with a serial number are told apart (move-unit.ts). For the others the shelf comes first, then the only other place they
// can be from; those already in the machine are no source, and those that stay with a client only when the row names them.
import { jobNumber, jobSuffix } from './borrower.ts';
import { Refused, type StockChange } from './change.ts';
import { ask, namedGroup, tooMany } from './check.ts';
import { marksOf } from './check-places.ts';
import { consume } from './consume.ts';
import type { MachineRef, RecordUnit } from './dto.ts';
import { groupWithout, openGroups, takeFrom, type Group } from './groups.ts';
import { hasPlace, refuseItself, refuseNoPlace } from './install.ts';
import { availableOf, itemById, type StockItem } from './item-row.ts';
import { KIT, REUSABLE } from './items.ts';
import { answersIn, machineOf, needsAnswer, PART_LOG, sameMachine, withClient, type Machine, type Where } from './machines.ts';
import { partOf, pieceToInstall, type Before } from './move-unit.ts';
import { endAnswer, insertRecord } from './record-rows.ts';
import { checkIn, itemOr, refuseUnlessWithout, release, setCheckedOut, takeOut, tellInstalled } from './records.ts';
import { guardInside } from './seal-rules.ts';
import { inCheck, setAsideIn } from './unit-write.ts';
import { itemText, openRecordOf, pieceCounts } from './units.ts';

/** The machine of a list, the client it is with, and the job its parts are for. */
export interface MachineTarget {
    readonly machine: Machine;
    readonly clientId: number | null;
    readonly job: string | null;
    /** What was said about the parts, whether they come back; null when nobody had to say it */
    readonly comesBack: boolean | null;
    /** Where the machines were before the list */
    readonly at: Where;
}

/** The machine is with a client, and the list does not say whether its parts stay there or come back. */
export class AnswerMissing extends Refused {}

export interface InstallRow {
    readonly quantity: number;
    /** The open record they come from; 0: the shelf; null: the row does not say. */
    readonly recordId: number | null;
    readonly unitId: number | null;
}

/** Where the pieces of a row come from: open records, all in one place; none: the shelf. */
type Source = Pick<Group, 'records' | 'mark' | 'machine' | 'unit'>;
const SHELF: Source = { records: [], mark: null, machine: null, unit: null };

/** The machine a list names, with the answer for its parts, which are of these items. Where it is does not matter, unless nobody knows. */
export function machineTarget(change: StockChange, ref: MachineRef, { job, comesBack }: { readonly job: string | null; readonly comesBack: boolean | null },
    items: readonly number[], at: Where): MachineTarget {
    const { db, t } = change, machine = machineOf(db, ref);
    // A consumable has no numbered pieces; an older release can have left some
    if (machine === null || (machine.itemId !== null && itemById(db, machine.itemId)?.type !== REUSABLE)) throw new Refused(t('This machine no longer exists.'));
    if (ref.kind === 'own' && openRecordOf(db, ref.id)?.isLost === true) throw new Refused(t('S/N {0} is marked as lost. Mark it as found first.', machine.number));
    const asks = needsAnswer(db, at)(ref);
    // What is used up never comes back
    if (asks && comesBack === null && items.some((id) => itemById(db, id)?.type === REUSABLE)) throw new AnswerMissing(t('Do the parts stay there or come back?'));
    return { machine, clientId: at(ref).client?.id ?? null, job: jobNumber(job), comesBack: asks ? comesBack : null, at };
}

/** Where the pieces of a row without a serial number come from. */
function sourceOf(change: StockChange, item: StockItem, { quantity, recordId }: InstallRow, { machine, at }: MachineTarget): Source {
    const { db, t } = change, without = pieceCounts(db, item)?.withoutNumber ?? availableOf(item);
    // What is set aside in a prepared order is no source; if a row names it, or nothing else is left, that is said
    const all = openGroups(db, item.id, at).filter(groupWithout), open = all.filter((g) => g.mark?.order === undefined), others = open.filter((g) => !sameMachine(g.machine, machine.ref));
    const already = (): Refused => new Refused(t('{0} is already installed in {1}.', item.name, machine.text));
    let group: Group;
    if (recordId !== null && recordId !== 0) {
        group = namedGroup(change, item, all, recordId);
        if (!others.includes(group)) throw already();
    } else {
        if (recordId === 0 || without >= quantity || others.length === 0) {
            if (recordId === null && without === 0 && open.length > 0) throw already();
            if (recordId === null && without === 0 && all.length > 0) throw ask(change, item, all);
            refuseUnlessWithout(change, item, quantity);
            return SHELF;
        }
        const [only, ...more] = others.filter((g) => !g.stays);
        if (only === undefined || more.length > 0) throw ask(change, item, others);
        // Neither the shelf nor that group has enough: then the answer is what the shelf has
        if (quantity > only.quantity && without > 0) refuseUnlessWithout(change, item, quantity);
        group = only;
    }
    if (quantity > group.quantity) throw tooMany(change, group);
    const records = takeFrom(change, item, group, quantity, recordId);
    // One record keeps what it says of a number that was removed
    return { records, mark: group.mark, machine: group.machine, unit: records.length === 1 ? records[0]!.unit : null };
}

/** The pieces leave where they were; the kit checkout they came back from, if any. */
function leave(change: StockChange, item: StockItem, { records, mark, machine }: Source): number | null {
    if (records.length === 0) return null;
    if (mark?.order !== undefined) throw setAsideIn(change, itemText(item, records[0]!), mark.order);
    if (mark !== null) release(change, item, records, null);
    else if (machine !== null) takeOut(change, item, records, null);
    else for (const { id } of records) checkIn(change, id, null);
    return records[0]!.kitCheckoutId;
}

/**
 * A machine of a list goes straight from a client to another one, or into a machine that somebody has who is none: what was said about the parts
 * in it, at any depth, was said for the one before, and is over for good, also when it comes to that one again. That it was at home in between
 * its records say (comesBack in machines.ts). Called before the first row, as they are read then; the answer ends them, after the last one, as
 * other rows can be about these parts and mean them as they were.
 */
export function endAnswers(units: readonly number[], { machine, clientId, at }: MachineTarget): (change: StockChange) => void {
    if (at(machine.ref).state !== 'out') return () => {};
    const moved = units.map((id): MachineRef => ({ kind: 'own', id })).map((ref) => ({ ref, was: at(ref) })).filter(({ was }) => was.state === 'out' || was.state === 'lost');
    return (change) => {
        for (const { ref, was } of moved) for (const { id, installedFor } of answersIn(change.db, ref)) {
            const saidFor = installedFor ?? was.client?.id ?? null;
            // It can have come to somebody else before, with a machine that was lost when it went into that one
            const elsewhere = was.state === 'out' && (was.client === null ? !withClient(was) : was.client.id !== saidFor);
            if (elsewhere || saidFor === null || saidFor !== clientId) endAnswer(change, id);
        }
    };
}

function putIn(change: StockChange, itemId: number, quantity: number, unit: RecordUnit | null, { machine, clientId, job, comesBack }: MachineTarget): void {
    // Read again: what the pieces left has changed its counters
    const item = itemOr(change, itemId);
    const record = insertRecord(change, {
        itemId, checkedOutBy: machine.text, quantity, checkedOutAt: change.at, checkedInAt: null, isLost: false, notes: null, clientId: null,
        jobNumber: job, writtenOffAt: null, writtenOffBy: null, kitCheckoutId: null, unit, installedIn: machine.ref, comesBack,
        installedFor: comesBack === true ? clientId : null, serviceId: null,
    });
    setCheckedOut(change, item, item.checkedOut + quantity);
    change.log(PART_LOG.in, itemId, `${quantity}x '${itemText(item, record)}' installed in '${machine.text}'${jobSuffix(job)}`);
    tellInstalled(change, item, record, machine.text);
}

/**
 * Installs the pieces of a row; the kit checkout they came back from, if any. checked: nothing that is in check, whatever the row says of where it
 * is from (the view Install, scan-view.ts), as the page may not know it: it leaves a piece from the shelf to the server.
 */
export function install(change: StockChange, item: StockItem, row: InstallRow, target: MachineTarget, before: Before | null, checked = false): number | null {
    const { db, t } = change, { quantity, unitId } = row, { machine, clientId, job } = target;
    if (item.type === KIT) throw new Refused(t('{0} is a kit. Kits cannot be installed. Scan the single items instead.', item.name));
    // A piece that cannot go in there at all says so first: nobody opens a seal for nothing
    const part = unitId === null ? null : partOf(change, item, { ...row, unitId }, machine);
    // Before anything goes in, also what is used up there
    guardInside(change, machine.ref);
    if (item.type !== REUSABLE && unitId === null) {
        consume(change, { itemId: item.id, quantity, notes: t('Installed in {0}', machine.text), jobNumber: job, clientId, usedBy: machine.text });
        return null;
    }
    // Only an item with numbered pieces can have a machine among those without a number
    const had = before === null ? undefined : [true, false].find((strict) => hasPlace(db, machine.ref, strict));
    let source: Source;
    if (part === null || unitId === null) {
        source = sourceOf(change, item, row, target);
        if (before !== null) refuseItself(change, item, source.records, machine);
    } else {
        const { piece, record } = pieceToInstall(change, item, { ...row, unitId }, part, machine, before);
        const unit = { id: piece.id, serialNumber: piece.serialNumber };
        source = record === null ? { ...SHELF, unit } : { records: [record], mark: marksOf(db, item.id).get(record.id) ?? null, machine: record.installedIn, unit };
    }
    // What is set aside in a prepared order says so itself (leave)
    if (checked && source.mark !== null && source.mark.order === undefined) throw inCheck(change, item, unitId === null ? null : source.unit!.serialNumber);
    const kit = leave(change, item, source);
    putIn(change, item.id, quantity, source.unit, target);
    if (had !== undefined) refuseNoPlace(change, itemText(item, { unit: unitId === null ? null : source.unit }), machine, had);
    return kit;
}
