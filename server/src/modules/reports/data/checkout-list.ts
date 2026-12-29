// The checkouts of Reports > Checked Out and of a client's window (#65 step 9, modules/clients/history.ts), with one
// filter for both: what is out the longest first; in every other list what is still out first, then
// from the last that ended to the first. withUsed adds the consumables used for the client, one row for each kit
// checkout and item or single movement, less what came back unused. What is in check (#9) is listed with what is out, but nobody
// has it, so it is never overdue; once it is released it is no checkout that ended: the return before it is in the list. The same goes for
// what is set aside in a prepared order (#454).
//
// A part in a machine (#11) is never overdue either, and in a list of its own, by machine; the list of what is out leaves it out.
// Its row says where the machine is now, and has the client who has that. withInstalled: with a client, the parts in the machines
// the client has now are listed too, as the report wants it. One that came out again is found without a client only: nobody
// stored where its machine was then. Those expected back from the client have a list of their own as well.
//
// What a checkout belongs to that was agreed with its client (#461) is a filter too. A part has what the checkout of its machine has.
import { get, type Db } from '../../../db/db.ts';
import { ascending, descending } from '../../../lib/collate.ts';
import { containsIgnoreCase } from '../../../lib/dotnet-case.ts';
import { inTurns, sortInTurns } from '../../../lib/event-loop.ts';
import { dayRange, efTicks, MAX_TICKS, msToTicks } from '../../../lib/zone.ts';
import { activeCheckouts, allCheckouts, clientCheckouts, daysOut, endedAt, installedCheckouts, isInside, standing, type CheckoutRecord, type Standing } from '../../../stock/checkouts.ts';
import { holderInEnglish, type Holder } from '../../../stock/check-places.ts';
import { isOverdueAfter } from '../../../stock/due.ts';
import { byCulture } from '../../../stock/item-row.ts';
import { kitCheckouts } from '../../../stock/kits.ts';
import { machineAt } from '../../../stock/machine-status.ts';
import { asksBack, comesBack, installedByItem, machinesLater, type Where } from '../../../stock/machines.ts';
import { clientMovements, usedPieces, type StockMovement } from '../../../stock/movements.ts';
import { placesAbove } from '../../../stock/place-tree.ts';
import { serviceJson, type ServiceName } from '../../../stock/service-read.ts';
import type { Installed } from '../../../stock/where-text.ts';
import { sumOf } from '../../dashboard/summary.ts';
import { isInstalled, isOpen, type CheckoutShow } from '../query.ts';
import { clientIdOf, clientNames, itemNames, serviceIdOf } from './lookups.ts';

/** Only what belongs to this entry, by its Id, or to any */
export type ServiceFilter = number | 'any';
type Service = NonNullable<ServiceName['service']> | null;

export interface CheckoutFilter {
    readonly show: CheckoutShow;
    readonly clientId: number | null;
    /** Left out: everything, also what belongs to none */
    readonly service?: ServiceFilter;
    readonly text: string | null;
    /** The days yyyy-MM-dd a checkout ended in; what is still out is always listed */
    readonly from: string | null;
    readonly to: string | null;
    readonly onlyOverdue: boolean;
    readonly withUsed: boolean;
    readonly withInstalled: boolean;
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
    /** The machine it is in, or was, and where that is now; null: it was in none */
    readonly installed: Omit<Installed, 'stays'> | null;
    /** It is in there now, and expected back from the client who has the machine */
    readonly expectedBack: boolean;
    /** The name of that machine; of one that was deleted since only this is left */
    readonly machine: string | null;
    /** What was agreed with the client that it belongs to (#461) */
    readonly service: Service;
}

export interface ListOptions {
    readonly zone: string;
    /** The clock, ms since 1970 */
    readonly now: number;
    /** The request's text for an item whose row is gone */
    readonly unknown: string;
    /** The request's text for who has pieces in check; without it in English */
    readonly holder?: Holder;
    /** What is in machines, when installedPieces reads it for the same page too */
    readonly machines?: InMachines;
}

/** Nobody has it: it is in check, or set aside. */
export const isHeld = (state: Standing): boolean => state === 'In check' || state === 'Prepared';
export const isOverdue = (row: CheckoutRow): boolean => endedAt(row) === null && !isHeld(row.standing) && row.installed === null && isOverdueAfter(row.daysOut);

const STANDINGS: Readonly<Record<Exclude<CheckoutShow, 'All'>, Standing>> = {
    Out: 'Checked out', People: 'Checked out', InCheck: 'In check', Prepared: 'Prepared', Installed: 'Installed', ExpectedBack: 'Installed', Returned: 'Returned', Lost: 'Lost', WrittenOff: 'Written off', Used: 'Used',
};
/** The standing of a state, the untranslated text. */
export const standingOf = (state: Exclude<CheckoutShow, 'All'>): Standing => STANDINGS[state];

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

/** What the text finds a part by, besides its machine: the machines that one is in, and who has it or where it stands. Not one that came out. */
export const machinePlace = ({ installed, standing: state }: Pick<CheckoutRow, 'installed' | 'standing'>): (string | null)[] => (installed === null || !isInside(state) ? []
    : [...installed.in, installed.holder ?? null, installed.location ?? null, ...installed.locationIn ?? []]);

/** Where the machines are and what is in them or was lost there, and what each checkout belongs to, for the reads of one page: each is read once, when it is asked for first. */
export interface InMachines {
    readonly where: Where;
    records(): Promise<readonly CheckoutRecord[]>;
    service(r: CheckoutRecord): Service;
}
export function inMachines(db: Db): InMachines {
    let read: Promise<readonly CheckoutRecord[]> | null = null;
    const where = machinesLater(db), serviceOf = serviceJson(db);
    return { where, records: () => read ??= installedCheckouts(db), service: (r) => serviceOf({ serviceId: serviceIdOf(r, where) }).service ?? null };
}

const isUnder = (service: Service, asked: ServiceFilter | undefined): boolean => asked === undefined || (service !== null && (asked === 'any' || service.id === asked));

/** What is in a machine that this client has now, or was lost there. */
const installedWith = async (client: number, { where, records }: InMachines): Promise<CheckoutRecord[]> =>
    (await records()).filter((r) => where(r.installedIn!).client?.id === client);

/** How many pieces are installed: all, and those in the machines the list is about, of a client or under an entry. */
export async function installedPieces(db: Db, { clientId, service }: Pick<CheckoutFilter, 'clientId' | 'service'>, machines: InMachines = inMachines(db)): Promise<{ readonly all: number; readonly here: number }> {
    const all = sumOf([...installedByItem(db).values()]);
    if (all === 0 || (clientId === null && service === undefined)) return { all, here: all };
    const inside = clientId === null ? await machines.records() : await installedWith(clientId, machines);
    return { all, here: sumOf(inside.filter((r) => standing(r) === 'Installed' && isUnder(machines.service(r), service)).map((r) => r.quantity)) };
}

/** Whether the list of what is expected back is offered: while the question is asked, or something is. installed: how many pieces are in machines. */
export async function offersExpected(db: Db, installed: number, { where, records }: InMachines): Promise<boolean> {
    if (asksBack(db)) return true;
    return installed > 0 && get(db, `SELECT 1 FROM "CheckoutRecords" AS "r" WHERE "r"."ComesBack" = 1 AND "r"."CheckedInAt" IS NULL
        AND ("r"."InstalledInUnitId" IS NOT NULL OR "r"."InstalledInClientMachineId" IS NOT NULL) LIMIT 1`) !== undefined
        && (await records()).some((r) => standing(r) === 'Installed' && comesBack(r, where(r.installedIn!)));
}

export async function checkoutList(db: Db, filter: CheckoutFilter, { zone, now, unknown, holder = holderInEnglish, machines = inMachines(db) }: ListOptions): Promise<CheckoutRow[]> {
    const { show, clientId, text } = filter;
    const { where } = machines;
    const records = clientId === null ? await (isInstalled(show) ? machines.records() : isOpen(show) ? activeCheckouts(db) : allCheckouts(db))
        : [...clientCheckouts(db, clientId), ...(filter.withInstalled ? await installedWith(clientId, machines) : [])];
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
        || [row.itemName, row.kitName, row.sku, row.itemLocation, row.checkedOutBy, row.clientName, row.jobNumber, row.serial, row.service?.name ?? null, ...around(row.itemLocation), ...around(row.checkPlace),
            ...machinePlace(row)]
            .some((value) => value !== null && containsIgnoreCase(value, text));
    const listed: { row: CheckoutRow; out: bigint; ended: bigint | null }[] = [];
    const add = (row: CheckoutRow): void => {
        const at = endedAt(row), ended = at === null ? null : efTicks(at);
        if ((ended === null || (ended >= start && ended <= end)) && (!filter.onlyOverdue || isOverdue(row)) && isUnder(row.service, filter.service) && found(row))
            listed.push({ row, out: efTicks(row.checkedOutAt), ended });
    };
    await inTurns(records, (r) => {
        const state = standing(r);
        if (r.check !== null && state === 'Returned') return;
        if (show !== 'All' && state !== standingOf(show) && !(show === 'Out' && isHeld(state))) return;
        const at = r.installedIn === null ? null : where(r.installedIn);
        const expectedBack = at !== null && state === 'Installed' && comesBack(r, at);
        if (show === 'ExpectedBack' && !expectedBack) return;
        const installed = at === null ? null : machineAt(r.installedIn!, r.checkedOutBy, at, above);
        add({
            id: r.id, ...about({ ...r, clientId: clientIdOf(r, where) }, r.shelf),
            checkedOutBy: installed !== null ? installed.machine : r.check === null ? r.checkedOutBy : holder(r.check.place, r.checkedOutBy), checkPlace: state === 'In check' ? r.check?.place ?? null : null, storedBy: r.checkedOutBy, quantity: r.quantity, checkedOutAt: r.checkedOutAt, checkedInAt: r.checkedInAt,
            writtenOffAt: r.writtenOffAt, writtenOffBy: r.writtenOffBy, jobNumber: r.jobNumber, notes: r.notes,
            standing: state, daysOut: daysOut(r, nowTicks), serial: r.serial, installed, expectedBack, machine: installed?.machine ?? (r.inMachine ? r.checkedOutBy : null),
            service: machines.service(r),
        });
    });
    if (filter.withUsed && clientId !== null && (show === 'All' || show === 'Used'))
        for (const { first, used } of uses(clientMovements(db, clientId))) {
            const names = about(first);
            add({
                id: first.id, ...names, checkedOutBy: names.clientName ?? '', checkPlace: null, storedBy: names.clientName ?? '', quantity: used, checkedOutAt: first.timestamp, checkedInAt: first.timestamp,
                writtenOffAt: null, writtenOffBy: null, jobNumber: first.jobNumber, notes: first.notes, standing: 'Used', daysOut: 0, serial: null, installed: null, expectedBack: false, machine: null, service: null,
            });
        }

    const sorted = isInstalled(show)
        ? await sortInTurns(listed, (a, b) => byCulture(a.row.checkedOutBy, b.row.checkedOutBy), (a, b) => byCulture(a.row.itemName, b.row.itemName))
        : isOpen(show) ? await sortInTurns(listed, (a, b) => ascending(a.out, b.out))
        : await sortInTurns(listed, (a, b) => descending(a.ended ?? MAX_TICKS, b.ended ?? MAX_TICKS), (a, b) => descending(a.out, b.out));
    return sorted.map(({ row }) => row);
}
