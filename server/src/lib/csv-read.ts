// Reads whole CSV records rather than lines, because a quoted value such as an address may span several lines
// (CsvRecordReader of the .NET app, #65 step 10f): comma separated, "" for a quote inside quotes, carriage returns left
// out everywhere, white space around a value cut. A last line without a line end counts too.
import { trimNet } from './dotnet-case.ts';
import { utf8Body } from './json-body.ts';

export function csvRecords(text: string): string[][] {
    const records: string[][] = [];
    let record: string[] = [], value = '', quoted = false;
    const take = (): void => {
        record.push(trimNet(value));
        value = '';
    };
    for (let i = 0; i < text.length; i++) {
        const ch = text[i]!;
        if (ch === '\r') continue;
        if (quoted) {
            if (ch !== '"') value += ch;
            else if (text[i + 1] === '"') value += text[++i]!;
            else quoted = false;
        } else if (ch === '"') quoted = true;
        else if (ch === ',') take();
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
    ['utf-32le', [0xff, 0xfe, 0, 0]], ['utf-32be', [0, 0, 0xfe, 0xff]], ['utf-16le', [0xff, 0xfe]], ['utf-16be', [0xfe, 0xff]],
];

/** The text of a file as .NET's StreamReader reads it: UTF-8, or the encoding its byte order mark names; the mark left out. */
export function fileText(bytes: Uint8Array): string {
    const charset = MARKS.find(([, mark]) => mark.every((b, i) => bytes[i] === b))?.[0] ?? null;
    return new TextDecoder().decode(utf8Body(bytes, charset));
}
