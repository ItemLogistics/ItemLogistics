// Reads whole CSV records rather than lines, because a quoted value such as an address may span several lines
// (CsvRecordReader of the .NET app, #65 step 10f): "" for a quote inside quotes, carriage returns left out everywhere, white
// space around a value cut. A last line without a line end counts too. A comma or a semicolon separates the values; the
// header line decides by the rule of the item import (item-csv.ts).
import { isUtf8 } from 'node:buffer';
import { trimNet } from './dotnet-case.ts';
import { itemCsvForm } from './item-csv.ts';
import { utf8Body } from './json-body.ts';

export function csvRecords(text: string): string[][] {
    const { separator, start } = itemCsvForm(text, true);
    const records: string[][] = [];
    let record: string[] = [], value = '', quoted = false;
    const take = (): void => {
        record.push(trimNet(value));
        value = '';
    };
    // A first line sep=; is no record. Files with commas are read as they always were, so there it stays one
    for (let i = separator === ';' ? start : 0; i < text.length; i++) {
        const ch = text[i]!;
        if (ch === '\r') continue;
        if (quoted) {
            if (ch !== '"') value += ch;
            else if (text[i + 1] === '"') value += text[++i]!;
            else quoted = false;
        } else if (ch === '"') quoted = true;
        else if (ch === separator) take();
        else if (ch === '\n') {
            take();
            records.push(record);
            record = [];
        } else value += ch;
    }
    if (value !== '' || record.length > 0) {
        take();
        records.push(record);
    }
    return records;
}

const MARKS: readonly [string, readonly number[]][] = [
    ['utf-8', [0xef, 0xbb, 0xbf]], ['utf-32le', [0xff, 0xfe, 0, 0]], ['utf-32be', [0, 0, 0xfe, 0xff]], ['utf-16le', [0xff, 0xfe]], ['utf-16be', [0xfe, 0xff]],
];

/**
 * The text of a file, for every import: in the encoding its byte order mark names, the mark left out. Without one it is
 * UTF-8 if all of it is valid UTF-8, else Windows-1252, as a spreadsheet with German settings often saves a CSV file.
 */
export function fileText(bytes: Uint8Array): string {
    const charset = MARKS.find(([, mark]) => mark.every((b, i) => bytes[i] === b))?.[0] ?? null;
    if (charset === null && !isUtf8(bytes)) return new TextDecoder('windows-1252').decode(bytes);
    return new TextDecoder().decode(utf8Body(bytes, charset));
}
