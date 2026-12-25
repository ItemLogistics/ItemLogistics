// The checkouts of Reports > Checked Out and of a client's window (#65 step 9, modules/clients/history.ts), with one
// filter for both: what is out the longest first; in every other list what is still out first, then
// from the last that ended to the first. withUsed adds the consumables used for the client, one row for each kit
// checkout and item or single movement, less what came back unused. What is in check (#9) is listed with what is out, but nobody
// has it, so it is never overdue, nor is what is installed in a machine (#11); once it is released it is no checkout that ended: the return before it is in the list.
import type { Db } from '../../../db/sqlite.ts';
import { ascending, descending } from '../../../lib/collate.ts';
import { containsIgnoreCase } from '../../../lib/dotnet-case.ts';
import { inTurns, sortInTurns } from '../../../lib/event-loop.ts';
import { dayRange, efTicks, MAX_TICKS, msToTicks } from '../../../lib/zone.ts';
import { activeCheckouts, allCheckouts, clientCheckouts, daysOut, endedAt, standing, type CheckoutRecord, type Standing } from '../../../stock/checkouts.ts';
import { holderInEnglish, type Holder } from '../../../stock/check-places.ts';
import { isOverdueAfter } from '../../../stock/due.ts';
import { kitCheckouts } from '../../../stock/kits.ts';
import { clientMovements, usedPieces, type StockMovement } from '../../../stock/movements.ts';
import { placesAbove } from '../../../stock/place-tree.ts';
import type { CheckoutState } from '../query.ts';
import { clientNames, itemNames } from './lookups.ts';

export interface CheckoutFilter {
    readonly show: CheckoutState;
    readonly clientId: number | null;
    readonly text: string | null;
    /** The days yyyy-MM-dd a checkout ended in; what is still out is always listed */
    readonly from: string | null;
    readonly to: string | null;
    readonly onlyOverdue: boolean;
    readonly withUsed: boolean;
}

export interface CheckoutRow {
    readonly id: number;
    readonly itemId: number;
    readonly itemName: string;
    /** Where it belongs: the own shelf of a numbered piece, else where the item is */
    readonly itemLocation: string | null;
    readonly sku: string | null;
    readonly kitName: string | null;
    readonly checkedOutBy: string;
    /** The check place it is at while it is in check; null: that location is gone, or it is not in check */
    readonly checkPlace: string | null;
    /** As stored, so in English for what is or was in check. */
    readonly storedBy: string;
    readonly clientId: number | null;
    readonly clientName: string | null;
    readonly quantity: number;
    /** The times as stored (UTC) */
    readonly checkedOutAt: string;
    readonly checkedInAt: string | null;
    readonly writtenOffAt: string | null;
    readonly writtenOffBy: string | null;
    readonly jobNumber: string | null;
    readonly notes: string | null;
    readonly standing: Standing;
    readonly daysOut: number;
    /** The serial number of the piece it is about; null: none is known. */
    readonly serial: string | null;
    /** It is or was in a machine */
    readonly installed: boolean;
}

export interface ListOptions {
    readonly zone: string;
    /** The clock, ms since 1970 */
    readonly now: number;
    /** The request's text for an item whose row is gone */
    readonly unknown: string;
    /** The request's text for who has pieces in check; without it in English */
    readonly holder?: Holder;
}

export const isOverdue = (row: CheckoutRow): boolean => endedAt(row) === null && row.standing !== 'In check' && !row.installed && isOverdueAfter(row.daysOut);

const STANDINGS: Readonly<Record<Exclude<CheckoutState, 'All'>, Standing>> = {
    Out: 'Checked out', Returned: 'Returned', Lost: 'Lost', WrittenOff: 'Written off', Used: 'Used',
};
/** The standing of a state, the untranslated text. */
export const standingOf = (state: Exclude<CheckoutState, 'All'>): Standing => STANDINGS[state];

/** The movements of one use: those of a kit checkout and an item together, any other one alone. */
function uses(movements: readonly StockMovement[]): { first: StockMovement; used: number }[] {
    const groups = new Map<string, StockMovement[]>();
    for (const m of movements) {
        const key = m.kitCheckoutId === null ? `m${m.id}` : `k${m.kitCheckoutId}/${m.itemId}`;
        const group = groups.get(key);
        if (group === undefined) groups.set(key, [m]);
        else group.push(m);
    }
    // The movements come by Id, so the first of a group is the one it began with
    return [...groups.values()].map((group) => ({ first: group[0]!, used: group.reduce((sum, m) => sum + usedPieces(m), 0) })).filter(({ used }) => used > 0);
}

export async function checkoutList(db: Db, filter: CheckoutFilter, { zone, now, unknown, holder = holderInEnglish }: ListOptions): Promise<CheckoutRow[]> {
    const { show, clientId, text } = filter;
    const records = clientId !== null ? clientCheckouts(db, clientId) : await (show === 'Out' ? activeCheckouts(db) : allCheckouts(db));
    const [items, clients, kits] = [await itemNames(db), clientNames(db), await kitCheckouts(db)];
    const nowTicks = msToTicks(now);
    const { start, end } = dayRange(zone, filter.from, filter.to);

    const about = ({ itemId, kitCheckoutId, clientId: client }: Pick<CheckoutRecord, 'itemId' | 'kitCheckoutId' | 'clientId'>, shelf: string | null = null) => {
        const item = items.get(itemId);
        const kit = kitCheckoutId === null ? undefined : kits.get(kitCheckoutId);
        return {
            itemId, itemName: item?.name ?? unknown, itemLocation: shelf ?? item?.location ?? null, sku: item?.sku ?? null,
            kitName: kit === undefined ? null : items.get(kit.kitItemId)?.name ?? null,
            clientId: client, clientName: client === null ? null : clients.get(client)?.name ?? null,
        };
    };
    // What is in a box is found by its shelf too (#23)
    const above = placesAbove(db), around = (place: string | null): string[] => (place === null ? [] : above.get(place) ?? []).map((p) => p.name);
    const found = (row: CheckoutRow): boolean => text === null
        || [row.itemName, row.kitName, row.sku, row.itemLocation, row.checkedOutBy, row.clientName, row.jobNumber, row.serial, ...around(row.itemLocation), ...around(row.checkPlace)]
            .some((value) => value !== null && containsIgnoreCase(value, text));
    const listed: { row: CheckoutRow; out: bigint; ended: bigint | null }[] = [];
    const add = (row: CheckoutRow): void => {
        const at = endedAt(row), ended = at === null ? null : efTicks(at);
        if ((ended === null || (ended >= start && ended <= end)) && (!filter.onlyOverdue || isOverdue(row)) && found(row))
            listed.push({ row, out: efTicks(row.checkedOutAt), ended });
    };
    await inTurns(records, (r) => {
        const state = standing(r);
        if (r.check !== null && state === 'Returned') return;
        if (show === 'All' || state === standingOf(show) || (show === 'Out' && state === 'In check')) add({
            id: r.id, ...about(r, r.shelf), checkedOutBy: r.check === null ? r.checkedOutBy : holder(r.check.place), checkPlace: state === 'In check' ? r.check?.place ?? null : null, storedBy: r.checkedOutBy, quantity: r.quantity, checkedOutAt: r.checkedOutAt, checkedInAt: r.checkedInAt,
            writtenOffAt: r.writtenOffAt, writtenOffBy: r.writtenOffBy, jobNumber: r.jobNumber, notes: r.notes,
            standing: state, daysOut: daysOut(r, nowTicks), serial: r.serial, installed: r.installedIn !== null,
        });
    });
    if (filter.withUsed && clientId !== null && (show === 'All' || show === 'Used'))
        for (const { first, used } of uses(clientMovements(db, clientId))) {
            const names = about(first);
            add({
                id: first.id, ...names, checkedOutBy: names.clientName ?? '', checkPlace: null, storedBy: names.clientName ?? '', quantity: used, checkedOutAt: first.timestamp, checkedInAt: first.timestamp,
                writtenOffAt: null, writtenOffBy: null, jobNumber: first.jobNumber, notes: first.notes, standing: 'Used', daysOut: 0, serial: null, installed: false,
            });
        }

    const sorted = show === 'Out'
        ? await sortInTurns(listed, (a, b) => ascending(a.out, b.out))
        : await sortInTurns(listed, (a, b) => descending(a.ended ?? MAX_TICKS, b.ended ?? MAX_TICKS), (a, b) => descending(a.out, b.out));
    return sorted.map(({ row }) => row);
}
