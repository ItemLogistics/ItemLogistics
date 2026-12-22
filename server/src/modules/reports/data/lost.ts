// Reports > Lost Items (#65 step 9) as ReportService built it: what is lost, the last one first by the time it was
// marked (else checked out); or what was written off in a period of whole days in the site's time zone, the last one
// first.
import type { Db } from '../../../db/sqlite.ts';
import { descending } from '../../../lib/collate.ts';
import { inTurns, sortInTurns } from '../../../lib/event-loop.ts';
import { dayRange, efTicks } from '../../../lib/zone.ts';
import { lostCheckouts, writtenOffCheckouts, type CheckoutRecord } from '../../../stock/checkouts.ts';
import { checkedSum } from '../../dashboard/summary.ts';
import type { Days } from '../query.ts';
import { clientNames, itemNames } from './lookups.ts';

export interface LostRow {
    readonly itemId: number;
    readonly itemName: string;
    readonly itemLocation: string | null;
    readonly sku: string | null;
    readonly lastCheckedOutBy: string;
    readonly clientName: string | null;
    readonly quantity: number;
    /** The times as stored (UTC) */
    readonly lostAt: string;
    readonly jobNumber: string | null;
    readonly notes: string | null;
    readonly writtenOffAt: string | null;
    readonly writtenOffBy: string | null;
}

export interface LostReport {
    readonly rows: readonly LostRow[];
    /** The pieces of every row; a sum outside an int fails, as in .NET */
    readonly total: number;
}

async function report(db: Db, records: readonly CheckoutRecord[], unknown: string, newest: (row: LostRow) => string): Promise<LostReport> {
    const [items, clients] = [await itemNames(db), clientNames(db)];
    const rows: { row: LostRow; at: bigint }[] = [];
    await inTurns(records, (r) => {
        const item = items.get(r.itemId);
        const row: LostRow = {
            itemId: r.itemId, itemName: item?.name ?? unknown, itemLocation: item?.location ?? null, sku: item?.sku ?? null,
            lastCheckedOutBy: r.checkedOutBy, clientName: r.clientId === null ? null : clients.get(r.clientId)?.name ?? null,
            quantity: r.quantity, lostAt: r.checkedInAt ?? r.checkedOutAt, jobNumber: r.jobNumber, notes: r.notes,
            writtenOffAt: r.writtenOffAt, writtenOffBy: r.writtenOffBy,
        };
        rows.push({ row, at: efTicks(newest(row)) });
    });
    const sorted = (await sortInTurns(rows, (a, b) => descending(a.at, b.at))).map(({ row }) => row);
    return { rows: sorted, total: checkedSum(sorted.map((r) => r.quantity)) };
}

/** unknown: the request's text for an item whose row is gone. */
export const lostReport = async (db: Db, unknown: string): Promise<LostReport> => report(db, await lostCheckouts(db), unknown, (row) => row.lostAt);

export const writtenOffReport = async (db: Db, { from, to }: Days, zone: string, unknown: string): Promise<LostReport> =>
    report(db, await writtenOffCheckouts(db, dayRange(zone, from, to)), unknown, (row) => row.writtenOffAt!);
