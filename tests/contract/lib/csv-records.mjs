// The record of a download kept byte for byte (cases with `bytes`, #65 step 9): the CSV files of the reports and of the
// client history. The digest reads a body as text and so hides a byte order mark, and it leaves the file name out;
// a server that writes the files anew can go wrong exactly there. An answer of 200 is recorded as
//   { status, type, disposition, body }
//   disposition  the Content-Disposition header, the date in the file name masked (<date>)
//   body         the text of the bytes (they must be UTF-8), a byte order mark written as <bom>, the line ends as they
//                came (\n or \r\n in the JSON record), then masked as every body is (lib/mask.mjs)
// and any other answer as the digest records it.
//
// Option maskColumns (['MinutesOut']): the value of such a column becomes <n> in the lines of items still out, where it
// counts up to now: Type is Reusable, "CheckedOut (UTC)" is set and "Ended (UTC)" is empty. An empty cell and every other
// line stay as they are. A file without the column fails, so the option cannot sit on the wrong case.
import { answerDigest, contentType } from './digest.mjs';
import { maskText } from './mask.mjs';

export const BOM = '\ufeff';

// csvRows(text): the lines of a CSV text as lists of cells, each { value, start, end } (the place in the text, quotes
// included). The separator is the one after the first cell of the head line; a quoted cell may hold separators, doubled
// quotes and line breaks.
export function csvRows(text) {
    const separator = text.match(/^[^,;\r\n]*([,;])/)?.[1] ?? ',';
    const rows = [];
    let at = text.startsWith(BOM) ? 1 : 0;
    while (at < text.length) {
        const row = [];
        for (;;) {
            const start = at;
            let value = '';
            if (text[at] === '"') {
                for (at++; at < text.length; at++) {
                    if (text[at] !== '"') value += text[at];
                    else if (text[at + 1] === '"') value += text[++at];
                    else break;
                }
                at++;
            } else {
                while (at < text.length && text[at] !== separator && text[at] !== '\r' && text[at] !== '\n') at++;
                value = text.slice(start, at);
            }
            row.push({ value, start, end: at });
            if (text[at] !== separator) break;
            at++;
        }
        rows.push(row);
        if (at < text.length && text[at] !== '\r' && text[at] !== '\n') throw new Error(`a CSV cell goes on after its quotes: ${text.slice(at, at + 20)}`);
        if (text[at] === '\r') at++;
        if (text[at] === '\n') at++;
    }
    return rows;
}

// maskColumns(text, columns): see the option above.
export function maskColumns(text, columns) {
    const [head = [], ...rows] = csvRows(text);
    const place = name => {
        const at = head.findIndex(c => c.value === name);
        if (at < 0) throw new Error(`maskColumns: the file has no column ${name}`);
        return at;
    };
    const wanted = columns.map(place), type = place('Type'), out = place('CheckedOut (UTC)'), ended = place('Ended (UTC)');
    const cells = rows.filter(r => r[type]?.value === 'Reusable' && r[out]?.value && !r[ended]?.value)
        .flatMap(r => wanted.map(at => r[at])).filter(c => c?.value);
    let result = text;
    for (const c of cells.sort((a, b) => b.start - a.start)) result = `${result.slice(0, c.start)}<n>${result.slice(c.end)}`;
    return result;
}

// bytesAnswer({ status, headers, text, bytes }, options): the record of a case with `bytes`; options: the run's
// ({ dataDir }), maskColumns.
export function bytesAnswer(res, { maskColumns: columns, ...options } = {}) {
    if (res.status !== 200) return answerDigest(res, options);
    if (!res.bytes) throw new Error('bytes: the answer was read without its bytes (send in http.mjs)');
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(res.bytes);
    const body = (columns ? maskColumns(text, columns) : text).replaceAll(BOM, '<bom>');
    return {
        status: res.status, type: contentType(res.headers),
        disposition: maskText(res.headers.get('content-disposition') ?? '', options), body: maskText(body, options),
    };
}
