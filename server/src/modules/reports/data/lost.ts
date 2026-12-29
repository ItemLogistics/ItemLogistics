// Reports > Lost Items (#65 step 9) as ReportService built it: what is lost, the last one first by the time it was
// marked (else checked out); or what was written off in a period of whole days in the site's time zone, the last one
// first. A part that was in a machine (#11) names it, and while it is lost the client who has that now.
import type { Db } from '../../../db/db.ts';
import { descending } from '../../../lib/collate.ts';
import { inTurns, sortInTurns } from '../../../lib/event-loop.ts';
import { dayRange, efTicks } from '../../../lib/zone.ts';
import { holderInEnglish, type Holder } from '../../../stock/check-places.ts';
import { lostCheckouts, writtenOffCheckouts, type CheckoutRecord } from '../../../stock/checkouts.ts';
import { isDirect } from '../../../stock/dto.ts';
import { machinesLater } from '../../../stock/machines.ts';
import type { Condition } from '../../../stock/units.ts';
import type { MachineNames } from '../../../stock/where-text.ts';
import { sumOf } from '../../dashboard/summary.ts';
import type { Days } from '../query.ts';
import { clientIdOf, clientNames, itemNames } from './lookups.ts';

export interface LostRow {
    readonly itemId: number;
    readonly itemName: string;
    /** Where it belongs: the own shelf of a numbered piece, else where the item is */
    readonly itemLocation: string | null;
    readonly sku: string | null;
    readonly lastCheckedOutBy: string;
    /** As stored, so in English for what was in check. */
    readonly storedBy: string;
    readonly clientName: string | null;
    readonly quantity: number;
    /** The times as stored (UTC) */
    readonly lostAt: string;
    readonly jobNumber: string | null;
    readonly notes: string | null;
    readonly writtenOffAt: string | null;
    readonly writtenOffBy: string | null;
    /** It was written off without being lost (#455): lastCheckedOutBy says that it was in check, or is empty for the shelf, and nobody lost it. */
    readonly direct: boolean;
    /** The serial number of the lost piece; null: none is known. */
    readonly serial: string | null;
    /** The additional number of that piece (#457), which is shown only while its module is on. */
    readonly asset: string | null;
    /** The condition of that piece (#455) */
    readonly condition: Condition | null;
    /** The machine it was in, and while it is lost those that one is in now; null: it was in none. */
    readonly wasIn: MachineNames | null;
}

export interface LostReport {
    readonly rows: readonly LostRow[];
    /** The pieces of every row */
    readonly total: number;
}

interface Texts {
    /** The request's text for an item whose row is gone. */
    readonly unknown: string;
    /** The request's text for who had pieces that were in check (#9); without it in English. */
    readonly holder?: Holder;
}

async function report(db: Db, records: readonly CheckoutRecord[], { unknown, holder = holderInEnglish }: Texts, newest: (row: LostRow) => string): Promise<LostReport> {
    const [items, clients] = [await itemNames(db), clientNames(db)];
    const where = machinesLater(db);
    const rows: { row: LostRow; at: bigint }[] = [];
    await inTurns(records, (r) => {
        const item = items.get(r.itemId), clientId = clientIdOf(r, where);
        // A machine that is gone: only the record still names it
        const [machine = r.checkedOutBy, ...around] = r.installedIn === null ? [] : where(r.installedIn).chain.map((m) => m.text);
        const row: LostRow = {
            itemId: r.itemId, itemName: item?.name ?? unknown, itemLocation: r.shelf ?? item?.location ?? null, sku: item?.sku ?? null,
            lastCheckedOutBy: r.check === null ? r.checkedOutBy : holder(r.check.place, r.checkedOutBy), storedBy: r.checkedOutBy, clientName: clientId === null ? null : clients.get(clientId)?.name ?? null,
            quantity: r.quantity, lostAt: r.checkedInAt ?? r.checkedOutAt, jobNumber: r.jobNumber, notes: r.notes,
            writtenOffAt: r.writtenOffAt, writtenOffBy: r.writtenOffBy, direct: isDirect(r), serial: r.serial, asset: r.asset, condition: r.condition,
            wasIn: !r.inMachine ? null : { machine, in: r.lost ? around : [] },
        };
        rows.push({ row, at: efTicks(newest(row)) });
    });
    const sorted = (await sortInTurns(rows, (a, b) => descending(a.at, b.at))).map(({ row }) => row);
    return { rows: sorted, total: sumOf(sorted.map((r) => r.quantity)) };
}

export const lostReport = async (db: Db, texts: Texts): Promise<LostReport> => report(db, await lostCheckouts(db), texts, (row) => row.lostAt);

export const writtenOffReport = async (db: Db, { from, to }: Days, zone: string, texts: Texts): Promise<LostReport> =>
    report(db, await writtenOffCheckouts(db, dayRange(zone, from, to)), texts, (row) => row.writtenOffAt!);
