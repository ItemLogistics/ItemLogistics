// The files of the Reports page (#65 step 9) as text, in parts of at most 1,000 rows with the event loop free between
// them (lib/csv.ts csvDownload sends them): the checkouts, the jobs, the lost or written-off pieces, the pieces with a serial number, the software on them, and the inventory.
// A request given up (signal) stops them there. Their headers, types and states are English in every language. The
// inventory file is what the import reads, so it keeps rules of its own: always commas, and quotes only around a comma,
// a quote or a line end. The import takes the apostrophe of a guarded cell off again. The inventory ends with
// SerialNumbers, which the import reads (#10). The three lists end with SerialNumber, the piece a line is about, and Machine, the
// one a part is in or was in (#11). A machine is only there and never in the column of who had it, and the client is the one who
// has the machine. The checkouts have CheckPlace behind it, where something is in check (#455), and at the end what each belongs to that was agreed with
// its client (#461), only while there is such an entry and under the name an admin gave them. What was written off without being lost has
// no time it was lost, and where it was in the place of who had it. A part expected back from that client has its own state in the files of the checkouts, the jobs and the pieces.
// The additional number of a piece (#457) is there only while its module is on, under the name an admin gave it: in the list of the pieces
// behind their serial numbers, and at the end of the lost ones. The condition of a piece (#455) is the last column of both, only while there is one.
// The audit history (#236) has a line for each value that changed, and at its end the number and the check value of the last entry.
import { csvLine, csvNumber, csvSeparator, csvTime, guarded } from '../../lib/csv.ts';
import { spanMs } from '../../lib/zone.ts';
import { endedAt } from '../../stock/checkouts.ts';
import { type ReportItem } from '../../stock/items.ts';
import { turn } from '../../lib/event-loop.ts';
import type { Head } from '../../audit/chain.ts';
import { headedAssetNumberName } from '../asset-number/name.ts';
import type { WholeEntry } from '../audit/describe.ts';
import type { CheckoutRow } from './data/checkout-list.ts';
import type { JobSummary } from './data/jobs.ts';
import type { LostRow } from './data/lost.ts';
import type { PieceRow } from './data/pieces.ts';
import type { SoftwareRow } from './data/software.ts';
import { typeName } from './data/stock.ts';
import type { Translate } from '../texts/catalog.ts';

/** A part ends after so many lines, or so many characters. */
const PART = 1_000, PART_LENGTH = 1_000_000;

async function* inParts(header: string, lines: Iterable<string>, signal?: AbortSignal): AsyncGenerator<string> {
    let part = [header], length = 0;
    for (const line of lines) {
        part.push(line);
        length += line.length;
        if (part.length < PART && length < PART_LENGTH) continue;
        yield part.join('');
        [part, length] = [[], 0];
        await turn();
        signal?.throwIfAborted();
    }
    if (part.length > 0) yield part.join('');
}
const parts = (header: string, lines: Iterable<string>, signal?: AbortSignal): Promise<string[]> => Array.fromAsync(inParts(header, lines, signal));

/** A part expected back has a state of its own. */
const stateOf = ({ expectedBack, standing }: { readonly expectedBack: boolean; readonly standing: string }): string => (expectedBack ? 'Expected back' : standing);

/** place: with the check place of what is in check; a client has nothing there. service: the heading of the last column (serviceColumn), null: the file has none. */
export function checkoutsCsv(rows: readonly CheckoutRow[], lang: string, signal?: AbortSignal, { place = true, service = null }: { readonly place?: boolean; readonly service?: string | null } = {}): Promise<string[]> {
    const separator = csvSeparator(lang);
    return parts(csvLine(['Client', 'Person', 'Item', 'SKU', 'Quantity', 'Status', 'CheckedOut (UTC)', 'Ended (UTC)', 'Job', 'Notes', 'Kit', 'SerialNumber', 'Machine', ...(place ? ['CheckPlace'] : []), ...(service === null ? [] : [service])], separator),
        rows.values().map((r) => csvLine([r.clientName, r.standing === 'In check' || r.machine !== null ? '' : r.storedBy, r.itemName, r.sku, csvNumber(r.quantity), stateOf(r), csvTime(r.checkedOutAt),
            csvTime(endedAt(r)), r.jobNumber, r.notes, r.kitName, r.serial, r.machine, ...(place ? [r.checkPlace] : []), ...(service === null ? [] : [r.service?.name ?? null])], separator)), signal);
}

function* jobLines(jobs: readonly JobSummary[]): Generator<(string | null)[]> {
    for (const { jobNumber, consumables, reusables } of jobs) {
        for (const used of consumables)
            yield [jobNumber, used.itemName, 'Consumable', csvNumber(used.quantityUsed), '', '', '', '', '', used.client, '', ''];
        for (const { itemName, checkouts } of reusables)
            for (const c of checkouts)
                yield [jobNumber, itemName, 'Reusable', csvNumber(c.quantity), c.inMachine ? '' : c.who, csvTime(c.checkedOutAt), csvTime(c.endedAt),
                    csvNumber(Math.trunc(spanMs(c.duration) / 60_000)), stateOf(c), c.client, c.serial, c.inMachine ? c.who : ''];
    }
}

export function jobsCsv(jobs: readonly JobSummary[], lang: string, signal?: AbortSignal): Promise<string[]> {
    const separator = csvSeparator(lang);
    return parts(csvLine(['Job', 'Item', 'Type', 'Quantity', 'Who', 'CheckedOut (UTC)', 'Ended (UTC)', 'MinutesOut', 'Status', 'Client', 'SerialNumber', 'Machine'], separator),
        jobLines(jobs).map((cells) => csvLine(cells, separator)), signal);
}

/** What the columns depend on that a file has only sometimes. */
export interface PieceColumns {
    /** What the additional number of a piece is called (assetNumberName); null while its module is off: the file has no such column */
    readonly asset: string | null;
    /** There is a condition, so the file has a column for it */
    readonly conditions: boolean;
}

export function lostCsv(rows: readonly LostRow[], lang: string, signal?: AbortSignal, { asset, conditions }: PieceColumns = { asset: null, conditions: false }): Promise<string[]> {
    const separator = csvSeparator(lang);
    return parts(csvLine(['Item', 'SKU', 'Location', 'Quantity', 'LastWith', 'Client', 'Job', 'Lost (UTC)', 'WrittenOff (UTC)', 'WrittenOffBy', 'Notes', 'SerialNumber', 'Machine', ...(asset === null ? [] : [headedAssetNumberName(asset)]), ...(conditions ? ['Condition'] : [])], separator),
        rows.values().map((r) => csvLine([r.itemName, r.sku, r.itemLocation, csvNumber(r.quantity), r.direct && r.storedBy === '' ? 'On the shelf' : r.wasIn === null ? r.storedBy : '', r.clientName, r.jobNumber,
            r.direct ? '' : csvTime(r.lostAt), csvTime(r.writtenOffAt), r.writtenOffBy, r.notes, r.serial, r.wasIn?.machine ?? null, ...(asset === null ? [] : [r.asset]), ...(conditions ? [r.condition?.name ?? null] : [])], separator)), signal);
}

/** The pieces with a serial number. What is in check, or was lost there, has its place in a column of its own and nobody in that of a person; a prepared order (#454) is in that. */
export function piecesCsv(rows: readonly PieceRow[], lang: string, { asset, conditions }: PieceColumns, signal?: AbortSignal): Promise<string[]> {
    const separator = csvSeparator(lang);
    return parts(csvLine(['Item', 'SKU', 'SerialNumber', ...(asset === null ? [] : [headedAssetNumberName(asset)]), 'Location', 'Status', 'Person', 'Client', 'Machine', 'CheckPlace', ...(conditions ? ['Condition'] : [])], separator),
        rows.values().map((r) => csvLine([r.itemName, r.sku, r.serial, ...(asset === null ? [] : [r.asset]), r.location, stateOf({ expectedBack: r.expectedBack, standing: r.state }), r.state === 'Prepared' ? r.storedBy : r.person, r.clientName,
            r.machine, r.check?.place ?? null, ...(conditions ? [r.condition?.name ?? null] : [])], separator)), signal);
}

const STATES = { current: 'Current', soon: 'Expiring soon', expired: 'Expired' } as const satisfies Record<SoftwareRow['state'], string>;
/** The software and the licences (#459), a row for each and each of its devices: Used is the number of its devices, the same in each of its rows. t: English, as the other files have who has a piece. */
export function softwareCsv(rows: readonly SoftwareRow[], lang: string, t: Translate, asset: string | null, signal?: AbortSignal): Promise<string[]> {
    const separator = csvSeparator(lang);
    return parts(csvLine(['Kind', 'Name', 'Version', 'Seats', 'Used', 'End', 'NextCheck', 'State', 'Item', 'SKU', 'SerialNumber', ...(asset === null ? [] : [headedAssetNumberName(asset)]), 'Location', 'With'], separator),
        rows.values().map(({ isLicence, name, version, seats, used, endsOn, nextCheckOn, state, device }) => csvLine([isLicence ? 'Licence' : 'Software', name, version, text(seats), csvNumber(used), endsOn, nextCheckOn, STATES[state],
            device?.item ?? null, device?.sku ?? null, device?.serialNumber ?? null, ...(asset === null ? [] : [device?.asset ?? null]), device?.place ?? null, device?.holder(t) ?? null], separator)), signal);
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

/** The most bytes of the file of the audit history: it is in memory until it is sent. */
export const AUDIT_MOST = 100_000_000;
export interface Place {
    /** The file has so many bytes; 0: it is sent, or there is none. */
    keep(size: number): void;
}
/**
 * Room in memory for the files of the audit history that are being made or sent, together at most two of the largest, so that
 * they never take the memory the server needs. A file that is made has the place of the largest one, then only its own.
 */
export class AuditRoom {
    #used = 0;

    /** null: there is no room now. */
    take(): Place | null {
        if (this.#used + AUDIT_MOST > 2 * AUDIT_MOST) return null;
        let held = AUDIT_MOST;
        this.#used += held;
        return {
            keep: (size) => {
                // What was given back stays so
                if (held === 0) return;
                this.#used += size - held;
                held = size;
            },
        };
    }
}

export interface AuditFile {
    /** In UTF-8: as bytes a file is outside the heap of JavaScript, whose limit would end the whole server */
    readonly parts: readonly Uint8Array[];
    readonly size: number;
    /** The lines about entries */
    readonly rows: number;
}
const text = (value: number | null): string => (value === null ? '' : csvNumber(value));

/** entries are read while the lines are made. null when it would have more than AUDIT_MOST bytes. end: of the whole history. */
export async function auditCsv(entries: Iterable<WholeEntry>, end: Head | null, lang: string, signal?: AbortSignal): Promise<AuditFile | null> {
    const separator = csvSeparator(lang);
    let rows = 0, size = 0;
    function* lines(): Generator<string> {
        for (const { head: e, user, origin, action, thing, name, changes } of entries) {
            // The same in each of its lines
            const cells = (some: readonly (string | null)[]): string => csvLine(some, separator).slice(0, -1);
            const front = cells([csvNumber(e.id), e.at.slice(0, 19), user, text(e.userId), origin, e.keyName, action, thing, text(e.entityId), name]);
            const back = cells([csvNumber(e.batch), e.takenFrom, e.hash]);
            let empty = true;
            const line = (field: string, old: string | null, now: string | null): string => {
                [empty, rows] = [false, rows + 1];
                return `${front}${separator}${cells([field, old, now])}${separator}${back}\n`;
            };
            for (const { field, old, now } of changes) yield line(field, old, now);
            // A restart changes no value and is an entry all the same
            if (empty) yield line('', null, null);
        }
        if (end !== null) yield csvLine([csvNumber(end.id), ...Array<null>(9).fill(null), 'Last entry of the history', null, null, null, null, end.hash], separator);
    }
    const header = csvLine(['Entry', 'Time (UTC)', 'User', 'UserId', 'Origin', 'ApiKey', 'Action', 'Thing', 'ThingId', 'Name', 'Field', 'Old', 'New', 'Batch', 'TakenFrom', 'Hash'], separator), made: Uint8Array[] = [];
    for await (const part of inParts(header, lines(), signal)) {
        const bytes = Buffer.from(part);
        size += bytes.length;
        if (size > AUDIT_MOST) return null;
        made.push(bytes);
    }
    return { parts: made, size, rows };
}

/** The name of a file with the day it was made. */
export const fileName = (kind: 'inventory' | 'jobs' | 'checkouts' | 'lost' | 'written-off' | 'serial-numbers' | 'software' | 'audit', day: string): string => `${kind}-${day}.csv`;
