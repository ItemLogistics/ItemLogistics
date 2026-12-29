// The Clients page with its CSV import, and the Terminal, in Node (#65 step 10f; modules/clients and modules/terminal): who
// may open them, what each role gets, the search, the window opened by the address, the import's form and its messages
// in the address, 503, the error page and HEAD. The contract test compares the whole pages with those of the .NET app.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import type { DbAccess } from '../src/lib/db-access.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { CLIENT_NUMBER, ITEM_NUMBER } from '../src/stock/numbers.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { accessTo, type At } from './any-db.ts';
import { ownHeaders } from './contract-records.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { signinDb } from './signin-helpers.ts';
import { add, addClient } from './stock-read-helpers.ts';
import { NOW, rows, sentAgo, setting } from './step7-helpers.ts';

const recorded = JSON.parse(readFileSync(new URL('../../tests/contract/expected/headers.json', import.meta.url), 'utf8')) as
    Record<string, { names: string[]; cacheControl: string | null }>;
const KEY = 'clients-test-'.padEnd(43, 'k');
const USER = Buffer.from(JSON.stringify({ id: 7, username: 'kim', account: '7:2026' })).toString('base64url');

interface Ask { readonly lang?: string; readonly roles?: string | null; readonly method?: string; readonly body?: FormData | string; readonly headers?: Record<string, string> }

function serve(file: At | null, wrap: (db: DbAccess) => DbAccess = (db) => db) {
    const lines: string[] = [];
    const app = createApp(KEY, texts, (level, msg) => lines.push(`${level} ${msg}`), { assets, db: file === null ? null : wrap(accessTo(file)), now: () => NOW });
    const send = async (path: string, { lang = 'en', roles = 'Admin', method = 'GET', body, headers = {} }: Ask = {}): Promise<Response> => {
        const h: Record<string, string> = {
            [KEY_HEADER]: KEY, [CULTURE_HEADER]: lang, [USER_HEADER]: USER, ...sentAgo(), ...headers,
            [SHELL_HEADER]: encodeShell(shell({ user: { name: 'kim', account: '7-2026' }, path: path.split('?')[0], returnUrl: encodeURIComponent(path) })),
        };
        if (roles !== null) h[ROLES_HEADER] = roles;
        return app.request(new Request(`http://node${path}`, { method, headers: h, ...(body === undefined ? {} : { body }) }));
    };
    return { send, lines, page: async (path: string, ask: Ask = {}) => (await send(path, ask)).text() };
}
function database(t: TestContext): At {
    const file = signinDb(t);
    addClient(file, 1, 'Ada', 'Example', { Number: 'C-1', Phone: '555-1', DateOfBirth: '1990-02-03', Address: 'Main St 1' });
    addClient(file, 2, 'Özgür', null);
    return file;
}
const names = (page: string): string[] => [...page.matchAll(/<span class="client-list-avatar" data-name="([^"]*)" aria-hidden="true">/g)].map((m) => m[1]!);
const block = (page: string, id: string): unknown => JSON.parse(page.match(new RegExp(`<script type="application/json" id="${id}">(.*?)</script>`, 's'))![1]!);

function form(csv: string | Uint8Array | null, fields: Record<string, string> = {}): FormData {
    const data = new FormData();
    if (csv !== null) data.append('csvFile', new File([csv as string], 'clients.csv', { type: 'text/csv' }));
    for (const [name, value] of Object.entries(fields)) data.append(name, value);
    return data;
}
const IMPORT = '/Clients?handler=ImportCsv';
/** The messages an import handed to the page. */
function messages(res: Response): Record<string, string> {
    assert.equal(res.status, 302);
    const at = new URL(res.headers.get('location')!, 'http://node');
    assert.equal(at.pathname, '/Clients');
    return Object.fromEntries(at.searchParams);
}

test('every signed-in role reads the list; only Admin and Manager can change it', async (t) => {
    const { page } = serve(database(t));
    for (const roles of ['Admin', 'Manager', 'Staff', 'Viewer']) {
        const text = await page('/Clients', { roles });
        assert.deepEqual(names(text), ['Özgür', 'Ada Example'], roles);
        const manages = roles === 'Admin' || roles === 'Manager';
        for (const part of ['openClientEdit(null)', 'id="clientImportModal"', 'id="view-delete-btn"', 'id="view-edit-btn"', 'id="clientEditModal"', 'id="clientDeleteModal"', 'name="__RequestVerificationToken"'])
            assert.equal(text.includes(part), manages || (part.startsWith('name=') && /Auth\/Logout/.test(text)), `${roles} ${part}`);
        assert.ok(text.includes('2 clients'));
        // A row only opens its client: one button for the keyboard, the name; nobody deletes from the list
        const rows = [...text.matchAll(/<tr class="il-line" data-client-id="(\d+)">(.*?)<\/tr>/gs)];
        assert.deepEqual(rows.map((r) => [r[1], r[2]!.match(/<button/g)!.length]), [['2', 1], ['1', 1]], roles);
        assert.match(rows[1]![2]!, /<b>Ada Example<\/b> <small>C-1<\/small>.*>555-1<.*>Main St 1<.*>Feb 3, 1990</s);
    }
    assert.match(await page('/Clients', { lang: 'de' }), /<title>Kunden - ItemLogistics<\/title>/);
});

test('the search: the clients found, the text kept in its field, and what a blank or an odd one does', async (t) => {
    const { page } = serve(database(t));
    for (const [query, found] of [['?q=c-1', ['Ada Example']], ['?q=%C3%B6zg', ['Özgür']], ['?Q=555', ['Ada Example']], ['?q=nobody', []], ['?q=%20', ['Özgür', 'Ada Example']], ['?q=', ['Özgür', 'Ada Example']]] as const)
        assert.deepEqual(names(await page(`/Clients${query}`)), [...found], query);
    const none = await page('/Clients?q=%22%3E%3Cb%3E');
    assert.ok(none.includes('value="&quot;&gt;&lt;b&gt;"') && /Nothing matches the filter\.<\/p>\s*<div><a class="btn il-btn" href="\/Clients">Clear filters<\/a>/.test(none) && !none.includes('No clients found.')
        && !none.includes('"><b>'));
    // With a hit the way back stands beside the number of clients
    assert.match(await page('/Clients?q=c-1'), /<span>1 client<\/span>\s*<a href="\/Clients">Clear filters<\/a>/);
    assert.ok(!(await page('/Clients')).includes('Clear filters'));
    // Without a client and without a search it stays the empty list
    const empty = await serve(signinDb(t)).page('/Clients');
    assert.ok(empty.includes('No clients found.') && !empty.includes('Nothing matches'));
});

test('?open= opens the window of one client; the page says whether an address links to a map', async (t) => {
    const file = database(t);
    const { page } = serve(file);
    const block1 = async (query: string) => block(await page(`/Clients${query}`), 'clients-page');
    for (const [query, open] of [['', null], ['?open=2', 2], ['?open=99', 99], ['?open=x', null], ['?open=2147483648', null], ['?open=1%3Balert(1)', null]] as const)
        assert.deepEqual(await block1(query), { mapLinks: true, open }, query);
    setting(file, 'privacy.maps', 'false');
    assert.deepEqual(await block1(''), { mapLinks: false, open: null });
});

test('the window asks for the prepared orders (#454) only while there can be one: then the page says so', async (t) => {
    const file = database(t), { page } = serve(file), asks = async () => (block(await page('/Clients'), 'clients-page') as { orders?: boolean }).orders;
    assert.equal(await asks(), undefined);
    setting(file, 'module.orders.enabled', 'true');
    assert.equal(await asks(), true);
    setting(file, 'module.orders.enabled', 'false');
    assert.equal(await asks(), undefined);
    // An open order is finished with the module off, too
    add(file, 'PreparedOrders', { Id: 1, ForName: 'Ada', ReviewOn: '2027-01-20', CreatedAt: '2026-12-01 00:00:00', CreatedBy: 'kim' });
    assert.equal(await asks(), true);
});

test('the import offers a number with a client template only, while the module is on', async (t) => {
    const file = database(t);
    const { page } = serve(file);
    const options = (text: string) => [...text.matchAll(/<option value="(\d+)">([^<]*)<\/option>/g)].map((m) => `${m[1]} ${m[2]}`);
    const window = async (roles = 'Admin') => {
        const text = await page('/Clients', { roles });
        return text.includes('client-csv-numbers') ? options(text.slice(text.indexOf('client-csv-template'), text.indexOf('clientViewModal'))) : null;
    };
    add(file, 'NumberTemplates', { Id: 1, Kind: ITEM_NUMBER, Prefix: 'I-', NextNumber: 1, Digits: 1 });
    setting(file, 'module.numbers.enabled', 'true');
    assert.equal(await window(), null);
    add(file, 'NumberTemplates', { Id: 2, Kind: CLIENT_NUMBER, Prefix: 'c-', NextNumber: 1, Digits: 1 });
    add(file, 'NumberTemplates', { Id: 3, Kind: CLIENT_NUMBER, Prefix: 'K-', NextNumber: 1, Digits: 3 });
    assert.deepEqual(await window(), ['2 c-2', '3 K-001'], 'C-1 is taken');
    assert.equal(await window('Viewer'), null);
    setting(file, 'module.numbers.enabled', 'false');
    assert.equal(await window(), null);
});

test('an import: the clients are saved and the page shows the messages of its address', async (t) => {
    const file = database(t);
    const { send, page } = serve(file);
    const shown = messages(await send(IMPORT, { method: 'POST', body: form('Name,Number\nNew One,\nada example,\nOther,c-1\n') }));
    assert.deepEqual(shown, {
        imported: '1 client imported, 1 skipped because the name is already on file.',
        problem: '1 problem. Row 4: the customer number c-1 already belongs to Ada Example.',
    });
    assert.equal(rows(file, 'SELECT count(*) AS n FROM Clients')[0]!['n'], 3);
    const text = await page(`/Clients?${String(new URLSearchParams(shown))}`);
    assert.match(text, /<div class="alert alert-success[^>]*>\s*1 client imported, 1 skipped/);
    assert.match(text, /<div class="alert alert-warning">1 problem\. Row 4/);
    const blank = await page('/Clients?imported=&problem=%20');
    assert.ok(!blank.includes('alert alert-success') && !blank.includes('<div class="alert alert-warning">'));
    const german = messages(await send(IMPORT, { method: 'POST', lang: 'de', body: form('Name\nZwei Neue\nDrei Neue\n') }));
    assert.deepEqual(Object.keys(german), ['imported']);
    assert.match(german['imported']!, /^2 Kunden importiert/);
});

test('the message counts every problem and names the first five', async (t) => {
    const { send } = serve(database(t));
    const problem = async (bad: number) => messages(await send(IMPORT, { method: 'POST', body: form(`Name,Phone\n${',1\n'.repeat(bad)}`) }))['problem'];
    const named = (n: number) => Array.from({ length: n }, (_, i) => `Row ${i + 2}: no name.`).join(' ');
    assert.equal(await problem(5), `5 problems. ${named(5)}`);
    assert.equal(await problem(7), `7 problems. ${named(5)}`);
});

test('the message names the columns that were not used, five of them, as text; the problems follow', async (t) => {
    const { send, page } = serve(database(t));
    const run = async (csv: string, lang = 'en') => messages(await send(IMPORT, { method: 'POST', lang, body: form(csv) }));
    const imported = '1 client imported, 0 skipped because the name is already on file.';
    assert.deepEqual(await run('Vorname;Nachname;Telefon\nJo;Reed;1\n'), { imported });
    const markup = await run('Name,<b>Colour</b>\nMia,red\n');
    assert.deepEqual(markup, { imported, problem: '1 column was not used: <b>Colour</b>.' });
    assert.match(await page(`/Clients?${String(new URLSearchParams(markup))}`), /<div class="alert alert-warning">1 column was not used: &lt;b&gt;Colour&lt;\/b&gt;\.</);
    assert.equal((await run(`Name,a,b,c,d,${'x'.repeat(50)},"f\ng",h\nBo,1\n,2\n`))['problem'],
        `7 columns were not used: a, b, c, d, ${'x'.repeat(40)}… and 2 more. 1 problem. Row 4: no name.`);
    assert.equal((await run('Name;Farbe;Größe\nPia;rot;M\n', 'de'))['problem'], '2 Spalten wurden nicht verwendet: Farbe, Größe.');
});

test('a file with a quotation mark in the wrong place: the page names the row, and nobody is imported', async (t) => {
    const file = database(t), { send } = serve(file);
    for (const [lang, problem] of [['en', 'Row 3: A quotation mark is missing or in the wrong place. Nothing was imported.'],
        ['de', 'Zeile 3: Ein Anführungszeichen fehlt oder steht an der falschen Stelle. Es wurde nichts importiert.']] as const)
        assert.deepEqual(messages(await send(IMPORT, { method: 'POST', lang, body: form('Name,Notes\nAnna,\nBen,"27\nCarl,\n') })), { problem });
    assert.equal(rows(file, 'SELECT count(*) AS n FROM Clients')[0]!['n'], 2);
});

test('an import of a file in UTF-16, with numbers from a template', async (t) => {
    const file = database(t);
    const { send } = serve(file);
    setting(file, 'module.numbers.enabled', 'true');
    add(file, 'NumberTemplates', { Id: 1, Kind: CLIENT_NUMBER, Prefix: 'N-', NextNumber: 1, Digits: 1 });
    const body = form(Buffer.from('\ufeffName\nJürgen Groß\n', 'utf16le'), { giveNumbers: 'true', numberTemplateId: '1' });
    assert.deepEqual(Object.keys(messages(await send(IMPORT, { method: 'POST', body }))), ['imported']);
    assert.deepEqual({ ...rows(file, 'SELECT FirstName, LastName, Number FROM Clients WHERE Id = 3')[0] }, { FirstName: 'Jürgen', LastName: 'Groß', Number: 'N-1' });
    // Without the box no number, whatever the hidden choice says; a template that is gone imports nothing
    await send(IMPORT, { method: 'POST', body: form('Name\nPlain\n', { numberTemplateId: '1' }) });
    assert.equal(rows(file, 'SELECT Number FROM Clients WHERE Id = 4')[0]!['Number'], null);
    const gone = messages(await send(IMPORT, { method: 'POST', body: form('Name\nNobody\n', { giveNumbers: 'true', numberTemplateId: '9' }) }));
    assert.deepEqual(gone, { problem: 'This number template no longer exists. Choose another one or type a number.' });
    assert.equal(rows(file, 'SELECT count(*) AS n FROM Clients')[0]!['n'], 4);
});

test('an import of a file as a German spreadsheet saves it: semicolons, in Windows-1252 or UTF-8', async (t) => {
    const file = database(t);
    const { send } = serve(file);
    const upload = async (bytes: Uint8Array) => messages(await send(IMPORT, { method: 'POST', body: form(bytes) }));
    const csv = (name: string): string => `Name;Number;Address;Notes;DateOfBirth\r\n${name};K-${name.length};"Straße 5; Köln, Süd";1.000,50 €;2.4.1990\r\nAda Example;;;;\r\n`;
    const windows1252 = Buffer.from(csv('Jörg Weiß').replaceAll('€', '\x80'), 'latin1');
    for (const bytes of [windows1252, Buffer.from(csv('Zoë Ł')), Buffer.from(`\ufeff${csv('Änne')}`)])
        assert.deepEqual(await upload(bytes), { imported: '1 client imported, 1 skipped because the name is already on file.' });
    const saved = rows(file, 'SELECT FirstName f, LastName l, Address a, Notes n, DateOfBirth d FROM Clients WHERE Id > 2 ORDER BY Id').map((r) => Object.values(r));
    const rest = ['Straße 5; Köln, Süd', '1.000,50 €', '1990-04-02'];
    assert.deepEqual(saved, [['Jörg', 'Weiß', ...rest], ['Zoë', 'Ł', ...rest], ['Änne', null, ...rest]]);
});

test('no file, an empty one, one over 2 MB, one that is no text or no form at all: one message, nothing imported', async (t) => {
    const file = database(t);
    const { send } = serve(file);
    const utf16 = (separator: string): Buffer => Buffer.from(`Name${separator}Number\r\nSäm${separator}1\r\nKim${separator}2\r\n`, 'utf16le');
    const big = `Name\n${'x'.repeat(2 * 1024 * 1024)}\n`;
    for (const [what, body, headers] of [
        ['no file', form(null), {}], ['an empty file', form(''), {}], ['2 MB', form(big), {}], ['far more', form(big.repeat(3)), {}],
        ['UTF-16 without a mark, semicolons', form(utf16(';')), {}], ['with commas', form(utf16(',')), {}], ['high byte first', form(utf16(';').swap16()), {}],
        ['one NUL in UTF-8', form('Name\nSam\0\n'), {}],
        ['text in its place', form(null, { csvFile: 'Name\nX\n' }), {}], ['another type', 'csvFile=x', { 'Content-Type': 'application/x-www-form-urlencoded' }],
        ['no parts', 'Name', { 'Content-Type': 'multipart/form-data; boundary=x' }], ['no boundary', 'Name', { 'Content-Type': 'multipart/form-data' }],
    ] as const)
        assert.deepEqual(messages(await send(IMPORT, { method: 'POST', body, headers })), { problem: 'Choose a CSV file no larger than 2 MB.' }, what);
    assert.equal(rows(file, 'SELECT count(*) AS n FROM Clients')[0]!['n'], 2);
    assert.deepEqual(Object.keys(messages(await send(IMPORT, { method: 'POST', body: form(big.slice(0, 2 * 1024 * 1024)) }))), ['imported'], '2 MB is allowed');
});

test('a long message is cut, so that the address fits into a header', async (t) => {
    const { send, page } = serve(database(t));
    const csv = `Name,Number\n${Array.from({ length: 7 }, (_, i) => `${'ü'.repeat(3000)}${i},C-1`).join('\n')}\n${'😀'.repeat(900)},C-1\n`;
    for (const file of [csv, `Name,Number\n${'ü😀'.repeat(3000)},C-9\nTwo,C-9\n`]) {
        const res = await send(IMPORT, { method: 'POST', body: form(file) });
        const location = res.headers.get('location')!;
        assert.ok(location.length < 4400, String(location.length));
        const { problem } = messages(res);
        assert.ok(!problem!.includes('\ufffd') && (!file.includes('Two') || problem!.endsWith('…')), problem!.slice(-20));
        assert.ok((await page(location)).includes('alert-warning'));
    }
});

test('who may import: another role gets 403 and the reason, a post without the handler is 404; busy and late requests save nothing', async (t) => {
    const file = database(t);
    const { send } = serve(file);
    const body = () => form('Name\nNew One\n');
    for (const roles of ['Staff', 'Viewer']) {
        for (const [lang, error] of [['en', 'You do not have permission to do that.'], ['de', 'Dafür fehlt die Berechtigung.']] as const) {
            const res = await send(IMPORT, { method: 'POST', roles, lang, body: body() });
            assert.deepEqual([res.status, res.headers.get('location'), await res.json()], [403, null, { error }], roles);
        }
    }
    for (const roles of ['Admin', 'Manager']) assert.equal((await send(IMPORT, { method: 'POST', roles, body: form(null) })).status, 302, roles);
    assert.equal((await send(IMPORT, { method: 'POST', roles: null, body: body() })).status, 403);
    for (const path of ['/Clients', '/Clients?handler=', '/Clients?handler=Other']) assert.equal((await send(path, { method: 'POST', body: body() })).status, 404, path);
    const busy = { problem: 'The data is in use right now. Try again.' };
    assert.deepEqual(messages(await send(IMPORT, { method: 'POST', body: body(), headers: sentAgo(12_000) })), busy);
    const locked = serve(file, (db) => ({ ...db, write: () => Promise.reject(Object.assign(new Error('database is locked'), { errcode: 5 })) }));
    assert.deepEqual(messages(await locked.send(IMPORT, { method: 'POST', body: body() })), busy);
    assert.equal((await send(IMPORT, { method: 'POST', body: body(), headers: { [USER_HEADER]: '' } })).status, 503);
    assert.equal(rows(file, 'SELECT count(*) AS n FROM Clients')[0]!['n'], 2);
});

test('the Terminal: Admin, Manager and Staff; only the first two may restock, all can go to the app; the parts of the modules', async (t) => {
    const file = database(t);
    const { send, page } = serve(file);
    for (const roles of ['Admin', 'Manager', 'Staff']) {
        const text = await page('/Terminal', { roles });
        for (const part of ['id="term-restock-btn"', 'data-can-restock="1"'])
            assert.equal(text.includes(part), roles !== 'Staff', `${roles} ${part}`);
        assert.ok(text.includes('href="/" class="btn btn-outline-primary term-btn px-3"'), roles);
        assert.match(text, new RegExp(`kim · ${roles}`));
        // The account's open lists, forgotten when it signs out: the key scan-several.js keeps them under
        assert.match(text, /<form method="post" action="\/Auth\/Logout" class="m-0" data-forget="it-scan-open-7-2026">/);
    }
    for (const roles of [null, 'Viewer']) assert.equal((await send('/Terminal', { roles })).status, 403);
    // All modules go to the script, as on every page; these are the ones the test switches
    const modules = async () => {
        const { jobs, kits, maintenance, reports } = (block(await page('/Terminal'), 'app-config') as { modules: Record<string, boolean> }).modules;
        return { jobs, kits, maintenance, reports };
    };
    for (const key of ['jobs', 'kits', 'maintenance']) setting(file, `module.${key}.enabled`, 'false');
    assert.deepEqual(await modules(), { jobs: false, kits: false, maintenance: false, reports: true });
    assert.doesNotMatch(await page('/Terminal'), /id="term-[a-z-]*job/);
    setting(file, 'module.jobs.enabled', 'true');
    assert.deepEqual(await modules(), { jobs: true, kits: false, maintenance: false, reports: true });
    assert.match(await page('/Terminal'), /id="term-[a-z-]*job/);
});

test('both pages: the recorded headers, HEAD without a body, 503 without a database, the error page for any other error', async (t) => {
    const file = database(t);
    const { send } = serve(file);
    for (const [path, key, roles] of [['/Clients', 'clients|admin|en', 'Admin'], ['/Terminal', 'terminal|staff|en', 'Staff']] as const) {
        const res = await send(path, { roles });
        assert.deepEqual([...res.headers.keys()].filter((n) => n !== 'content-length').sort(), ownHeaders(recorded[key]!.names), path);
        assert.deepEqual([res.headers.get('content-type'), res.headers.get('cache-control')], ['text/html; charset=utf-8', recorded[key]!.cacheControl]);
        const length = Buffer.byteLength(await res.text());
        if (path === '/Clients') assert.equal(Number(res.headers.get('content-length')), length);
        const head = await send(path, { method: 'HEAD', roles });
        assert.deepEqual([head.status, await head.text(), [...head.headers.keys()]], [200, '', [...res.headers.keys()]]);
        assert.equal((await serve(null).send(path)).status, 503);
    }
    const broken = serve(file, (db) => ({ ...db, read: () => { throw new Error('disk'); } }));
    const res = await broken.send('/Clients');
    assert.equal(res.status, 500);
    assert.doesNotMatch(await res.text(), /disk/);
});
