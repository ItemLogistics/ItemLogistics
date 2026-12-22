// lib/csv.ts (#65 step 9): the cells, lines and the download of a CSV file. The cells were checked against the .NET app
// on .NET 11, but for the guarded line ends and full-width signs, which are new.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import { csvCell, csvDownload, csvLine, csvNumber, csvSeparator, csvTime } from '../src/lib/csv.ts';
import { efBound, efTicks } from '../src/lib/zone.ts';

test('the separator is the one of the language', () => {
    assert.equal(csvSeparator('de'), ';');
    assert.equal(csvSeparator('en'), ',');
});

test('a text that starts with =, +, -, @, a tab or a line end gets an apostrophe, so spreadsheets show it as text; a whole number stays', () => {
    const cells: [string, string][] = [
        ['=1+1', "'=1+1"], ['@x', "'@x"], ['+49 30', "'+49 30"], ['-', "'-"], ['+', "'+"], ['=', "'="], ['--5', "'--5"], ['-5-', "'-5-"], ['- 5', "'- 5"],
        ['-5,0', '"\'-5,0"'], ['\tx', "'\tx"], ['-5', '-5'], ['-5 ', '-5 '], ['\t5', '\t5'], ['\t-5', '\t-5'], ['\t\v5', '\t\v5'],
        ['\t\u00a05', "'\t\u00a05"], ['-\uff15', "'-\uff15"],
        ['\rx', '"\'\rx"'], ['\nx', '"\'\nx"'], ['\r\n=1', '"\'\r\n=1"'], ['\r5', '"\r5"'], ['\n-5', '"\n-5"'],
        // The full-width forms
        ['\uff1d1+1', "'\uff1d1+1"], ['\uff0b1', "'\uff0b1"], ['\uff0d5', "'\uff0d5"], ['\uff20x', "'\uff20x"],
        // long.TryParse takes NUL characters after the digits and the white space, and nothing after them
        ['-5\0', '-5\0'], ['+5\0\0', '+5\0\0'], ['\t5 \0', '\t5 \0'], ['-5\0x', "'-5\0x"], ['-5 \0 ', "'-5 \0 "],
        // 64 bits
        ['-9223372036854775808', '-9223372036854775808'], ['-9223372036854775809', "'-9223372036854775809"],
        ['-12345678901234567890', "'-12345678901234567890"], ['-000000000000000000000005', '-000000000000000000000005'],
        // These start with none of the characters
        ['\u22125', '\u22125'], ['12345678901234567890', '12345678901234567890'], ['\u00a05', '\u00a05'], ['', ''], ['a=1', 'a=1'],
    ];
    for (const [text, cell] of cells) assert.equal(csvCell(text), cell, JSON.stringify(text));
});

test('a cell with a separator of either language, a quote or a line end stands in quotes', () => {
    for (const [text, cell] of [['a;b', '"a;b"'], ['a,b', '"a,b"'], ['a"b', '"a""b"'], ['two\nlines', '"two\nlines"'], ['a\rx', '"a\rx"'], ['a b', 'a b']] as const)
        assert.equal(csvCell(text), cell, JSON.stringify(text));
});

test('a line joins its cells and ends in a line feed; null is an empty cell', () => {
    assert.equal(csvLine(['Müller', null, 'a;b', '=1'], ';'), 'Müller;;"a;b";\'=1\n');
    assert.equal(csvLine(['Müller', null, 'a;b', '=1'], ','), 'Müller,,"a;b",\'=1\n');
    assert.equal(csvNumber(-1_234_567), '-1234567');
});

test('a time is written to the minute in UTC, as it is stored', () => {
    assert.equal(csvTime('2026-03-02 09:05:59.9999999'), '2026-03-02 09:05');
    assert.equal(csvTime('2026-03-02T09:05:59Z'), '2026-03-02 09:05');
    assert.equal(csvTime('2026-03-02'), '2026-03-02 00:00');
    assert.equal(csvTime(null), '');
    assert.throws(() => csvTime('soon'), RangeError);
});

// The answers of Microsoft.Data.Sqlite's GetDateTime, in every time zone of the process
test('a time the app did not write is the time the lists sort and filter by', (t) => {
    const zone = process.env['TZ'];
    t.after(() => {
        if (zone === undefined) delete process.env['TZ'];
        else process.env['TZ'] = zone;
    });
    for (const tz of ['UTC', 'Europe/Berlin', 'America/New_York']) {
        process.env['TZ'] = tz;
        for (const [stored, cell] of [
            ['2026-03-02 9:05:00', '2026-03-02 09:05'], ['2026-12-1 09:05:00', '2026-12-01 09:05'], ['12/01/2026 09:05', '2026-12-01 09:05'],
            ['2026-3-1', '2026-03-01 00:00'], ['2026-3-29 02:30:00', '2026-03-29 02:30'],
            // More than 100 ns, rounded, with a T or a space, with or without an offset; a small t; the end of a day
            ['2026-03-02T09:05:00.12345678', '2026-03-02 09:05'], ['2026-03-02T09:05:59.99999999', '2026-03-02 09:06'], ['2026-03-02 09:05:59.99999999', '2026-03-02 09:06'],
            ['2026-03-02T09:05:00.123456789Z', '2026-03-02 09:05'], ['2026-03-02T09:05:59.123456789+02:00', '2026-03-02 07:05'], ['2026-03-02t09:05:00', '2026-03-02 09:05'],
            ['2026-3-2T09:05:00', '2026-03-02 09:05'], [' 2026-03-02T09:05:00 ', '2026-03-02 09:05'], ['2026-03-02 24:00:00', '2026-03-03 00:00'],
            ['2026-03-02T23:30:00-05:00', '2026-03-03 04:30'], ['2026-12-01T09:05:00+02:00', '2026-12-01 07:05'],
        ] as const) {
            assert.equal(csvTime(stored), cell, `${stored} in ${tz}`);
            assert.equal(efBound(efTicks(stored)).slice(0, 16), cell, `${stored} in ${tz}`);
        }
    }
});

test('the download is the byte order mark and the parts, with their length', async () => {
    const parts = ['Käufer;Straße\n', '', 'Zoë;✓ 10 €\n', '😀;\n'];
    const app = new Hono();
    app.get('/file', (c) => csvDownload(c, 'jobs-2026-03-02.csv', parts));
    app.get('/none', (c) => csvDownload(c, 'jobs-2026-03-02.csv', []));
    const response = await app.request('/file');
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.deepEqual(bytes, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(parts.join(''), 'utf8')]));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('Content-Length'), String(bytes.length));
    assert.equal(response.headers.get('Content-Type'), 'text/csv');
    assert.equal(response.headers.get('Content-Disposition'), "attachment; filename=jobs-2026-03-02.csv; filename*=UTF-8''jobs-2026-03-02.csv");
    const head = await app.request('/file', { method: 'HEAD' });
    assert.equal((await head.arrayBuffer()).byteLength, 0);
    assert.equal(head.headers.get('Content-Length'), String(bytes.length));
    assert.deepEqual(new Uint8Array(await (await app.request('/none')).arrayBuffer()), Uint8Array.of(0xef, 0xbb, 0xbf));
});
