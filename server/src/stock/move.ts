// A list of scanned items booked in one step ("Scan several", #65 step 10c), with the rules of the .NET app's MoveService: to a
// person, onto a shelf, or back. It uses the checkout, return, use and move of one item, all in one stock change, so one
// refused row saves nothing. The pushes of a list are one message (bookStock with batch). A check place as the target puts the
// pieces into check (check.ts, #9). A row about a piece with a serial number goes on in move-unit.ts (#10), and a row without
// one never books a piece that has one. With a machine as the target the rows are installed in it (move-install.ts, #11); parts
// in a machine come out of it where a loan would end. A list can say in which view it was scanned, and then books only what fits that (scan-view.ts, #462).
import { get, int } from '../db/db.ts';
import { isBlank, trimNet } from '../lib/dotnet-case.ts';
import { isOn } from '../modules/registry.ts';
import type { Translate } from '../modules/texts/catalog.ts';
import { clientById, findBorrower } from './borrower.ts';
import { Refused, type StockChange } from './change.ts';
import { chosenGroup, handIn, namedGroup, tooMany } from './check.ts';
import { isCheckPlace } from './check-places.ts';
import { consume } from './consume.ts';
import { groupWithout, openGroups, takeFrom, type Group } from './groups.ts';
import type { StockItem } from './item-row.ts';
import { moveItem, placeOr, type Place } from './item-location.ts';
import { int32, KIT, REUSABLE } from './items.ts';
import { anyInstalled, machinesNow, type Where } from './machines.ts';
import { endAnswers, install, machineTarget, type MachineTarget } from './move-install.ts';
import { beforeList, bookingOrder, onShelf, pieceOn, returnUnit, stillOpen, takeUnit, type Before } from './move-unit.ts';
import { checkIn, checkOut, itemOr, release, takeOut } from './records.ts';
import { checkId, inRow, RowRefused, savedList, saveList, type KitBack, type ScanResult } from './scan-requests.ts';
import { checkView, type ScanView } from './scan-view.ts';
import { answerRows } from './seal-return.ts';
import { serviceFor } from './services.ts';
import { whereWas } from './unit-write.ts';
import { itemText, pieceCounts, unitById } from './units.ts';

export { RowRefused };
export const MAX_ROWS = 200;
/** Of one row. */
export const MAX_QUANTITY = 1_000_000;

export interface ScanRow {
    readonly itemId: number;
    readonly quantity: number;
    /** Whose pieces come back, if several people have the item; 0: those on the shelf (not without a target, and onto a shelf only for an item with an installed part). Of a numbered piece: where it was. */
    readonly recordId: number | null;
    /** A return onto another shelf also makes that shelf the usual place of all pieces; not for a numbered piece. */
    readonly moveAll: boolean;
    /** The piece with a serial number that is meant. */
    readonly unitId: number | null;
    /** In a list to a check place that names its view: these pieces need no check and go back to their usual place. */
    readonly toStock?: boolean;
    /** The seal of the piece (#460), and whether it is intact; null: nobody was asked. */
    readonly sealId?: number | null;
    readonly sealIntact?: boolean | null;
}

/** Where a list goes: the location, else the client, else the person of that name, else back where it came from. A machine is named alone. */
export interface ScanList {
    /** Made by the page once per list. */
    readonly requestId: string | null;
    readonly rows: readonly (ScanRow | null)[] | null;
    readonly locationId: number | null;
    /** Whether the page took the location for a check place; null: it does not say. */
    readonly check: boolean | null;
    readonly to: string | null;
    readonly clientId: number | null;
    readonly jobNumber: string | null;
    /** The machine the rows are installed in: a numbered piece, or a client's machine. */
    readonly intoUnitId: number | null;
    readonly intoClientMachineId: number | null;
    /** Whether the parts are expected back from the client who has that machine; null: nobody said it. Without the question it counts for nothing. */
    readonly comesBack: boolean | null;
    /** What was agreed with the client that the checkouts belong to (#461). Only for a person, and one that does not fit counts as none. */
    readonly serviceId?: number | null;
    /** What the list is for (ScanView in scan-view.ts); null: it does not say, and is booked by its target alone. */
    readonly view?: string | null;
    /** The check place for pieces whose seal is not intact, in a list that goes somewhere else; null: the only one there is. */
    readonly sealPlaceId?: number | null;
}

/** The list was discarded before (discardUnlessBooked): its id books nothing any more. */
export class ListDiscarded extends Refused {}

export interface Target {
    readonly shelf: Place | null;
    /** The shelf is a check place. */
    readonly check: boolean;
    readonly person: string | null;
    readonly clientId: number | null;
    readonly serviceId: number | null;
    /** Then all others are null. */
    readonly into: MachineTarget | null;
}
const NOWHERE: Target = { shelf: null, check: false, person: null, clientId: null, serviceId: null, into: null };

function problemOf(t: Translate, row: ScanRow | null): string | null {
    if (row === null) return t('This row is empty.');
    if (row.itemId < 1) return t('Item not found.');
    if (row.quantity < 1) return t('Quantity must be at least 1.');
    if (row.quantity > MAX_QUANTITY) return t('Quantity must be at most {0}.', MAX_QUANTITY);
    return row.unitId !== null && row.quantity !== 1 ? t('The quantity of a piece with a serial number is always 1.') : null;
}

/** What can be told without the database: the id, the number of rows, and each row, refused with its number. */
export function checkList(t: Translate, list: ScanList): { readonly requestId: string; readonly rows: readonly ScanRow[] } {
    const requestId = checkId(t, list.requestId), rows = list.rows ?? [];
    if (rows.length === 0) throw new Refused(t('The list is empty.'));
    if (rows.length > MAX_ROWS) throw new Refused(t('At most {0} items can be booked at once.', MAX_ROWS));
    rows.forEach((row, i) => {
        const problem = problemOf(t, row);
        if (problem !== null) throw new RowRefused(i, problem);
    });
    return { requestId, rows: rows as readonly ScanRow[] };
}

/** A piece with a serial number can be in a list only once. */
function refuseTwice(change: StockChange, rows: readonly ScanRow[]): void {
    const seen = new Set<number>();
    rows.forEach(({ unitId }, i) => {
        if (unitId === null) return;
        const piece = seen.has(unitId) ? unitById(change.db, unitId) : null;
        if (piece !== null) throw new RowRefused(i, change.t('S/N {0} is in the list twice.', piece.serialNumber));
        seen.add(unitId);
    });
}

/** Books every row or none. Into a machine only while the module machines is on; out of one always. A list booked before, by the same user with the same id, gets its answer again. */
export function bookList(change: StockChange, list: ScanList): ScanResult {
    const { requestId, rows } = checkList(change.t, list);
    const saved = savedList(change, requestId);
    if (saved === 'discarded') throw new ListDiscarded(change.t('This list was discarded.'));
    if (saved !== null) return saved;
    const view = checkView(change, list);

    // A row can move a machine, but where its parts were is what the page saw
    const ids = [...new Set(rows.map((row) => row.itemId))], at = machinesNow(change.db, ids);
    const target = targetOf(change, list, ids, at), kitCheckouts = new Set<number>();
    const items = new Map(ids.map((id) => [id, beforeList(change, id, rows.filter((row) => row.itemId === id && (target.person === null || row.unitId !== null)), at,
        target.into !== null || target.check)]));
    // A row that names the open record of a numbered piece is about that piece; for a person the record of a row without a number means nothing
    const meant = target.person !== null ? rows : rows.map((row) => ({ ...row, unitId: row.unitId ?? pieceOn(items.get(row.itemId)!, row.recordId) }));
    refuseTwice(change, meant);
    const end = target.into === null ? null : endAnswers(meant.flatMap(({ unitId }) => (unitId === null ? [] : [unitId])), target.into);
    const goes = answerRows(change, meant, list, target, view, items);
    bookingOrder(meant, items).forEach((i) => {
        const row = meant[i]!, to = goes[i]!, place = to === 'list' ? target : to === 'stock' ? NOWHERE : { ...NOWHERE, shelf: to, check: true };
        inRow(i, () => bookRow(change, row, place, at, list.jobNumber, view, kitCheckouts, items.get(row.itemId)!));
    });
    end?.(change);
    rows.forEach(({ itemId, unitId }, i) => {
        if (unitId !== null && items.get(itemId)?.wrong === unitId) throw new RowRefused(i, whereWas(change, itemOr(change, itemId), unitById(change.db, unitId)!).message);
    });
    // A row of a view that needs no check goes with the list only when the seal of its piece is not intact
    const inCheck = goes.flatMap((to, i) => {
        const { itemId, unitId, toStock } = meant[i]!, place = to === 'stock' ? null : to !== 'list' ? to : view !== null && toStock === true ? target.shelf : null;
        return place === null ? [] : [{ item: itemText(itemOr(change, itemId), { unit: unitById(change.db, unitId!) }), place: place.name }];
    });
    const result = { rows: rows.length, kitsBack: kitsBack(change, kitCheckouts), ...(inCheck.length === 0 ? {} : { inCheck }) };
    saveList(change, requestId, result);
    return result;
}

/**
 * The answer of a list if it was booked, else null, and then the list is discarded: a request with its id that arrives
 * later (a slow network, a proxy) books nothing.
 */
export function discardUnlessBooked(change: StockChange, requestId: string): ScanResult | null {
    const saved = savedList(change, checkId(change.t, requestId));
    if (saved === null) saveList(change, requestId, null);
    return saved === 'discarded' ? null : saved;
}

function targetOf(change: StockChange, list: ScanList, items: readonly number[], at: Where): Target {
    const { intoUnitId: own, intoClientMachineId: clients } = list;
    if (own !== null || clients !== null) {
        if (!isOn(change.db, 'machines')) throw new Refused(change.t('Installing parts is switched off.'));
        if ((own !== null && clients !== null) || list.locationId !== null || list.clientId !== null || !isBlank(list.to))
            throw new Refused(change.t('A list can only have one target.'));
        return { ...NOWHERE, into: machineTarget(change, own !== null ? { kind: 'own', id: own } : { kind: 'client', id: clients! },
            { job: list.jobNumber, comesBack: list.comesBack }, items, at) };
    }
    if (list.locationId !== null) {
        const shelf = placeOr(change, list.locationId), check = isCheckPlace(change.db, list.locationId);
        // Switched since the label was scanned: the rows would do something else than the page said
        if (list.check !== null && list.check !== check) throw new Refused(check
            ? change.t("'{0}' is now a check place. Scan its label again.", shelf.name)
            : change.t("'{0}' is no longer a check place. Scan its label again.", shelf.name));
        return { ...NOWHERE, shelf, check };
    }
    if (list.clientId !== null) {
        const client = clientById(change.db, list.clientId);
        if (client === null) throw new Refused(change.t('Client not found.'));
        return { ...NOWHERE, person: client.displayName, clientId: client.id, serviceId: serviceFor(change, client.id, list.serviceId) };
    }
    if (isBlank(list.to)) return NOWHERE;
    const { clientId, name } = findBorrower(change.db, null, trimNet(list.to!));
    return { ...NOWHERE, person: name, clientId, serviceId: serviceFor(change, clientId, list.serviceId) };
}

function bookRow(change: StockChange, row: ScanRow, target: Target, at: Where, job: string | null, view: ScanView | null, kitCheckouts: Set<number>, before: Before | null): void {
    const { t } = change, { quantity, unitId } = row;
    const item = itemOr(change, row.itemId);
    if (target.into !== null) {
        const kit = install(change, item, { unitId, quantity, recordId: stillOpen(change, before, item.id, row.recordId) }, target.into, before, view === 'install');
        if (kit !== null) kitCheckouts.add(kit);
        return;
    }
    if (item.type === KIT) throw new Refused(t('{0} is a kit. Open the kit to check it out or return it.', item.name));

    if (target.person !== null) {
        const { person, clientId, serviceId } = target;
        if (unitId !== null) takeUnit(change, item, { ...row, unitId }, { person, clientId, jobNumber: job, serviceId }, before);
        else if (item.type === REUSABLE) checkOut(change, { itemId: item.id, checkedOutBy: person, quantity, notes: null, clientId, jobNumber: job, serviceId });
        else consume(change, { itemId: item.id, quantity, notes: t('Taken by {0}', person), jobNumber: job, clientId, usedBy: person });
        return;
    }

    const recordId = stillOpen(change, before, item.id, row.recordId);
    if (unitId !== null || target.check) {
        const kit = unitId !== null ? returnUnit(change, item, { unitId, quantity, recordId }, target.shelf, target.check, before)
            : handIn(change, item, { quantity, recordId }, target.shelf!, at);
        if (kit !== null) kitCheckouts.add(kit);
        return;
    }

    // Not the installed pieces, but those on the shelf
    if (recordId === 0 && target.shelf !== null && item.type === REUSABLE && anyInstalled(change.db, item.id, change.at)) return moveItem(change, item.id, target.shelf.id);
    // Pieces that are out and scanned again come back, also onto a shelf
    const open = item.type === REUSABLE ? openGroups(change.db, item.id, at).filter(groupWithout) : [];
    const group = open.length === 0 ? null : recordId === null ? chosenGroup(change, item, open) : namedGroup(change, item, open, recordId);
    if (group !== null) return giveBack(change, item, group, { ...row, recordId }, target.shelf, kitCheckouts, before);
    // It names a loan that has ended since, so somebody else was faster: the item stays where it is
    if (recordId !== null && recordId !== 0) throw new Refused(t('This checkout of {0} is no longer open.', item.name));
    // Only numbered pieces were out, and one of them is meant if no other is on the shelf
    if (before !== null && before.groups.length > 0 && (pieceCounts(change.db, item)?.withoutNumber ?? 0) < 1)
        throw new Refused(t('Only pieces of {0} with a serial number are out. Scan the serial number.', item.name));
    if (target.shelf === null) throw new Refused(t('{0} is not checked out. Scan a shelf or enter who gets it.', item.name));
    moveItem(change, item.id, target.shelf.id);
}

function giveBack(change: StockChange, item: StockItem, group: Group, row: ScanRow, shelf: Place | null, kitCheckouts: Set<number>,
    before: Before | null): void {
    if (row.quantity > group.quantity) throw tooMany(change, group);
    // Of the item as it was before the return: pieces on the shelf keep their place. So do all when a check is finished
    const keeps = group.mark !== null || onShelf(before, item) > 0;
    // A part of the pieces: the rest stays out on a record of its own with everything else the same
    const records = takeFrom(change, item, group, row.quantity, row.recordId);
    if (group.mark !== null) release(change, item, records, null);
    else if (group.machine !== null) takeOut(change, item, records, null);
    else for (const record of records) {
        checkIn(change, record.id, null);
        if (record.kitCheckoutId !== null) kitCheckouts.add(record.kitCheckoutId);
    }
    if (shelf !== null && item.location !== shelf.name && (row.moveAll || !keeps || isBlank(item.location))) moveItem(change, item.id, shelf.id);
}

/** Kits whose parts are all back now, but which are still out themselves. */
const kitsBack = (change: StockChange, kitCheckouts: ReadonlySet<number>): KitBack[] => [...kitCheckouts].flatMap((id) => {
    const kit = get(change.db, `SELECT "k"."KitItemId", "i"."Name" FROM "KitCheckouts" AS "k" LEFT JOIN "InventoryItems" AS "i" ON "k"."KitItemId" = "i"."Id"
        WHERE "k"."Id" = ? AND "k"."CheckedInAt" IS NULL AND "k"."IsLost" = 0 AND NOT EXISTS (SELECT 1 FROM "CheckoutRecords" AS "r"
            WHERE "r"."KitCheckoutId" = "k"."Id" AND "r"."CheckedInAt" IS NULL AND "r"."IsLost" = 0)`, int(id));
    if (kit === undefined) return [];
    const kitId = int32(kit['KitItemId'], 'KitItemId');
    return [{ kitId, name: kit['Name'] === null ? String(kitId) : String(kit['Name']) }];
});
