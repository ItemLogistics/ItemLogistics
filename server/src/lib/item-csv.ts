// The records of a CSV file, for the import of items and of clients (#65 step 10i).
//
// - A comma or a semicolon separates the cells, one of them in the whole file: spreadsheets with German settings write the
//   semicolon. The header line tells which (itemCsvForm); the other one is text. A record ends at CRLF, LF or CR outside
//   quotes.
// - A quotation mark opens a quoted cell only as the first character of the cell; anywhere else it is an ordinary
//   character. In a quoted cell "" is one mark, and separators and line ends belong to the cell.
// - After the closing mark only white space may stand before the separator or the end of the record. Anything else, and a
//   mark that is never closed, is a BadQuote: guessing on could lose rows without a word.
// - White space before the first mark of a cell makes it an ordinary character too. The import of clients refuses such a cell
//   (spacedMarks): files have been written with a space behind each comma, and an address in quotes would fall apart there.
// - A separator at the end of a record starts no further cell. Cells are trimmed.
import { NET_WHITE, trimNet } from './dotnet-case.ts';

export interface ItemCsvRecord {
    /** The number of the line the record starts on, from 1. */
    readonly line: number;
    /** Empty for a blank line, which is a record too, so that the first record is the header line. */
    readonly cells: readonly string[];
}

/** A quotation mark is missing or in the wrong place. */
export class BadQuote extends Error {
    /** The number of the line the record starts on. */
    readonly line: number;
    constructor(line: number) {
        super(`a quotation mark is missing or in the wrong place in the record of line ${line}`);
        this.line = line;
    }
}

export type Separator = ',' | ';';

/** How a file is written: what separates its cells, and where its header line begins (start) and which line that is. */
export interface ItemCsvForm {
    readonly separator: Separator;
    readonly start: number;
    readonly line: number;
}

const PLAIN = { ',': /[^,\r\n]*/y, ';': /[^;\r\n]*/y } as const;
// "sep=;" as the first line tells Excel the separator and is no row. A spreadsheet that took it for one put it in quotes
// or filled the row up with separators.
const SEP_LINE = /"?sep=[,;]"?[,;]*[ \t]*(?:\r\n|\r|\n|$)/iy;
// White space but line ends (class subtraction needs the v flag)
const WHITE = new RegExp(`[[${NET_WHITE}]--[\\r\\n]]*`, 'vy');
const LINE_END = /\r\n|\r|\n/g;

/** What a sticky pattern matches at a place (it may be nothing). */
function at(pattern: RegExp, text: string, start: number): string {
    pattern.lastIndex = start;
    return pattern.exec(text)![0];
}

/** The header line has more semicolons than commas outside quotes: a semicolon separates the cells. Otherwise a comma does. */
function separatorOf(text: string, start: number): Separator {
    let commas = 0, semicolons = 0;
    for (let i = start, cellStart = true; i < text.length && text[i] !== '\r' && text[i] !== '\n';) {
        if (cellStart && text[i] === '"') {
            do {
                i = text.indexOf('"', i + 1) + 1;
                if (i === 0) return semicolons > commas ? ';' : ','; // never closed
            } while (text[i] === '"');
            cellStart = false;
            continue;
        }
        cellStart = text[i] === ',' || text[i] === ';';
        if (text[i] === ',') commas++;
        else if (text[i] === ';') semicolons++;
        i++;
    }
    return semicolons > commas ? ';' : ',';
}

export function itemCsvForm(text: string): ItemCsvForm {
    SEP_LINE.lastIndex = 0;
    const start = SEP_LINE.exec(text)?.[0].length ?? 0;
    return { separator: separatorOf(text, start), start, line: start === 0 ? 1 : 2 };
}

/**
 * The records from the header on in the order of the file, one at a time, so that a long file can be read in turns. Throws
 * BadQuote. spacedMarks: whether a cell may begin with white space and a quotation mark.
 */
export function* itemCsvRecords(text: string, form: ItemCsvForm = itemCsvForm(text), spacedMarks = true): Generator<ItemCsvRecord, void, undefined> {
    const { separator } = form, plain = PLAIN[separator];
    for (let i = form.start, line = form.line; i < text.length;) {
        const start = line, cells: string[] = [];
        const ended = (): boolean => i >= text.length || text[i] === '\r' || text[i] === '\n';
        let blank = true;
        do {
            let value = '';
            if (text[i] === '"') {
                blank = false;
                for (let open = true; open;) {
                    const mark = text.indexOf('"', i + 1);
                    if (mark < 0) throw new BadQuote(start);
                    value += text.slice(i + 1, mark);
                    i = mark + 1;
                    open = text[i] === '"';
                    if (open) value += '"';
                }
                line += value.match(LINE_END)?.length ?? 0;
                i += at(WHITE, text, i).length;
                if (!ended() && text[i] !== separator) throw new BadQuote(start);
            } else {
                value = at(plain, text, i);
                if (!spacedMarks && trimNet(value).startsWith('"')) throw new BadQuote(start);
                i += value.length;
            }
            cells.push(trimNet(value));
            if (ended()) break;
            blank = false;
            i++; // the separator
        } while (!ended());
        yield { line: start, cells: blank && cells[0] === '' ? [] : cells };
        i += text.startsWith('\r\n', i) ? 2 : 1;
        line++;
    }
}
