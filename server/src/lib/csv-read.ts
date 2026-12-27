// The text of an uploaded CSV file, for every import; lib/item-csv.ts reads its records.
import { isUtf8 } from 'node:buffer';
import { utf8Body } from './json-body.ts';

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
