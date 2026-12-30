// What a list of scanned items says it is for (#462): the view of the page it was scanned in. The page puts only into the list what fits
// that view, and this is the check behind it, so that a list never books anything else than what its view says: a missing "Where to" is no
// return, and a return takes nothing out of a machine and releases nothing that is in check. tests/fixtures/scan-views.json is the whole
// rule, for the page and for the server.
//
// A list without a view is booked as ever: a page from before the views sends none, nor does "Everything". Whether the module is on does not
// matter, as a list can have waited on a device while it was switched off. What no page of ours sends is answered as from an old page.
import { get, int } from '../db/db.ts';
import { isBlank } from '../lib/dotnet-case.ts';
import { Refused, type StockChange } from './change.ts';
import { isMarked } from './check-places.ts';
import { RECORD_COLUMNS, recordRow } from './dto.ts';
import type { ScanList, ScanRow } from './move.ts';
import { itemOr } from './records.ts';
import { inRow } from './scan-requests.ts';
import { refuseSetAside, refuseUnlessFree } from './unit-write.ts';
import { unitById } from './units.ts';

/** Check Out, Check In, and the two sides of Parts */
const VIEWS = ['out', 'in', 'install', 'takeout'] as const;
export type ScanView = (typeof VIEWS)[number];
const isView = (view: string): view is ScanView => (VIEWS as readonly string[]).includes(view);

/** What no page of ours sends */
export const outOfDate = ({ t }: StockChange): Refused => new Refused(t('This page is out of date. Reload it and try again.'));

/**
 * Whether the pieces of a row go back to their usual place although the list goes to a check place. Without a view it counts only for a sealed piece that
 * comes back with its seal intact (#460, seal-return.ts).
 */
export const goesToStock = (view: ScanView | null, row: ScanRow): boolean => row.toStock === true && (view !== null || row.sealIntact === true);

/** Where the list goes, by its view. That a check place still is one, and that a machine still exists, is asked where the target is read (move.ts). */
function targetFits(view: ScanView, { rows, locationId, check, to, clientId, intoUnitId, intoClientMachineId }: ScanList): boolean {
    const machine = intoUnitId !== null || intoClientMachineId !== null, person = clientId !== null || !isBlank(to), toStock = rows!.some((row) => row!.toStock === true);
    switch (view) {
        case 'out': return person && !machine && locationId === null && !toStock;
        case 'install': return machine && !toStock;
        case 'in':
        case 'takeout': return !person && !machine && (locationId === null ? !toStock : check === true);
    }
}

/** The row names an open record of its item: in Check In a loan, in Take Out one of a part in a machine. */
function checkRecord(change: StockChange, view: 'in' | 'takeout', { itemId, recordId, unitId }: ScanRow): void {
    const { db, t } = change, item = itemOr(change, itemId);
    if (recordId === null || recordId === 0) throw outOfDate(change);
    const found = get(db, `SELECT ${RECORD_COLUMNS} FROM "CheckoutRecords" AS "r" WHERE "r"."Id" = ? AND "r"."InventoryItemId" = ? AND "r"."CheckedInAt" IS NULL AND "r"."IsLost" = 0`,
        int(recordId), int(itemId));
    if (found === undefined) {
        // Somebody else was faster; of a numbered piece it is known where it is now
        const piece = unitId === null ? null : unitById(db, unitId);
        if (piece !== null && piece.itemId === itemId) refuseUnlessFree(change, piece);
        throw new Refused(t('This checkout of {0} is no longer open.', item.name));
    }
    const record = recordRow(found);
    refuseSetAside(change, item, record);
    if (isMarked(db, record.id) || (record.installedIn !== null) !== (view === 'takeout')) throw outOfDate(change);
}

/** The view a list names, or null. Refuses a list that does not fit its view, before anything of it is booked. */
export function checkView(change: StockChange, list: ScanList): ScanView | null {
    const view = list.view ?? null;
    if (view === null) return null;
    if (!isView(view) || !targetFits(view, list)) throw outOfDate(change);
    list.rows!.forEach((row, i) => inRow(i, () => {
        // What somebody takes comes from the shelf, so it is on no record. A machine takes its parts from anywhere but a check (install)
        if (view === 'out' && row!.recordId !== null && row!.recordId !== 0) throw outOfDate(change);
        if (view === 'in' || view === 'takeout') checkRecord(change, view, row!);
    }));
    return view;
}
