// The CSV files a report offers (#65 step 9), as the .NET app wrote them: one line per row, each
// ending in \n, the separator of the visitor's language, a byte order mark in front.
import type { Context } from 'hono';
import { moment } from './ef-date.ts';
import { turn } from './event-loop.ts';

/**
 * CultureInfo.CurrentCulture.TextInfo.ListSeparator of the app's languages: Excel splits a file only at the separator
 * of its own language, which is a semicolon in German.
 */
export const csvSeparator = (lang: string): ';' | ',' => (lang === 'de' ? ';' : ',');

const LONG_MIN = -(2n ** 63n);
const LONG_MAX = 2n ** 63n - 1n;

/**
 * long.TryParse(text) in the app's languages: white space (\t to \r and the space) at both ends, one leading + or -,
 * ASCII digits, then any number of NUL characters; false outside the 64 bits.
 */
function isLong(text: string): boolean {
    const m = text.match(/^[\t-\r ]*([+-]?)([0-9]+)[\t-\r ]*\0*$/);
    if (m === null) return false;
    const digits = m[2]!.replace(/^0+(?=[0-9])/, '');
    if (digits.length > 19) return false;
    const value = m[1] === '-' ? -BigInt(digits) : BigInt(digits);
    return value >= LONG_MIN && value <= LONG_MAX;
}

/**
 * A text that starts with =, +, -, @ (or the full-width form of one), a tab, a carriage return or a line feed gets a
 * leading apostrophe, so a spreadsheet shows it as text; a whole number stays as it is. The import of the inventory
 * takes the apostrophe off again (modules/inventory/import.ts, the same signs).
 */
export const guarded = (text: string): string =>
    (/^[=+\-@\t\r\n\uFF1D\uFF0B\uFF0D\uFF20]/.test(text) && !isLong(text) ? `'${text}` : text);

/** One cell: guarded, then in quotes when the text holds a separator, a quote or a line end. */
export function csvCell(text: string): string {
    const cell = guarded(text);
    return /[,;"\n\r]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
}

/** A whole number in the invariant culture. */
export const csvNumber = (value: number | bigint): string => String(value);

/** A stored UTC time as yyyy-MM-dd HH:mm, the rest cut; '' for none. Read as the lists sort and filter it. */
export const csvTime = (value: string | null): string => (value === null ? '' : moment(value).key.slice(0, 16));

/** One line with its line end; null is an empty cell. */
export const csvLine = (cells: readonly (string | null)[], separator: string): string =>
    `${cells.map((c) => csvCell(c ?? '')).join(separator)}\n`;

const BOM = Uint8Array.of(0xef, 0xbb, 0xbf);
const utf8 = new TextEncoder();

/**
 * The file as an answer. parts: its text in pieces that end at line ends, in order; each is encoded on its own when it is
 * sent, unless it already is, and the pieces are never joined, and the event loop is free before each, so a large file never
 * holds it for one long step nor is in memory twice. done: called when all of it is sent, or when the client has left.
 */
export function csvDownload(c: Context, name: string, parts: readonly (string | Uint8Array)[], done: () => void = () => {}): Response {
    const pieces = parts.filter((p) => p.length > 0);
    let next = 0;
    const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
            await turn();
            if (next === 0) controller.enqueue(BOM.slice());
            else if (next <= pieces.length) {
                const piece = pieces[next - 1]!;
                controller.enqueue(typeof piece === 'string' ? utf8.encode(piece) : piece);
            } else {
                controller.close();
                done();
            }
            next++;
        },
        cancel: done,
    });
    return c.body(body, 200, {
        'Content-Type': 'text/csv',
        'Content-Disposition': `attachment; filename=${name}; filename*=UTF-8''${name}`,
        'Content-Length': String(pieces.reduce((sum, p) => sum + Buffer.byteLength(p), BOM.length)),
    });
}
