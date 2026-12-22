// The records of the item import's CSV file (#65 step 10i). Not the clients' reader (lib/csv-read.ts, with the clients'
// rules): that one opens a quoted part at any quotation mark, so a name such as Monitor 27" would swallow the rows behind it.
//
// - A comma separates the cells; a record ends at CRLF, LF or CR outside quotes.
// - A quotation mark opens a quoted cell only as the first character of the cell; anywhere else it is an ordinary
//   character. In a quoted cell "" is one mark, and commas and line ends belong to the cell.
// - After the closing mark only white space may stand before the comma or the end of the record. Anything else, and a mark
//   that is never closed, is a BadQuote: guessing on could lose rows without a word.
// - A comma at the end of a record starts no further cell. Cells are trimmed.
import { NET_WHITE, trimNet } from './dotnet-case.ts';

export interface ItemCsvRecord {
    /** The number of the line the record starts on, from 1. */
    readonly line: number;
    /** Empty for a blank line, which is a record too, so that the first record is the first line of the file. */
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

const PLAIN = /[^,\r\n]*/y;
// White space but line ends (class subtraction needs the v flag)
const WHITE = new RegExp(`[[${NET_WHITE}]--[\\r\\n]]*`, 'vy');
const LINE_END = /\r\n|\r|\n/g;

/** What a sticky pattern matches at a place (it may be nothing). */
function at(pattern: RegExp, text: string, start: number): string {
    pattern.lastIndex = start;
    return pattern.exec(text)![0];
}

/** The records in the order of the file, one at a time, so that a long file can be read in turns. Throws BadQuote. */
export function* itemCsvRecords(text: string): Generator<ItemCsvRecord, void, undefined> {
    for (let i = 0, line = 1; i < text.length;) {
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
                if (!ended() && text[i] !== ',') throw new BadQuote(start);
            } else {
                value = at(PLAIN, text, i);
                i += value.length;
            }
            cells.push(trimNet(value));
            if (ended()) break;
            blank = false;
            i++; // the comma
        } while (!ended());
        yield { line: start, cells: blank && cells[0] === '' ? [] : cells };
        i += text.startsWith('\r\n', i) ? 2 : 1;
        line++;
    }
}
