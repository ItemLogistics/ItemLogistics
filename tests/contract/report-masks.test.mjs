// The masks of the reports (lib/report-masks.mjs) and the downloads recorded byte for byte (lib/csv-records.mjs,
// lib/http.mjs). Needs no server of the app: node --test tests/contract/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fingerprintAnswer, normalize, referencedParts } from './lib/fingerprint.mjs';
import { readExpected } from './lib/cases.mjs';
import { RELATIVE, maskSortDay } from './lib/report-masks.mjs';
import { BOM, bytesAnswer, csvRows, maskColumns } from './lib/csv-records.mjs';
import { answerDigest } from './lib/digest.mjs';
import { send } from './lib/http.mjs';

const OPTIONS = { maskDays: true, relative: Object.keys(RELATIVE) };
// The texts of a page's lines, with the masks given
const texts = (html, options) => normalize(html, options).lines.filter(l => l.startsWith('"')).map(l => JSON.parse(l));
const cell = (text, options) => texts(`<table><tbody><tr><td>${text}</td></tr></tbody></table>`, options)[0];

test('maskDays: a table cell that is nothing but a date, in both languages, with and without the year', () => {
    for (const day of ['Dec 18', 'Dec 18, 2026', 'Sept 3, 2026', '18. Dez.', '18. Dez. 2026', '1. Mai 2026', '3. Juni', '7. März 2027'])
        assert.equal(cell(day, OPTIONS), '<day>', day);
    for (const text of ['Dec 18, 2026 again', 'since 18. Dez. 2026', 'Decoy 18', '18', '18. Dezember 2026 und'])
        assert.notEqual(cell(text, OPTIONS), '<day>', text);
    // Only in a cell, and only with the option
    assert.notEqual(texts('<p>Dec 18</p>', OPTIONS)[0], '<day>');
    assert.equal(cell('Dec 18'), 'Dec 18');
});

test('relativeExpiry: the badge of an item that expires soon and a sort value near today, nothing else', () => {
    const expiry = { relativeExpiry: true };
    for (const [text, masked] of [['Exp Jan 21', 'Exp <day>'], ['Ablauf 21. Jan.', 'Ablauf <day>'], ['Ablauf 1. Mai', 'Ablauf <day>']])
        assert.equal(cell(`<span class="badge">${text}</span>`, expiry), masked);
    for (const text of ['Expired', 'Exp', 'Jan 21', 'Exp Jan 21 or so']) assert.equal(cell(text, expiry), text);
    assert.equal(cell('Exp Jan 21'), 'Exp Jan 21');
    const now = Date.UTC(2026, 11, 22, 15);
    for (const day of ['20261221', '20261222', '20270122']) assert.equal(maskSortDay(day, now), '<day>', day);
    for (const day of ['20250303', '20991231', '', '7', 'Jan 21']) assert.equal(maskSortDay(day, now), day);
    const today = new Date().toISOString().slice(0, 10).replaceAll('-', '');
    const row = options => normalize(`<table><tr><td data-sort="${today}">x</td></tr></table>`, options).lines[2];
    assert.equal(row(expiry), '<td data-sort="<day>">');
    assert.equal(row(), `<td data-sort="${today}">`);
});

test('keepYear: the day and the month of that year stay readable, any other date is a day', () => {
    const keep = { ...OPTIONS, keepYear: 2025 };
    assert.equal(cell('Mar 7, 2025', keep), 'Mar 7, <2025>');
    assert.equal(cell('7. März 2025', keep), '7. März <2025>');
    assert.equal(cell('Mar 7, 2026', keep), '<day>');
    assert.equal(cell('7. März 2026', keep), '<day>');
    // Two servers that write a month in different ways differ in the record
    assert.notEqual(cell('7. Mär. 2025', keep), cell('7. März 2025', keep));
    // Without it the same dates are days as all others
    for (const day of ['Mar 7, 2025', '7. März 2025']) assert.equal(cell(day, OPTIONS), '<day>');
});

test('keepYear: the record of the twelve months of 2025 names every month, in both languages', () => {
    const records = readExpected('writes-reports-data');
    const months = {
        en: ['Jan 3', 'Feb 5', 'Mar 7', 'Apr 9', 'May 11', 'Jun 13', 'Jul 15', 'Aug 17', 'Sep 19', 'Oct 21', 'Nov 23', 'Dec 25'].map(d => `${d}, <2025>`),
        de: ['3. Jan.', '5. Feb.', '7. März', '9. Apr.', '11. Mai', '13. Juni', '15. Juli', '17. Aug.', '19. Sept.', '21. Okt.', '23. Nov.', '25. Dez.']
            .map(d => `${d} <2025>`),
    };
    for (const [lang, days] of Object.entries(months)) {
        const { body } = records[`rd-expiry-months-admin-${lang}|admin|${lang}`].answer.fingerprint;
        const page = readFileSync(new URL(`expected/fragments/${body}.txt`, import.meta.url), 'utf8').split('\n');
        assert.deepEqual(page.filter(l => l.includes('<2025>')).map(l => JSON.parse(l)), days, lang);
    }
});

test('relative: what grows with the clock is masked, a number that stays is not', () => {
    for (const [was, is] of [['354d 3h so far', '<n>d <n>h so far'], ['bisher 354 T. 3 Std.', 'bisher <n> T. <n> Std.'],
        ['3h so far', '<n>h so far'], ['30d 1h', '30d 1h'], ['2 T. 2 Std.', '2 T. 2 Std.'], ['not so far', 'not so far']])
        assert.equal(cell(was, OPTIONS), is);
    const total = text => texts(`<span>${text}</span>`, OPTIONS)[0];
    for (const [was, is] of [['1 checkout, 354d 3h in total', '1 checkout, <n>d <n>h in total'], ['10 checkouts, 3h in total', '10 checkouts, <n>h in total'],
        ['1 Ausleihe, insgesamt 354 T. 3 Std.', '1 Ausleihe, insgesamt <n> T. <n> Std.'], ['12 Ausleihen, insgesamt 3 Std.', '12 Ausleihen, insgesamt <n> Std.'],
        ['7 checkouts, late', '7 checkouts, late']])
        assert.equal(total(was), is);
    // The duration only in a cell
    assert.equal(texts('<p>354d 3h so far</p>', OPTIONS)[0], '354d 3h so far');
    // The days out: the eighth cell of the checkout report's rows, above 30
    const row = (days, id = 'rco-tbody') =>
        texts(`<table><tbody id="${id}"><tr>${'<td>40</td>'.repeat(7)}<td>${days}</td><td>40</td></tr></tbody></table>`, OPTIONS);
    assert.deepEqual(row(354), [...Array(7).fill('40'), '<n>', '40']);
    assert.deepEqual(row(10), [...Array(7).fill('40'), '10', '40']);
    assert.deepEqual(row(354, 'ls-tbody'), [...Array(7).fill('40'), '354', '40'], 'another table');
    assert.ok(row('<span>354</span>').includes('354'), 'not directly in the cell');
    assert.equal(cell('354d 3h so far'), '354d 3h so far', 'only with the option');
    assert.throws(() => cell('x', { relative: ['no-such'] }), /no mask no-such/);
});

test('a page of the reports on two days has one fingerprint, and another number another one', () => {
    const page = ({ days, day, out, count = 1 }) => ({ status: 200, text: `<!DOCTYPE html><html lang="en"><head><title>x</title></head><body>
        <table><tbody id="rco-tbody"><tr>${'<td>a</td>'.repeat(7)}<td>${days}</td></tr></tbody></table>
        <table><tbody><tr><td>${day}</td><td>${out} so far</td></tr></tbody></table><span>${count} checkouts, ${out} in total</span></body></html>` });
    const body = p => fingerprintAnswer(page(p), { ...OPTIONS, whole: true }).fingerprint;
    const today = { days: 354, day: 'Dec 22, 2026', out: '354d 3h' }, later = { days: 376, day: 'Jan 13, 2027', out: '376d 15h' };
    assert.deepEqual(body(later), body(today));
    assert.notDeepEqual(body({ ...later, count: 2 }), body(today));
    assert.notDeepEqual(body({ ...later, days: 12 }), body(today));
});

const HEAD = 'Job,Item,Type,Quantity,Who,CheckedOut (UTC),Ended (UTC),MinutesOut,Status,Client';
test('maskColumns: only the lines still out, wherever the cell stands, and quotes and separators are read right', () => {
    const file = [HEAD,
        'J,Drill,Reusable,1,"a, ""b""\nc",2026-12-01 08:00,,509100,Checked out,',
        'J,Drill,Reusable,1,x,2026-12-01 08:00,2026-12-02 08:00,1440,Returned,',
        'J,Paint,Consumable,5,,,,,,Zoe',
        // Numbers no file should hold there: they have to show
        'J,Paint,Consumable,5,,,,77,,Zoe', 'J,Paint,Consumable,5,x,2026-12-01 08:00,,78,,Zoe', 'J,Drill,Reusable,1,x,,,79,,', ''].join('\n');
    assert.equal(maskColumns(file, ['MinutesOut']), file.replace('509100', '<n>'));
    const german = file.replaceAll('"a, ""b""\nc"', 'x').replaceAll(',', ';');
    assert.equal(maskColumns(BOM + german, ['MinutesOut']), BOM + german.replace('509100', '<n>'));
    assert.throws(() => maskColumns(file, ['DaysOut']), /no column DaysOut/);
    assert.throws(() => maskColumns('Client,Person\nx,y\n', ['MinutesOut']), /no column MinutesOut/);
});

test('csvRows: quoted cells with line breaks, doubled quotes and both line ends', () => {
    const values = text => csvRows(text).map(r => r.map(c => c.value));
    assert.deepEqual(values(`${BOM}a;b\r\n"x;""y""\r\nz";2\r\n`), [['a', 'b'], ['x;"y"\r\nz', '2']]);
    assert.deepEqual(values('a,b\n,\n"",c'), [['a', 'b'], ['', ''], ['', 'c']]);
    assert.throws(() => csvRows('a,b\n"x"y,z\n'), /goes on after its quotes/);
});

test('bytesAnswer: the byte order mark, the line ends and the file name are kept, other bytes are refused', () => {
    const answer = (text, options, status = 200) => {
        const bytes = Buffer.from(text, 'utf8');
        const headers = new Headers({ 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename=lost-2026-12-22.csv' });
        return bytesAnswer({ status, headers, text: new TextDecoder().decode(bytes), bytes }, options);
    };
    const with_ = answer(`${BOM}Name\r\nMüller\n`);
    assert.deepEqual(with_, { status: 200, type: 'text/csv', disposition: 'attachment; filename=lost-<date>.csv', body: '<bom>Name\r\nMüller\n' });
    assert.notDeepEqual(answer('Name\r\nMüller\n'), with_, 'without the mark');
    assert.notDeepEqual(answer(`${BOM}Name\nMüller\n`), with_, 'another line end');
    assert.match(answer(`${HEAD}\nJ,D,Reusable,1,x,2026-12-01 08:00,,5,Checked out,\n`, { maskColumns: ['MinutesOut'] }).body, /,<n>,Checked out/);
    assert.equal(answer('no', {}, 404).disposition, undefined, 'any other answer is a digest');
    assert.throws(() => bytesAnswer({ status: 200, headers: new Headers(), text: 'é', bytes: Buffer.from([0xe9]) }), TypeError);
    assert.throws(() => bytesAnswer({ status: 200, headers: new Headers(), text: 'x' }), /without its bytes/);
});

test('answerDigest: the page of Development for a value a route cannot bind is the plain 400 of the installed app', () => {
    const answer = text => answerDigest({ status: 400, headers: new Headers({ 'content-type': 'text/plain; charset=utf-8' }), text });
    assert.deepEqual(answer('Microsoft.AspNetCore.Http.BadHttpRequestException: Failed to bind parameter "Nullable<CheckoutState> show" from "foo".\n   at x'),
        { status: 400, type: '', body: '' });
    assert.deepEqual(answer('Unknown show.'), { status: 400, type: 'text/plain', body: 'Unknown show.' });
});

test('send: bytes returns the body as it came, and goes with fetch only', async () => {
    const server = createServer((req, res) => res.end(`${BOM}ä`));
    await new Promise(done => server.listen(0, '127.0.0.1', done));
    const url = `http://127.0.0.1:${server.address().port}`;
    try {
        const res = await send(url, { path: '/', bytes: true });
        assert.deepEqual([...res.bytes], [0xef, 0xbb, 0xbf, 0xc3, 0xa4]);
        assert.equal(res.text, 'ä');
        assert.equal((await send(url, { path: '/' })).bytes, undefined);
        await assert.rejects(send(url, { path: '/', bytes: true, raw: true }), /raw: no bytes/);
    } finally {
        server.close();
        server.closeAllConnections();
    }
});

test('referencedParts finds the parts of records and of the entries of the intended changes', () => {
    const entry = { id: 'x', answers: { 'a|b': { answer: { fingerprint: { body: '0123456789ab' } } }, 'a|c': { fingerprint: { body: '#0123456789ab' } } } };
    assert.deepEqual([...referencedParts([{ k: { fingerprint: { shell: 'aaaaaaaaaaaa' } } }, [entry]])], ['shells/aaaaaaaaaaaa', 'fragments/0123456789ab']);
});
