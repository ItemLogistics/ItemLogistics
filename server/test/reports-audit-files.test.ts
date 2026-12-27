// The audit history leaves the app (#236): its file with a line for each value, its print with all the filter finds, the limits of
// both, and the number and the check value of the last entry at the end of each. The rest of the report: reports-audit.test.ts.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { headOf } from '../src/audit/chain.ts';
import { checkHistory } from '../src/audit/check.ts';
import { stored } from '../src/audit/entries.ts';
import type { Db } from '../src/db/db.ts';
import type { WholeEntry } from '../src/modules/audit/describe.ts';
import { everyEntry, NO_FILTER } from '../src/modules/audit/read.ts';
import { FILE_MOST, historyExport, historyReport, PRINT_MOST } from '../src/modules/audit/report.ts';
import { AUDIT_MOST, auditCsv, type AuditFile } from '../src/modules/reports/csv.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { accessTo, execute, triggersOff } from './any-db.ts';
import { about, add, ALEX, changed, CLI, fill, KEY, MINUTE, NO_QUERY, NOBODY, page, read, report, SAM, T0, take, within } from './audit-report-helpers.ts';
import { allOn, assets, shell, texts } from './pages-helpers.ts';
import { reportDb, reusable, textsOf, type Seed } from './report-helpers.ts';
import { holdLock } from './signin-helpers.ts';

const HEADER = 'Entry,Time (UTC),User,UserId,Origin,ApiKey,Action,Thing,ThingId,Name,Field,Old,New,Batch,TakenFrom,Hash';
const hashOf = (seed: Seed, id: number): string => within(seed, (db) => String(db.prepare('SELECT Hash FROM AuditEntries WHERE Id = ?').get(BigInt(id))!['Hash']));
const textOf = ({ parts }: AuditFile): string => Buffer.concat(parts).toString();
const end = (seed: Seed) => within(seed, (db) => headOf(db)!);
/** Entries as fast as the database adds them, all about item 1; the chain does not fit. */
const many = (seed: Seed, count: number, at?: string, batch = '"i"'): void =>
    fill(seed, count, { name: 'Drill', rows: [{ table: 'InventoryItems', id: 1, old: { Quantity: 5 }, new: { Quantity: 8 } }] }, (time) => ({
        At: at ?? time('1735689600 + "i"'), Batch: batch, UserId: '1', Username: "'alex'", Origin: "'page'", Action: "'Updated'", EntityType: "'InventoryItem'", EntityId: '1', ValuesHash: "'x'", Hash: `'h' || "i"`,
    }));

const ACCESS_KEY = 'audit-files-test-'.padEnd(43, 'k');
interface Ask { readonly role?: string; readonly method?: string; readonly lang?: string; readonly signal?: AbortSignal }
const request = (query: string, { role = 'Admin', method = 'GET', lang = 'en', signal }: Ask = {}): Request => new Request(`http://node/Reports${query}`, {
    method, ...(signal === undefined ? {} : { signal }),
    headers: {
        [KEY_HEADER]: ACCESS_KEY, [CULTURE_HEADER]: lang, [ROLES_HEADER]: role, [SHELL_HEADER]: encodeShell(shell({ user: {}, path: '/Reports', returnUrl: '%2FReports' })),
        [USER_HEADER]: Buffer.from(JSON.stringify({ id: 1, username: 'alex', account: '1-1' })).toString('base64url'),
    },
});
function serve(seed: Seed) {
    seed.run("INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.audit.enabled', 'true', '2026-01-01')");
    const lines: string[] = [], app = createApp(ACCESS_KEY, texts, (level, msg) => lines.push(`${level} ${msg}`), { assets, db: accessTo(seed.file), now: () => T0 });
    const get = async (query: string, options: Ask = {}): Promise<Response> => app.request(request(query, options));
    const last = (): unknown => within(seed, (db) => {
        const row = db.prepare('SELECT e.Action, e.Username, v.Data FROM AuditEntries AS e INNER JOIN AuditValues AS v ON v.EntryId = e.Id ORDER BY e.Id DESC LIMIT 1').get();
        if (row === undefined) return null;
        const { values, hidden } = JSON.parse(String(row['Data'])) as { values?: unknown; hidden?: unknown };
        return [row['Action'], row['Username'], values, ...(hidden === undefined ? [] : [hidden])];
    });
    return { get, lines, last, count: (): number => within(seed, (db) => Number(db.prepare('SELECT count(*) AS n FROM AuditEntries').get()!['n'])) };
}
/** The cells of a file without a quote in it. */
const cellsOf = (csv: string, separator = ','): string[][] => csv.replace(/^\uFEFF/, '').trimEnd().split('\n').map((line) => line.split(separator));

test('a line for each value, a sentence in the field alone, an entry without any on one line, and the end of the history', async (t) => {
    const seed = reportDb(t);
    seed.add('InventoryItems', reusable('Drill', { Id: 5 }));
    seed.add('Clients', { Id: 7, FirstName: 'Ada', LastName: 'Example' });
    const made = add(seed, ALEX, T0 + 7_000, changed('InventoryItem', 5, 'InventoryItems', { Name: 'Drill', Quantity: 5, ExpiryDate: '2026-04-05' }, { Name: '=1+1', Quantity: 8, Description: 'a "b"' }));
    add(seed, SAM, T0 + MINUTE, changed('User', 2, 'Users', {}, { IsActive: 1 }, { hidden: { PasswordHash: 'changed' } }));
    add(seed, KEY, T0 + 2 * MINUTE, about('InventoryItem', 5, 'Updated', { name: 'Drill', steps: ['CheckOut', 'LocationChanged'], rows: [{ table: 'CheckoutRecords', id: 1, new: { Quantity: 1, ClientId: 7, CheckedOutAt: '2026-06-01 09:05:00' } }] }));
    const batch = add(seed, CLI, T0 + 3 * MINUTE, about('Server', null, 'NotificationsPaused', { rows: [] }));
    add(seed, NOBODY, T0 + 4 * MINUTE, about('Client', 9, 'Deleted', { rows: [], unlinked: 2 }));
    const taken = take(seed, '2026-05-01 08:00:00', { user: 2, username: 'eve', type: 'InventoryItem', id: 5, data: { name: 'Cable', rows: [] } });
    const { get } = serve(seed), before = end(seed), res = await get('?handler=ExportAuditCsv'), csv = await res.text();
    assert.deepEqual([res.status, res.headers.get('content-disposition')], [200, "attachment; filename=audit-2026-06-01.csv; filename*=UTF-8''audit-2026-06-01.csv"]);
    const tail = (id: number, from = '', first = id): string => `${first},${from},${hashOf(seed, id)}`;
    assert.deepEqual(csv.trimEnd().split('\n'), [
        HEADER,
        `5,2026-06-01 12:04:00,,,Page,,Deleted,Client,9,Client 9 (deleted),2 checkouts no longer point to it,,,${tail(5)}`,
        `4,2026-06-01 12:03:00,,,Command line,,NotificationsPaused,Server,,,,,,${tail(batch)}`,
        ...['Quantity of the checkout,,1', 'Date Out,,2026-06-01 09:05 (UTC)', 'Client,,Ada Example'].map((change) => `3,2026-06-01 12:02:00,,,Public API,shop,"CheckOut, LocationChanged",Item,5,Drill,${change},${tail(3)}`),
        `2,2026-06-01 12:01:00,sam,2,Terminal,,Updated,Account,2,Drill,Password changed (the value is not kept),,,${tail(2)}`,
        `2,2026-06-01 12:01:00,sam,2,Terminal,,Updated,Account,2,Drill,Active,,yes,${tail(2)}`,
        ...["Name,Drill,'=1+1", 'Quantity,5,8', 'Description,,"a ""b"""', 'Expiry Date,2026-04-05,'].map((change) => `1,2026-06-01 12:00:07,alex,1,Page,,Updated,Item,5,Drill,${change},${tail(made)}`),
        `6,2026-05-01 08:00:00,eve,2,Page,,Updated,Item,5,Cable,,,,1,4711,x`,
        `${taken},,,,,,,,,,Last entry of the history,,,,,${before.hash}`,
    ]);
});

test('in German the cells are apart by a semicolon and say the same; an erased entry, a deleted account, an empty history', async (t) => {
    const seed = reportDb(t);
    const file = (lang: string) => seed.read(async (db) => {
        const whole = await historyExport(db, NO_QUERY, { texts: textsOf('en'), modules: allOn(), zone: 'Europe/Berlin', hosted: false, viewer: null });
        assert.ok(whole !== null && whole !== 'choose');
        return (await auditCsv(whole.entries, whole.end, lang))!;
    });
    const none = await file('en');
    assert.deepEqual([textOf(none), none.rows, none.size], [`${HEADER}\n`, 0, HEADER.length + 1]);
    add(seed, { id: 77, username: 'old', origin: 'page' }, T0, changed('User', 77, 'Users', { Role: 1 }, { Role: 2 }));
    add(seed, ALEX, T0 + MINUTE, about('Client', 9));
    within(seed, (db) => { triggersOff(db, 'AuditValues'); execute(db, 'DELETE FROM AuditValues WHERE EntryId = 2'); });
    const made = await file('de'), german = textOf(made);
    assert.deepEqual([made.rows, made.size], [2, Buffer.byteLength(german)]);
    assert.deepEqual(cellsOf(german, ';'), [
        HEADER.split(','),
        ['2', '2026-06-01 12:01:00', 'alex', '1', 'Page', '', 'Updated', 'Client', '9', 'Client 9 (deleted)', 'The values were erased.', '', '', '2', '', hashOf(seed, 2)],
        ['1', '2026-06-01 12:00:00', 'old', '77', 'Page', '', 'Updated', 'Account', '77', 'Drill', 'Role', 'Manager', 'Viewer', '1', '', hashOf(seed, 1)],
        ['2', ...Array<string>(9).fill(''), 'Last entry of the history', '', '', '', '', hashOf(seed, 2)],
    ]);
    assert.equal(textOf(await file('en')), german.replaceAll(';', ','));
});

test('a hosted site: the account of the provider has no name in the file, and its settings are for the provider only', async (t) => {
    const seed = reportDb(t), first = within(seed, (db) => Number(db.prepare('SELECT min(Id) AS id FROM Users WHERE Role = 0').get()!['id']));
    add(seed, { ...ALEX, id: first }, T0, about('AppSetting', 3, 'Updated', { name: 'module.email.smtpHost', rows: [{ table: 'AppSettings', id: 3, old: { Value: 'old.example' }, new: { Value: 'new.example' } }] }));
    const file = (viewer: number | null) => seed.read(async (db) => {
        const whole = await historyExport(db, NO_QUERY, { texts: textsOf('en'), modules: allOn(), zone: 'UTC', hosted: true, viewer });
        assert.ok(whole !== null && whole !== 'choose');
        return cellsOf(textOf((await auditCsv(whole.entries, whole.end, 'en'))!))[1]!;
    });
    const [other, own] = [await file(first + 1), await file(first)];
    assert.deepEqual([other[2], other[10], other[11], other[12]], ['Hosting provider', 'Value', '…', '…']);
    assert.deepEqual([own[2], own[11], own[12]], ['Hosting provider', 'old.example', 'new.example']);
});

test('the file has what the page finds with the same filter, each entry of a large change on its own', async (t) => {
    const seed = reportDb(t), { get, last } = serve(seed);
    for (const [Id, Name] of [[5, 'Drill'], [6, 'Drill, large'], [7, 'Lamp']] as const) seed.add('InventoryItems', reusable(Name, { Id }));
    add(seed, ALEX, T0, about('InventoryItem', 5), about('InventoryItem', 6));
    add(seed, SAM, T0 + MINUTE, about('InventoryItem', 5, 'Consume'), about('Client', 9));
    add(seed, KEY, T0 + 2 * MINUTE, about('InventoryItem', 7));
    const batch = add(seed, ALEX, T0 + 86_400_000, ...Array.from({ length: 1_200 }, () => about('InventoryItem', 7)), about(null, null, 'ItemsImported', { rows: [] })) - 1_200;
    const found = async (query: string): Promise<number[]> => [...new Set(cellsOf(await (await get(`?handler=ExportAuditCsv&${query}`)).text()).slice(1, -1).map(([id]) => Number(id)))];
    const day = 'to=2026-06-01';
    const asked: [string, number[], object][] = [
        [`${day}&user=1&kind=items`, [2, 1], { to: '2026-06-01', user: 1, kind: 'items' }], [`${day}&user=key-3&origin=api`, [5], { to: '2026-06-01', apiKey: 3, origin: 'api' }],
        [`${day}&kind=stock`, [3], { to: '2026-06-01', kind: 'stock' }], [`${day}&item=5`, [3, 1], { to: '2026-06-01', item: 5 }],
        // The text of the item found it; the entry has the item, never what was typed
        [`${day}&find=drill`, [3, 1], { to: '2026-06-01', item: 5 }],
        [`${day}&from=2026-05-01&origin=terminal&kind=clients`, [4], { from: '2026-05-01', to: '2026-06-01', kind: 'clients', origin: 'terminal' }],
        [`${day}&user=server&kind=stock`, [], { to: '2026-06-01', user: 'server', kind: 'stock' }],
    ];
    for (const [query, wanted, values] of asked) {
        assert.deepEqual(await found(query), wanted, query);
        assert.deepEqual(last(), ['Exported', 'alex', { list: 'audit', ...values, rows: wanted.length }], query);
        const shown = await (await get(`?tab=audit&${query}`)).text();
        assert.deepEqual([...shown.matchAll(/<tr data-entry="(\d+)">/g)].map(([, id]) => Number(id)), wanted, `the page: ${query}`);
        const link = /href="\/Reports\?handler=ExportAuditCsv&amp;([^"]*)"/.exec(shown)![1]!;
        assert.deepEqual(await found(link.replaceAll('&amp;', '&')), wanted, `its link: ${query}`);
    }
    const many = await found(`batch=${batch}`);
    assert.deepEqual([many.length, many[0], many.at(-1)], [1_201, batch + 1_200, batch]);
    assert.deepEqual(last(), ['Exported', 'alex', { list: 'audit', batch, rows: 1_201 }]);
    assert.deepEqual(await found('batch=4711'), []);
    // Its entries say it in words
    const told = async (lang: string) => (await report(seed, { kind: 'data' }, { lang })).rows.flatMap(({ changes }) => changes);
    const english = await told('en');
    for (const line of ['List: Audit history', 'User: alex', 'User: Server', 'API key: #3', 'From where: Public API', 'From where: Terminal', 'Kind: Stock', 'Kind: Clients and vendors', 'Item: Drill', `Change: #${batch}`])
        assert.ok(english.includes(line), line);
    const german = await told('de');
    for (const line of ['Liste: Änderungsnachweis', 'Herkunft: Öffentliche API', 'Art: Bestand']) assert.ok(german.includes(line), line);
});

test('the values are read for many entries at a time: a file, a print and a page ask a few times, not once for each entry, and each entry has its own', async (t) => {
    const seed = reportDb(t);
    seed.add('InventoryItems', reusable('Drill', { Id: 1 }));
    many(seed, 1_050);
    within(seed, (db) => {
        triggersOff(db, 'AuditValues');
        execute(db, 'DELETE FROM AuditValues WHERE EntryId = 2');
        for (const id of [1, 100, 101, 1_050]) db.prepare('UPDATE AuditValues SET Data = ? WHERE EntryId = ?').run(JSON.stringify({ name: 'Drill', rows: [{ table: 'InventoryItems', id: 1, old: { Quantity: 5 }, new: { Quantity: 2_000 + id } }] }), BigInt(id));
    });
    /** What is read, and how often the values were asked for. */
    const asks = <T>(body: (db: Db) => Promise<T>): Promise<{ readonly got: T; readonly asked: number }> => seed.read(async (db) => {
        let asked = 0;
        const prepare = (sql: string): ReturnType<Db['prepare']> => {
            const statement = db.prepare(sql);
            if (!sql.includes('"AuditValues"')) return statement;
            const { all, get } = statement;
            statement.all = (...values: [never]) => (asked++, all.apply(statement, values));
            statement.get = (...values: [never]) => (asked++, get.apply(statement, values));
            return statement;
        };
        const watched = new Proxy(db, { get: (of, name) => { const value: unknown = name === 'prepare' ? prepare : Reflect.get(of, name, of); return typeof value === 'function' ? value.bind(of) as unknown : value; } });
        return { got: await body(watched), asked };
    });
    const options = { texts: textsOf('en'), modules: allOn(), zone: 'UTC', hosted: false, viewer: null };
    const file = await asks(async (db) => {
        const whole = await historyExport(db, NO_QUERY, options);
        assert.ok(whole !== null && whole !== 'choose');
        return textOf((await auditCsv(whole.entries, whole.end, 'en'))!);
    });
    const now = new Map(cellsOf(file.got).slice(1, -1).map((cells) => [Number(cells[0]), cells[12]]));
    assert.deepEqual([now.size, file.asked], [1_050, 11]);
    assert.deepEqual([1, 2, 3, 100, 101, 1_050].map((id) => now.get(id)), ['2001', '', '8', '2100', '2101', '3050']);
    const shown = await asks((db) => historyReport(db, NO_QUERY, { ...options, ownZone: true })), print = await asks((db) => historyReport(db, { ...NO_QUERY, print: true }, { ...options, ownZone: true }));
    assert.deepEqual([shown.got.rows.length, shown.asked, print.got.rows.length, print.asked], [100, 1, 1_050, 11]);
});

test('no file, and the page says why: more than 100,000 entries, a file too large, or an item that is not clear', async (t) => {
    const seed = reportDb(t), { get, last, count } = serve(seed);
    many(seed, FILE_MOST + 1);
    for (const Id of [5, 6]) seed.add('InventoryItems', reusable(`Drill ${Id}`, { Id }));
    const refusal = async (query: string, lang = 'en'): Promise<[string, string | undefined]> => {
        const res = await get(`?handler=ExportAuditCsv${query}`, { lang }), to = res.headers.get('location')!;
        assert.deepEqual([res.status, await res.text(), res.headers.has('content-disposition')], [302, '', false], query);
        return [to, /id="audit-refused">([^<]*)</.exec(await (await get(to.slice('/Reports'.length), { lang })).text())?.[1]];
    };
    assert.deepEqual(await refusal('&kind=items'), ['/Reports?tab=audit&kind=items&refused=file', 'More than 100,000 entries. Choose a shorter period.']);
    assert.equal((await refusal('', 'de'))[1], 'Mehr als 100.000 Einträge. Einen kürzeren Zeitraum wählen.');
    assert.deepEqual(await refusal('&find=drill'), ['/Reports?tab=audit&find=drill', undefined]);
    assert.deepEqual([count(), last()], [FILE_MOST + 1, ['Updated', 'alex', undefined]], 'nothing left, so there is no entry');
    assert.match(page('?tab=audit&refused=size', await report(seed, { refused: 'size' })), /The file would be too large\. Choose a shorter period\./);
    assert.doesNotMatch(await (await get('?tab=audit&refused=other')).text(), /audit-refused/);
    // Exactly as many are all in it
    within(seed, (db) => { triggersOff(db, 'Audit'); execute(db, 'DELETE FROM AuditValues WHERE EntryId = 1; DELETE FROM AuditEntries WHERE Id = 1'); });
    const lines = cellsOf(await (await get('?handler=ExportAuditCsv')).text()), top = String(FILE_MOST + 1);
    assert.deepEqual([lines.length, lines[1]![0], lines.at(-2)![0], lines.at(-1)![0], lines.at(-1)![15]], [FILE_MOST + 2, top, '2', top, `h${top}`]);
    assert.deepEqual(last(), ['Exported', 'alex', { list: 'audit', rows: FILE_MOST }]);
});

test('a file ends early once it has more than 100 million bytes, without reading the rest', async () => {
    let read = 0;
    const entry = { head: { id: 1, at: '2026-06-01 12:00:00', batch: 1, hash: 'x' }, changes: [{ field: 'Notes', old: null, now: '€'.repeat(500_000), told: '' }] } as unknown as WholeEntry;
    function* entries(count: number): Generator<WholeEntry> {
        for (let i = 0; i < count; i++, read++) yield entry;
    }
    // 1.5 million bytes each
    const { size, parts, rows } = (await auditCsv(entries(66), null, 'en'))!;
    assert.deepEqual([rows, size, size > 99_000_000 && size < AUDIT_MOST], [66, parts.reduce((sum, part) => sum + part.length, 0), true]);
    read = 0;
    assert.equal(await auditCsv(entries(1_000), null, 'en'), null);
    assert.ok(read < 70, String(read));
});

/** Entry number i has a new description of so many characters of three bytes each. */
const large = (seed: Seed, ...lengths: number[]): void => lengths.forEach((length, i) => add(seed, ALEX, T0 + i * 86_400_000, changed('InventoryItem', 5, 'InventoryItems', undefined, { Description: '€'.repeat(length) })));

test('too large a file is refused with its own reason, and at most two of the largest are in memory at a time', async (t) => {
    const seed = reportDb(t), { get, count } = serve(seed), first = '?handler=ExportAuditCsv&to=2026-06-01';
    // 54 million bytes each, together 36 million characters
    large(seed, 18_000_000, 18_000_000);
    const refusal = async (query: string): Promise<string> => {
        const res = await get(query);
        assert.equal(res.status, 302, query);
        return new URL(res.headers.get('location')!, 'http://node').searchParams.get('refused')!;
    };
    assert.deepEqual([await refusal('?handler=ExportAuditCsv'), count()], ['size', 2]);
    // One that is refused, only asked about, or not in the history leaves its place
    assert.equal((await get(first, { method: 'HEAD' })).status, 200);
    const one = await get(first), stop = new AbortController(), two = await get(first, { signal: stop.signal });
    assert.deepEqual([one.status, two.status, await refusal(first)], [200, 200, 'busy']);
    assert.match(await (await get('?tab=audit&refused=busy&to=2025-01-01')).text(), /id="audit-refused">Other files of the audit history are still being made or downloaded\. Try again when they are done\.</);
    assert.match(await (await get('?tab=audit&refused=busy&to=2025-01-01', { lang: 'de' })).text(), /Andere Dateien des Änderungsnachweises werden noch erstellt/);
    // The client of one leaves while it is sent
    const reader = two.body!.getReader();
    await reader.read();
    await reader.cancel();
    const three = await get(first);
    assert.deepEqual([three.status, await refusal(first)], [200, 'busy']);
    stop.abort();
    assert.equal(await refusal(first), 'busy', 'a place is given back once');
    // One is sent
    assert.ok((await one.arrayBuffer()).byteLength > 54_000_000);
    const four = await get(first);
    assert.equal(four.status, 200);
    await Promise.all([three.body!.cancel(), four.body!.cancel()]);
});

test('a file has every value and every line in full, a print more of a long value than the page', async (t) => {
    const seed = reportDb(t), { get } = serve(seed), long = (end: string): string => `${'x'.repeat(2_000)}${end}`;
    const visits = Array.from({ length: 300 }, (_, i) => ({ table: 'CheckoutRecords', id: i + 1, old: { Quantity: i + 1 } }));
    add(seed, ALEX, T0, changed('InventoryItem', 5, 'InventoryItems', { Description: long('old') }, { Description: long('new') }),
        about('InventoryItem', 6, 'Deleted', { name: long('name'), rows: visits }));
    const lines = cellsOf(await (await get('?handler=ExportAuditCsv')).text()).slice(1, -1);
    assert.deepEqual(lines.map((cells) => cells.slice(9, 13)), [...visits.map((_, i) => [long('name'), 'Quantity of the checkout', String(i + 1), '']), ['Drill', 'Description', long('old'), long('new')]]);
    const [shown, paper] = [await (await get('?tab=audit')).text(), await (await get('?tab=audit&print=true')).text()];
    for (const value of [long('old'), long('new'), long('name')]) assert.deepEqual([shown.includes(value), paper.includes(value)], [false, true]);
});

test('a text the history keeps only the beginning of has its length and check value: a change behind the beginning is seen', async (t) => {
    const seed = reportDb(t), { get } = serve(seed), [old, now] = ['old', 'new'].map((end) => `${'x'.repeat(4_500)}${end}`) as [string, string];
    add(seed, ALEX, T0, changed('InventoryItem', 5, 'InventoryItems', { Description: stored(old) }, { Description: stored(now) }));
    const sum = (text: string): string => createHash('sha256').update(text).digest('hex');
    const cell = (text: string, length: number): string => `${'x'.repeat(length)}… (4503 characters, check value ${sum(text)})`;
    assert.ok((await (await get('?handler=ExportAuditCsv')).text()).includes(`,Description,"${cell(old, 4_000)}","${cell(now, 4_000)}",`));
    const shown = await (await get('?tab=audit', { lang: 'de' })).text();
    for (const text of [old, now]) assert.ok(shown.includes(`x… (4503 Zeichen, Prüfwert ${sum(text).slice(0, 12)})`), text.slice(-3));
});

test('the contents of the file are English for a German reader, only the separator is not', async (t) => {
    const seed = reportDb(t), { get } = serve(seed);
    add(seed, ALEX, T0, changed('InventoryItem', 5, 'InventoryItems', { Quantity: 5 }, { Quantity: 8 }));
    const [, line, last] = cellsOf(await (await get('?handler=ExportAuditCsv', { lang: 'de' })).text(), ';');
    assert.deepEqual(line!.slice(2, 13), ['alex', '1', 'Page', '', 'Updated', 'Item', '5', 'Drill', 'Quantity', '5', '8']);
    assert.equal(last![10], 'Last entry of the history');
});

test('the file is for an admin alone, is not there while the module is off, and does not leave without its entry', async (t) => {
    const seed = reportDb(t), { get, count, lines } = serve(seed), path = '?handler=ExportAuditCsv';
    add(seed, ALEX, T0, about('InventoryItem', 5));
    for (const role of ['Manager', 'Viewer', 'Staff']) for (const method of ['GET', 'HEAD']) for (const query of [path, '?handler=exportauditcsv', '?tab=audit&handler=ExportAuditCsv']) {
        const res = await get(query, { role, method });
        assert.deepEqual([res.status, await res.text()], [403, ''], `${role} ${method} ${query}`);
    }
    assert.deepEqual([(await get(path, { method: 'HEAD' })).status, count()], [200, 1], 'a HEAD sends nothing');
    const lock = await holdLock(seed.file);
    try {
        const other = createApp(ACCESS_KEY, texts, () => {}, { assets, now: () => T0, db: { ...accessTo(seed.file), write: (who, body, o) => accessTo(seed.file).write(who, body, { ...o, deadlineMs: 50 }) } });
        const res = await other.request(request(path));
        assert.deepEqual([res.status, res.headers.has('content-disposition')], [503, false]);
    } finally {
        await lock.release();
    }
    assert.deepEqual([count(), (await get(path)).status, count()], [1, 200, 2]);
    const stop = new AbortController();
    stop.abort();
    lines.length = 0;
    assert.equal((await get(path, { signal: stop.signal })).status, 400);
    assert.deepEqual([count(), lines], [2, ['debug request aborted']]);
    seed.run("UPDATE AppSettings SET Value = 'false' WHERE Key = 'module.audit.enabled'");
    assert.deepEqual([(await get(path)).status, (await get(path, { role: 'Manager' })).status, count()], [404, 403, 2]);
});

test('the print has all the filter finds, up to 2,000 entries, and the end of the history below them', async (t) => {
    const seed = reportDb(t), { get, count } = serve(seed);
    many(seed, PRINT_MOST + 1);
    const text = async (query: string, lang = 'en'): Promise<string> => (await get(`?tab=audit&print=true${query}`, { lang })).text();
    const rows = (html: string): number[] => [...html.matchAll(/<tr data-entry="(\d+)">/g)].map(([, id]) => Number(id));
    const refused = await text('');
    assert.match(refused, /id="audit-refused">More than 2,000 entries\. Choose a shorter period\.</);
    assert.deepEqual([rows(refused).length, refused.includes('data-print='), refused.includes('id="audit-part"')], [100, false, true], 'the page as always, not printed');
    assert.match(await text('', 'de'), /Mehr als 2\.000 Einträge\. Einen kürzeren Zeitraum wählen\./);
    // One less, then a change of its own
    within(seed, (db) => { triggersOff(db, 'Audit'); execute(db, 'DELETE FROM AuditValues WHERE EntryId = 1; DELETE FROM AuditEntries WHERE Id = 1'); });
    const whole = await text('');
    assert.deepEqual([rows(whole).length, new Set(rows(whole)).size, rows(whole)[0], rows(whole).at(-1), count()], [2_000, 2_000, 2_001, 2, 2_000], 'and a print is no entry');
    assert.deepEqual(['data-print="true"', 'audit-part', 'audit-older', 'audit-refused'].map((part) => whole.includes(part)), [true, false, false, false]);
    assert.match(whole, /id="audit-end">Last entry of the history: 2001, check value h2001 · <time datetime="2026-06-01T12:00:00\.000Z" data-fmt="datetime"/);
    const at = add(seed, ALEX, T0, ...Array.from({ length: 30 }, () => about('InventoryItem', 7)));
    const change = await text(`&batch=${at - 29}`);
    assert.deepEqual([rows(change).length, change.includes('Filter: 30 entries of one change')], [30, true]);
    // The end is that of the whole history, not of what is shown
    const old = await text('&to=2025-01-01', 'de');
    assert.ok(old.includes(`Letzter Eintrag des Nachweises: ${at}, Prüfwert ${end(seed).hash}`));
    const [none, unclear] = [await text('&kind=server'), await text('&find=nothing')];
    assert.deepEqual([rows(none), none.includes('data-print="true"'), rows(unclear), unclear.includes('data-print=')], [[], true, [], false]);
    // The button of the page leads there with the filter; the page itself says on paper that it is only a part
    const shown = await (await get('?tab=audit&kind=items&user=1&before=500')).text();
    assert.match(shown, /<a id="print-report" href="\/Reports\?tab=audit&amp;user=1&amp;kind=items&amp;print=true"/);
    assert.ok(shown.includes('id="audit-part"') && shown.includes('id="audit-end"'));
    assert.doesNotMatch(await (await get('?tab=audit&print=true', { role: 'Manager' })).text(), /audit-(?:table|end|part|refused|user|none)|data-print/);
});

test('every entry is read once, also at one time, and the end of a file is the last entry before the one of the file', async (t) => {
    const seed = reportDb(t);
    many(seed, 1_500, "'2026-06-01 12:00:00'", '1');
    const all = Array.from({ length: 1_500 }, (_, i) => 1_500 - i);
    const every = (filter: object, most: number) => seed.read((db) => everyEntry(db, { ...NO_FILTER, ...filter }, most)).then((found) => found?.map(({ id }) => id) ?? null);
    for (const filter of [{}, { by: { account: 1 } }, { item: 1 }, { batch: 1 }]) assert.deepEqual([await every(filter, 1_500), await every(filter, 1_499)], [all, null], JSON.stringify(filter));
    assert.deepEqual([await every({ batch: 7 }, 5), await every({ item: 2 }, 5)], [[], []]);
    const real = reportDb(t), { get } = serve(real);
    for (let i = 0; i < 5; i++) add(real, ALEX, T0 + i * MINUTE, about('InventoryItem', 5));
    const last = cellsOf(await (await get('?handler=ExportAuditCsv')).text()).at(-1)!;
    assert.deepEqual([last[0], last[15], end(real).id], ['5', hashOf(real, 5), 6]);
    assert.equal((await accessTo(real.file).readPaged((db) => checkHistory(db, null))).fault, null);
});
