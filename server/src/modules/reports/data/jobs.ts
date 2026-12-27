// The Jobs report (#65 step 9) as JobReportService built it: for each job number, any case (the first spelling is
// shown), the consumables used, less what came back unused, and the reusables with each of their checkouts; the job
// with the last activity first. What all came back is not listed, nor a job of which nothing else is left to show. The
// texts of the filter are searched for anywhere, ignoring case.
//
// A part installed in a machine for the job (#11) is listed with its state, not with what is out. Its client is the one of the
// machine; the machine itself is no client, so the filter by client does not look at its name, nor at that of one something was
// used up in. Of a machine that was deleted since only the name is left, so its parts have no client any more.
import type { Db } from '../../../db/db.ts';
import { ascending, cultureCompare, descending, sortBy } from '../../../lib/collate.ts';
import { containsIgnoreCase, upperOrdinal } from '../../../lib/dotnet-case.ts';
import { inTurns, turn } from '../../../lib/event-loop.ts';
import { efTicks, msToTicks } from '../../../lib/zone.ts';
import { jobCheckouts, standing, timeOut, type CheckoutRecord, type Standing } from '../../../stock/checkouts.ts';
import { kitCheckouts, type KitCheckout } from '../../../stock/kits.ts';
import { comesBack, machinesLater } from '../../../stock/machines.ts';
import { jobMovements, usedInMachine, usedPieces, type StockMovement } from '../../../stock/movements.ts';
import { sumOf } from '../../dashboard/summary.ts';
import type { JobLines } from '../query.ts';
import { clientIdOf, clientNames, itemNames } from './lookups.ts';

export interface JobFilter {
    readonly client: string | null;
    readonly jobNumber: string | null;
    readonly item: string | null;
    readonly show: JobLines;
}
export const NO_JOB_FILTER: JobFilter = { client: null, jobNumber: null, item: null, show: 'All' };
export const isEmptyFilter = (f: JobFilter): boolean => f.client === null && f.jobNumber === null && f.item === null && f.show === 'All';

export interface JobConsumable {
    readonly itemName: string;
    readonly quantityUsed: number;
    readonly client: string | null;
}

export interface JobCheckout {
    /** Who has or had it, or the machine it is or was in */
    readonly who: string;
    readonly inMachine: boolean;
    readonly quantity: number;
    /** The times as stored (UTC); ended when it came back or was marked lost */
    readonly checkedOutAt: string;
    readonly endedAt: string | null;
    /** In ticks, up to now while it is out */
    readonly duration: bigint;
    readonly standing: Standing;
    /** It is in a machine now, and expected back from the client who has that */
    readonly expectedBack: boolean;
    readonly client: string | null;
    /** The serial number of the piece; null: none is known */
    readonly serial: string | null;
}

export interface JobReusable {
    readonly itemName: string;
    readonly checkouts: readonly JobCheckout[];
}

export interface JobSummary {
    readonly jobNumber: string;
    /** As stored (UTC) */
    readonly lastActivityAt: string;
    readonly consumables: readonly JobConsumable[];
    readonly reusables: readonly JobReusable[];
}

/** The pieces of an item that were lost or written off for the job. */
export const units = (item: JobReusable, state: 'Lost' | 'Written off'): number =>
    sumOf(item.checkouts.filter((c) => c.standing === state).map((c) => c.quantity));
export const jobUnits = (job: JobSummary, state: 'Lost' | 'Written off'): number => sumOf(job.reusables.map((r) => units(r, state)));
/** The time all checkouts of an item took together, in ticks. */
export const totalTimeOut = (item: JobReusable): bigint => item.checkouts.reduce((sum, c) => sum + c.duration, 0n);

export interface JobOptions {
    readonly lang: string;
    /** The clock, ms since 1970 */
    readonly now: number;
    /** The request's text for an item whose row is gone; the filter finds it too */
    readonly deleted: string;
}

/** Rows by a key, in the order the keys come first (ToLookup, GroupBy). */
function groupBy<T, K>(rows: Iterable<T>, keyOf: (row: T) => K): Map<K, T[]> {
    const groups = new Map<K, T[]>();
    for (const row of rows) {
        const key = keyOf(row);
        const group = groups.get(key);
        if (group === undefined) groups.set(key, [row]);
        else group.push(row);
    }
    return groups;
}

/** Lines after which the event loop is free; one job is one step, whatever it holds. */
const LINES = 500;

/** groupBy for every line of the report, with turns. */
async function byJob<T extends { readonly jobNumber: string | null }>(rows: readonly T[]): Promise<Map<string, T[]>> {
    const groups = new Map<string, T[]>();
    await inTurns(rows, (row) => {
        const key = upperOrdinal(row.jobNumber!);
        const group = groups.get(key);
        if (group === undefined) groups.set(key, [row]);
        else group.push(row);
    });
    return groups;
}

const matches = (wanted: string | null, text: string | null): boolean => wanted === null || (text !== null && containsIgnoreCase(text, wanted));

const isShown = (c: CheckoutRecord, show: JobLines): boolean => {
    if (show === 'All' || show === 'Reusable') return true;
    const state = standing(c);
    return (show === 'Out' && state === 'Checked out') || (show === 'Returned' && state === 'Returned')
        || (show === 'Lost' && state === 'Lost') || (show === 'WrittenOff' && state === 'Written off');
};

export async function jobReport(db: Db, filter: JobFilter, { lang, now, deleted }: JobOptions): Promise<JobSummary[]> {
    const checkouts = await byJob(await jobCheckouts(db));
    const movements = await byJob(await jobMovements(db));
    const kits = await byJob([...(await kitCheckouts(db)).values()].filter((k) => k.jobNumber !== null));
    const [items, clients] = [await itemNames(db), clientNames(db)];
    const byText = cultureCompare(lang);
    const nowTicks = msToTicks(now), where = machinesLater(db);

    const nameOf = (itemId: number): string => items.get(itemId)?.name ?? deleted;
    const clientOf = (clientId: number | null): string | null => (clientId === null ? null : clients.get(clientId)?.name ?? null);
    const isItem = (itemId: number): boolean => matches(filter.item, nameOf(itemId)) || matches(filter.item, items.get(itemId)?.sku ?? null);
    const isClient = (who: string | null, clientId: number | null): boolean => {
        const client = clientId === null ? undefined : clients.get(clientId);
        return matches(filter.client, who) || (client !== undefined && (matches(filter.client, client.name) || matches(filter.client, client.number)));
    };
    const whoOf = (c: CheckoutRecord): string => (c.installedIn === null ? null : where(c.installedIn).chain[0]?.text) ?? c.checkedOutBy;
    /** Also of a part that came out of a client's machine: that one is with its client. */
    const ownerOf = (c: CheckoutRecord): number | null =>
        clientIdOf(c, where) ?? (c.installedIn?.kind === 'client' ? where(c.installedIn).client?.id ?? null : null);
    const isTakenByClient = (c: CheckoutRecord): boolean => isClient(c.inMachine ? null : c.checkedOutBy, ownerOf(c));
    const isUsedByClient = (m: StockMovement): boolean => isClient(usedInMachine(m) ? null : m.usedBy, m.clientId);

    const consumables = (rows: readonly StockMovement[]): JobConsumable[] => {
        const client = (m: StockMovement): string | null => (m.clientId === null ? null : clientOf(m.clientId) ?? (usedInMachine(m) ? null : m.usedBy));
        const lines = [...groupBy(rows, (m) => JSON.stringify([m.itemId, m.clientId, client(m)])).values()].map((group) => ({
            itemName: nameOf(group[0]!.itemId), quantityUsed: sumOf(group.map(usedPieces)), client: client(group[0]!),
        })).filter(({ quantityUsed }) => quantityUsed > 0);
        return sortBy(lines, (a, b) => byText(a.itemName, b.itemName), (a, b) => byText(a.client, b.client));
    };
    const reusables = (rows: readonly CheckoutRecord[]): JobReusable[] => {
        const taken = [...groupBy(rows, (c) => c.itemId)].map(([itemId, group]) => ({
            itemName: nameOf(itemId),
            checkouts: sortBy(group.map((c) => ({ c, out: efTicks(c.checkedOutAt) })), (a, b) => ascending(a.out, b.out)).map(({ c }) => ({
                who: whoOf(c), inMachine: c.inMachine, quantity: c.quantity, checkedOutAt: c.checkedOutAt,
                endedAt: c.checkedInAt, duration: timeOut(c, nowTicks), standing: standing(c),
                expectedBack: c.installedIn !== null && standing(c) === 'Installed' && comesBack(c, where(c.installedIn)), client: clientOf(ownerOf(c)), serial: c.serial,
            })),
        }));
        return sortBy(taken, (a, b) => byText(a.itemName, b.itemName));
    };

    const jobs: { job: JobSummary; last: bigint }[] = [];
    let lines = 0;
    for (const key of new Set([...checkouts.keys(), ...movements.keys()])) {
        const [out, moved, taken]: [CheckoutRecord[], StockMovement[], KitCheckout[]] = [checkouts.get(key) ?? [], movements.get(key) ?? [], kits.get(key) ?? []];
        if ((lines += out.length + moved.length) >= LINES) {
            lines = 0;
            await turn();
        }
        const jobNumber = (out[0] ?? moved[0]!).jobNumber!;
        if (!matches(filter.jobNumber, jobNumber)) continue;

        const shownCheckouts = out.filter((c) => isShown(c, filter.show) && isTakenByClient(c) && isItem(c.itemId));
        // Used items without a client of their own belong to the client only if the whole job does. A kit of used items
        // only has no checkout records, its client is stored with the kit. What went into a machine that is with no client, or
        // with one that was deleted since, says nothing about whose job it is, a part as well as what was used up there.
        const takers = filter.client === null ? [] : [
            ...out.filter((c) => !c.inMachine || ownerOf(c) !== null).map(isTakenByClient), ...taken.map((k) => isClient(k.checkedOutBy, k.clientId)),
            ...moved.filter((m) => m.usedBy !== null && (clientOf(m.clientId) !== null || !usedInMachine(m))).map(isUsedByClient),
        ];
        const isWholeJob = filter.client === null || (takers.length > 0 && takers.every((yes) => yes));
        const shownMovements = filter.show === 'All' || filter.show === 'Used'
            ? moved.filter((m) => isItem(m.itemId) && (isWholeJob || isUsedByClient(m))) : [];
        const used = consumables(shownMovements);
        if (shownCheckouts.length === 0 && used.length === 0) continue;

        const times = [...out.map((c) => c.checkedInAt ?? c.checkedOutAt), ...moved.map((m) => m.timestamp)].map((at) => ({ at, ticks: efTicks(at) }));
        const last = times.reduce((a, b) => (b.ticks > a.ticks ? b : a));
        jobs.push({
            job: { jobNumber, lastActivityAt: last.at, consumables: used, reusables: reusables(shownCheckouts) }, last: last.ticks,
        });
    }
    return sortBy(jobs, (a, b) => descending(a.last, b.last)).map(({ job }) => job);
}
