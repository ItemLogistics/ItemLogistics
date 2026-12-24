// The files of the Reports page (#65 step 9) as text, in parts of about 1,000 rows with the event loop free between
// them (lib/csv.ts csvDownload sends them): the checkouts, the jobs, the lost or written-off pieces, and the inventory.
// A request given up (signal) stops them there. Their headers, types and states are English in every language. The
// inventory file is what the import reads, so it keeps rules of its own: always commas, and quotes only around a comma,
// a quote or a line end. The three lists end with SerialNumber, the piece a line is about (#10). The import takes the apostrophe of a guarded cell off again. It does not read
// SerialNumbers yet (#10) and names that column as not used.
import { csvLine, csvNumber, csvSeparator, csvTime, guarded } from '../../lib/csv.ts';
import { spanMs } from '../../lib/zone.ts';
import { endedAt } from '../../stock/checkouts.ts';
import { type ReportItem } from '../../stock/items.ts';
import { turn } from '../../lib/event-loop.ts';
import type { CheckoutRow } from './data/checkout-list.ts';
import type { JobSummary } from './data/jobs.ts';
import type { LostRow } from './data/lost.ts';
import { typeName } from './data/stock.ts';

const PART = 1_000;

async function parts(header: string, lines: Iterable<string>, signal?: AbortSignal): Promise<string[]> {
    const out: string[] = [];
    let part = [header];
    for (const line of lines) {
        part.push(line);
        if (part.length < PART) continue;
        out.push(part.join(''));
        part = [];
        await turn();
        signal?.throwIfAborted();
    }
    if (part.length > 0) out.push(part.join(''));
    return out;
}

export function checkoutsCsv(rows: readonly CheckoutRow[], lang: string, signal?: AbortSignal): Promise<string[]> {
    const separator = csvSeparator(lang);
    return parts(csvLine(['Client', 'Person', 'Item', 'SKU', 'Quantity', 'Status', 'CheckedOut (UTC)', 'Ended (UTC)', 'Job', 'Notes', 'Kit', 'SerialNumber'], separator),
        rows.values().map((r) => csvLine([r.clientName, r.standing === 'In check' ? '' : r.storedBy, r.itemName, r.sku, csvNumber(r.quantity), r.standing, csvTime(r.checkedOutAt),
            csvTime(endedAt(r)), r.jobNumber, r.notes, r.kitName, r.serial], separator)), signal);
}

function* jobLines(jobs: readonly JobSummary[]): Generator<(string | null)[]> {
    for (const { jobNumber, consumables, reusables } of jobs) {
        for (const used of consumables)
            yield [jobNumber, used.itemName, 'Consumable', csvNumber(used.quantityUsed), '', '', '', '', '', used.client, ''];
        for (const { itemName, checkouts } of reusables)
            for (const c of checkouts)
                yield [jobNumber, itemName, 'Reusable', csvNumber(c.quantity), c.who, csvTime(c.checkedOutAt), csvTime(c.endedAt),
                    csvNumber(Math.trunc(spanMs(c.duration) / 60_000)), c.standing, c.client, c.serial];
    }
}

export function jobsCsv(jobs: readonly JobSummary[], lang: string, signal?: AbortSignal): Promise<string[]> {
    const separator = csvSeparator(lang);
    return parts(csvLine(['Job', 'Item', 'Type', 'Quantity', 'Who', 'CheckedOut (UTC)', 'Ended (UTC)', 'MinutesOut', 'Status', 'Client', 'SerialNumber'], separator),
        jobLines(jobs).map((cells) => csvLine(cells, separator)), signal);
}

export function lostCsv(rows: readonly LostRow[], lang: string, signal?: AbortSignal): Promise<string[]> {
    const separator = csvSeparator(lang);
    return parts(csvLine(['Item', 'SKU', 'Location', 'Quantity', 'LastWith', 'Client', 'Job', 'Lost (UTC)', 'WrittenOff (UTC)', 'WrittenOffBy', 'Notes', 'SerialNumber'], separator),
        rows.values().map((r) => csvLine([r.itemName, r.sku, r.itemLocation, csvNumber(r.quantity), r.storedBy, r.clientName, r.jobNumber,
            csvTime(r.lostAt), csvTime(r.writtenOffAt), r.writtenOffBy, r.notes, r.serial], separator)), signal);
}

function inventoryCell(text: string | null): string {
    // A text that has such an apostrophe itself gets one more, for the import to take off
    const cell = /^'+[=+\-@\t\r\n＝＋－＠]/.test(text ?? '') ? `'${text}` : guarded(text ?? '');
    return /[,"\n\r]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
}

/**
 * Every item by Name and then Id, with its tags and the serial numbers of its pieces each joined by "; ", which no serial
 * number holds. The column SerialNumbers is always there and always the last one, so that a script sees one header.
 */
export const inventoryCsv = (items: readonly ReportItem[], tags: ReadonlyMap<number, readonly string[]>, serials: ReadonlyMap<number, readonly string[]>,
    signal?: AbortSignal): Promise<string[]> =>
    parts('Type,Name,Quantity,MinimumQuantity,SKU,Location,Category,ExpiryDate,Description,ScanWarning,Tags,SerialNumbers\n',
        items.values().map((i) => `${[typeName(i.type), i.name, csvNumber(i.quantity), csvNumber(i.minimum), i.sku, i.location, i.category, i.expiry,
            i.description, i.scanWarning, (tags.get(i.id) ?? []).join('; '), (serials.get(i.id) ?? []).join('; ')].map(inventoryCell).join(',')}\n`), signal);

/** The name of a file with the day it was made. */
export const fileName = (kind: 'inventory' | 'jobs' | 'checkouts' | 'lost' | 'written-off', day: string): string => `${kind}-${day}.csv`;
