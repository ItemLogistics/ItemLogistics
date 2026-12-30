// GET /Reports in Node (#65 step 9, modules/reports): every tab for each role that may read, a tab behind a module or a
// role falling back to the stock report in any spelling, the handlers of the files with their headers, HEAD, the
// titles, export links and scripts, 403, 503, an empty 500 for a file and the error page for the page. Each request
// reads only what it shows. A request given up stops. What the tabs write is in pages-reports-tabs.test.ts. The contract test compares the whole pages and files with those recorded of the .NET app.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import type { Db } from '../src/db/db.ts';
import type { DbAccess } from '../src/lib/db-access.ts';
import { TABS } from '../src/modules/reports/tabs.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { stopWith } from '../src/stock/items.ts';
import { turn } from '../src/lib/event-loop.ts';
import { accessTo } from './any-db.ts';
import { ownHeaders } from './contract-records.ts';
import { assets, shell, texts, type ShellOptions } from './pages-helpers.ts';
import { KIT, reportDb, reusable, type Seed } from './report-helpers.ts';

const headers = JSON.parse(readFileSync(new URL('../../tests/contract/expected/headers.json', import.meta.url), 'utf8')) as
    Record<string, { names: string[]; cacheControl: string | null }>;
const KEY = 'reports-test-'.padEnd(43, 'k');
// 23:30 UTC: already the next day in Berlin
const NOW = Date.UTC(2026, 11, 21, 23, 30);
const GATED = ['audit', 'cost', 'forecast', 'kits', 'maintenance', 'jobs', 'asset-number', 'software'];
const FILES = ['ExportAuditCsv', 'ExportCheckoutsCsv', 'ExportCsv', 'ExportJobsCsv', 'ExportLostCsv', 'ExportPiecesCsv', 'ExportSoftwareCsv'];

interface Ask { readonly lang?: string; readonly roles?: string | null; readonly shell?: ShellOptions | null; readonly method?: string; readonly signal?: AbortSignal }
function request(query: string, { lang = 'en', roles = 'Admin', shell: options = {}, method = 'GET', signal }: Ask = {}): Request {
    const h: Record<string, string> = { [KEY_HEADER]: KEY, [CULTURE_HEADER]: lang };
    if (roles !== null) h[ROLES_HEADER] = roles;
    if (options !== null) h[SHELL_HEADER] = encodeShell(shell({ user: {}, path: '/Reports', returnUrl: '%2FReports', ...options }));
    return new Request(`http://node/Reports${query}`, { headers: h, method, ...(signal === undefined ? {} : { signal }) });
}

const lines: string[] = [];
const app = (db: DbAccess) => createApp(KEY, texts, (level, msg) => lines.push(`${level} ${msg}`), { assets, db, now: () => NOW });
const serve = (seed: Seed) => {
    const server = app(accessTo(seed.file));
    return async (query: string, options: Ask = {}) => server.request(request(query, options));
};
const enable = (seed: Seed, ...keys: string[]): void => {
    for (const key of keys) seed.run(`INSERT INTO AppSettings ("Key", "Value", UpdatedAt) VALUES ('${key}', 'true', '2026-01-01')
        ON CONFLICT ("Key") DO UPDATE SET "Value" = 'true'`);
};
const allModules = (seed: Seed): void => enable(seed, ...GATED.map((m) => `module.${m}.enabled`), 'module.kits.reconcile');
const titleOf = (page: string): string => page.match(/<title>(.*?) - ItemLogistics<\/title>/)?.[1] ?? '';
const activeOf = (page: string): string[] => [...page.matchAll(/<a href="\/Reports\?tab=(\w+)" class="nav-link il-line active" aria-current="page">/g)].map((m) => m[1]!);

const TITLES: Readonly<Record<string, string>> = {
    stock: 'Stock Levels Report', checkout: 'Checked Out Items', lost: 'Lost Items Report', inventory: 'Take Inventory', pieces: 'Serial numbers', software: 'Software and licences', kits: 'Incomplete Kits',
    reconcile: 'Kit Reconciliation', expiry: 'Expiry Report', barcodes: 'Barcode Sheet', activity: 'Activity Log', audit: 'Audit history', valuation: 'Inventory Valuation',
    forecast: 'Consumption Forecast', maintenance: 'Maintenance Due Report', jobs: 'Jobs Report',
};
const MANAGED = ['valuation', 'forecast'];
const has = (roles: string, name: string): boolean => (roles === 'Admin' || name !== 'audit') && (roles !== 'Viewer' || !MANAGED.includes(name));

test('every tab for each role: its title, its place in the navigation, its script; the managed ones are not a viewer\'s, the audit history only an admin\'s', async (t) => {
    const seed = reportDb(t);
    allModules(seed);
    seed.add('SoftwareEntries', { Name: 'Debian' });
    const get = serve(seed);
    assert.deepEqual(TABS.map((tab) => tab.name), Object.keys(TITLES));
    for (const roles of ['Admin', 'Manager', 'Viewer'])
        for (const [name, title] of Object.entries(TITLES)) {
            const shown = has(roles, name) ? name : 'stock';
            for (const asked of [name, name.toUpperCase()]) {
                const res = await get(`?tab=${asked}`, { roles });
                const page = await res.text();
                assert.equal(res.status, 200, `${roles} ${asked}`);
                assert.deepEqual([titleOf(page), activeOf(page)], [shown === name ? title : TITLES['stock'], [shown]], `${roles} ${asked}`);
                assert.match(page, new RegExp(`<option value="/Reports\\?tab=${shown}" selected="selected">`));
                assert.equal(page.includes('?tab=valuation"'), roles !== 'Viewer', `${roles} ${asked}`);
                assert.equal(page.includes('?tab=audit"'), roles === 'Admin', `${roles} ${asked}`);
                const scripts = [...page.slice(page.lastIndexOf('</main>')).matchAll(/src="\/js\/(reports[a-z-]*\.js)\?v=/g)].map((m) => m[1]);
                assert.deepEqual(scripts, [...(['reconcile', 'valuation', 'forecast'].includes(shown) ? [`reports-${shown}.js`] : []), 'reports.js']);
            }
        }
});

test('a tab whose module is off, or that does not exist, is the stock report, in any spelling', async (t) => {
    const seed = reportDb(t);
    seed.run("INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.audit.enabled', 'false', '2026-01-01')");
    const get = serve(seed);
    for (const tab of ['audit', 'kits', 'KITS', 'reconcile', 'Reconcile', 'valuation', 'FORECAST', 'maintenance', 'Maintenance', 'jobs', 'JOBS', 'pieces', 'Pieces', 'software', 'Software', 'checkouts', '', '%20', 'nope']) {
        const page = await (await get(`?tab=${tab}`)).text();
        assert.deepEqual([titleOf(page), activeOf(page)], ['Stock Levels Report', ['stock']], tab);
        assert.ok(page.includes('id="stock-tbody"'), tab);
    }
    // Kits alone does not bring the reconciliation; its own setting does
    enable(seed, 'module.kits.enabled');
    assert.deepEqual(activeOf(await (await get('?tab=reconcile')).text()), ['stock']);
    enable(seed, 'module.kits.reconcile');
    assert.deepEqual(activeOf(await (await get('?tab=reconcile')).text()), ['reconcile']);
});

test('the page has the recorded headers, its length, and HEAD has the same without a body', async (t) => {
    const get = serve(reportDb(t));
    const res = await get('');
    const recorded = headers['reports|admin|en']!;
    const names = [...res.headers.keys()].filter((n) => n !== 'content-length').sort();
    assert.deepEqual(names, ownHeaders(recorded.names));
    assert.deepEqual([res.headers.get('content-type'), res.headers.get('cache-control'), res.headers.get('x-frame-options')],
        ['text/html; charset=utf-8', recorded.cacheControl, 'SAMEORIGIN']);
    assert.equal(Number(res.headers.get('content-length')), Buffer.byteLength(await res.text()));
    for (const query of ['', '?tab=activity', ...FILES.filter((f) => !['ExportAuditCsv', 'ExportJobsCsv', 'ExportPiecesCsv', 'ExportSoftwareCsv'].includes(f)).map((f) => `?handler=${f}`)]) {
        const [head, full] = [await get(query, { method: 'HEAD' }), await get(query)];
        assert.deepEqual([head.status, await head.text(), [...head.headers.keys()]], [200, '', [...full.headers.keys()]], query);
    }
});

test('the files: name, type and headers; the day of the site\'s zone', async (t) => {
    const seed = reportDb(t);
    enable(seed, 'module.jobs.enabled', 'module.asset-number.enabled', 'module.software.enabled');
    seed.add('SoftwareEntries', { Name: 'Debian' });
    const get = serve(seed);
    const names: Record<string, string> = {
        '?handler=ExportCsv': 'inventory-2026-12-22.csv', '?handler=ExportCheckoutsCsv': 'checkouts-2026-12-22.csv',
        '?handler=ExportJobsCsv': 'jobs-2026-12-22.csv', '?handler=ExportLostCsv': 'lost-2026-12-22.csv',
        '?handler=ExportLostCsv&show=writtenoff': 'written-off-2026-12-22.csv', '?handler=ExportPiecesCsv': 'serial-numbers-2026-12-22.csv', '?handler=ExportSoftwareCsv': 'software-2026-12-22.csv',
        // The name counts in any case, the first of two, and before the tab
        '?tab=jobs&handler=exportCSV': 'inventory-2026-12-22.csv', '?handler=ExportLostCsv&handler=ExportCsv': 'lost-2026-12-22.csv',
    };
    for (const [query, name] of Object.entries(names)) {
        const res = await get(query, { roles: 'Viewer' });
        const bytes = Buffer.from(await res.arrayBuffer());
        assert.deepEqual([res.status, res.headers.get('content-type'), res.headers.get('content-disposition')],
            [200, 'text/csv', `attachment; filename=${name}; filename*=UTF-8''${name}`], query);
        assert.deepEqual([...res.headers.keys()].filter((n) => n !== 'content-length').sort(),
            ownHeaders(headers['reports-export-checkouts|admin|de']!.names), query);
        assert.deepEqual([bytes.subarray(0, 3).toString('hex'), Number(res.headers.get('content-length'))], ['efbbbf', bytes.length], query);
    }
    for (const [handler, name] of [['ExportLostCsv', 'lost'], ['ExportCsv', 'inventory']]) {
        const utc = await get(`?handler=${handler}`, { shell: { zone: 'UTC' } });
        assert.ok(utc.headers.get('content-disposition')!.endsWith(`${name}-2026-12-21.csv`), handler);
    }
    // A handler the page does not have is the page
    assert.equal(titleOf(await (await get('?handler=Nope')).text()), 'Stock Levels Report');
});

test('the files of the jobs, of the serial numbers and of the software are an empty 404 while their module is off', async (t) => {
    const get = serve(reportDb(t));
    for (const handler of ['ExportJobsCsv', 'ExportPiecesCsv', 'ExportSoftwareCsv']) {
        const res = await get(`?handler=${handler}`);
        assert.deepEqual([res.status, await res.text(), res.headers.get('content-type')], [404, '', null], handler);
    }
});

test('the export link holds the filter as .NET writes it, and the print names it', async (t) => {
    const seed = reportDb(t);
    enable(seed, 'module.jobs.enabled');
    const get = serve(seed);
    const link = async (query: string): Promise<string> => (await (await get(query)).text()).match(/<a href="([^"]*)" class="btn il-btn">/)![1]!;
    assert.equal(await link(''), '/Reports?handler=ExportCsv');
    assert.equal(await link('?tab=lost'), '/Reports?handler=ExportLostCsv');
    assert.equal(await link('?tab=lost&show=writtenoff&from=2026-01-02'), '/Reports?handler=ExportLostCsv&amp;show=writtenoff&amp;from=2026-01-02&amp;to=');
    assert.equal(await link('?tab=checkout&q=a%20%26%27b%2B%C3%A4&overdue=true'),
        '/Reports?handler=ExportCheckoutsCsv&amp;show=Out&amp;client=&amp;q=a%20%26%27b%2B%C3%A4&amp;from=&amp;to=&amp;overdue=true');
    assert.equal(await link('?tab=checkout&show=returned&client=5'),
        '/Reports?handler=ExportCheckoutsCsv&amp;show=Returned&amp;client=5&amp;q=&amp;from=2026-11-22&amp;to=&amp;overdue=');
    assert.equal(await link('?tab=jobs&item=x%2Fy&show=used'), '/Reports?handler=ExportJobsCsv&amp;client=&amp;job=&amp;item=x%2Fy&amp;show=Used');
    const page = await (await get('?tab=checkout&show=lost&q=drill&from=2026-01-02', { lang: 'de' })).text();
    assert.equal(page.match(/<p class="d-none d-print-block small mb-2">(.*?)<\/p>/)?.[1], 'Filter: Verloren, Suche: drill, Ab 2. Jan. 2026');
    assert.match(await (await get('?tab=barcodes&show=locations')).text(), /id="print-filter" data-unit="locations"/);
    assert.match(await (await get('?tab=barcodes&show=serials')).text(), /id="print-filter" data-unit="serials"/);
    assert.match(await (await get('?tab=barcodes')).text(), /id="print-filter" data-unit="items"/);
    assert.match(await (await get('?tab=stock&show=serials')).text(), /id="print-filter" data-unit="items"/);
    assert.match(await (await get('?tab=activity')).text(), /id="print-filter" data-unit="entries"/);
    assert.match(await (await get('?show=locations')).text(), /id="print-filter" data-unit="items"/);
});

test('403 without a role that may read, 503 without the database, 500 without a shell context', async (t) => {
    const seed = reportDb(t);
    const get = serve(seed);
    for (const query of ['', '?handler=ExportCsv']) {
        for (const roles of [null, 'Staff', '']) assert.equal((await get(query, { roles })).status, 403, `${query} ${roles}`);
        const res = await createApp(KEY, texts, () => {}, { assets }).request(request(query));
        assert.deepEqual([res.status, await res.text()], [503, '']);
        lines.length = 0;
        const failed = await get(query, { shell: null });
        assert.deepEqual([failed.status, await failed.text(), lines], [500, '', ['error request failed']], query);
    }
});

test('a failure after the context is read: the page shows the error page, a file is an empty 500', async (t) => {
    const seed = reportDb(t);
    // A number and a date nobody can read
    seed.add('InventoryItems', { Name: 'a', Quantity: 2 ** 40 });
    seed.add('CheckoutRecords', { InventoryItemId: 1, IsLost: 1, CheckedOutAt: 'some day' });
    const get = serve(seed);
    lines.length = 0;
    const page = await get('?tab=stock');
    assert.deepEqual([page.status, page.headers.get('cache-control'), titleOf(await page.text()), lines], [500, 'no-cache,no-store', 'Error', ['error request failed']]);
    const file = await get('?handler=ExportLostCsv');
    assert.deepEqual([file.status, await file.text(), file.headers.get('content-disposition')], [500, '', null]);
});

test('each request is one read transaction and reads only the tables of its tab', async (t) => {
    // Every page asks for the switches and the conditions, which say what tabs and filters there are, and whether there is software
    const seed = reportDb(t);
    allModules(seed);
    const real = accessTo(seed.file);
    let reads = 0, statements: string[] = [];
    const watched: DbAccess = {
        ...real,
        readPaged: (body) => {
            reads++;
            return real.readPaged((db) => {
                const prepare = db.prepare.bind(db);
                db.prepare = ((sql: string) => {
                    statements.push(sql);
                    return prepare(sql);
                }) as Db['prepare'];
                return body(db);
            });
        },
    };
    const server = app(watched);
    const tables = async (query: string, options?: Ask): Promise<string[]> => {
        [reads, statements] = [0, []];
        const res = await server.request(request(query, options));
        await res.arrayBuffer();
        assert.deepEqual([res.status, reads], [200, 1], query);
        return [...new Set(statements.flatMap((sql) => [...sql.matchAll(/(?:FROM|JOIN)\s+"(\w+)"/g)].map((m) => m[1]!)))].filter((n) => !['AppSettings', 'Conditions', 'SoftwareEntries'].includes(n)).sort();
    };
    for (const tab of MANAGED) assert.deepEqual(await tables(`?tab=${tab}`), [], tab);
    assert.deepEqual(await tables('?tab=activity'), ['ActivityLogs']);
    // The categories are for the window with the label sizes, which a Viewer does not have
    // Whether there is a serial number at all, for the button of their labels
    const pieces = ['InventoryItems', 'ItemUnits', 'Locations'];
    for (const show of ['locations', 'serials']) {
        assert.deepEqual(await tables(`?tab=barcodes&show=${show}`), ['Categories', ...pieces], show);
        assert.deepEqual(await tables(`?tab=barcodes&show=${show}`, { roles: 'Viewer' }), pieces, show);
    }
    assert.deepEqual(await tables('?tab=barcodes'), ['Categories', 'InventoryItems', 'ItemUnits', 'KitComponents']);
    assert.deepEqual(await tables('?tab=reconcile'), ['InventoryItems', 'KitCheckouts', 'KitConsumableAllocations']);
    assert.deepEqual(await tables('?tab=kits'), ['Categories', 'InventoryItems', 'KitComponents']);
    // What is set aside in prepared orders (#454) is a line below the number
    const counted = ['Categories', 'CheckRecords', 'CheckoutRecords', 'InventoryItems', 'KitComponents', 'Locations', 'PreparedConsumables', 'PreparedOrders', 'PreparedRecords'];
    for (const tab of ['expiry', 'stock']) assert.deepEqual(await tables(`?tab=${tab}`), counted, tab);
    assert.deepEqual(await tables('?tab=inventory'), [...counted, 'ItemUnits'].sort());
    assert.deepEqual(await tables('?handler=ExportCsv'), ['Categories', 'InventoryItemTags', 'InventoryItems', 'ItemUnits', 'KitComponents', 'Tags']);
});

test('Take Inventory names the shelves single pieces have of their own, and offers them in its filter (#10)', async (t) => {
    const seed = reportDb(t);
    for (const [Id, Name] of [[1, 'Shelf A'], [2, 'Shelf B']] as const) seed.add('Locations', { Id, Name });
    const drill = seed.add('InventoryItems', reusable('Drill', { Quantity: 4, Location: 'Shelf A' }));
    seed.add('InventoryItems', reusable('Saw', { Quantity: 1, Location: 'Shelf A' }));
    for (const [serial, LocationId] of [['A', 2], ['B', 2], ['C', null]] as const)
        seed.add('ItemUnits', { InventoryItemId: drill, SerialNumber: serial, SerialKey: serial, LocationId });
    const page = await (await serve(seed)('?tab=inventory')).text();
    const rows = page.slice(page.indexOf('id="rinv-tbody"')).split('</tbody>')[0]!.split('<tr ').slice(1);
    assert.deepEqual(rows.map((row) => [row.match(/data-location="([^"]*)"/)?.[1], row.match(/data-shelves="([^"]*)"/)?.[1], row.match(/Shelf A(<div>.*?<\/div>)?<\/td>/)?.[1]]),
        [['Shelf A', '[&quot;Shelf B&quot;]', '<div>Shelf B: 2</div>'], ['Shelf A', undefined, undefined]]);
    const filter = page.split('<select id="f-inv-location"')[1]!.split('</select>')[0]!;
    assert.deepEqual([...filter.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]), ['', 'Shelf A', 'Shelf B']);
});

test('a request given up: the read stops at its next page, nothing is rendered, one debug line', async (t) => {
    const seed = reportDb(t);
    seed.addAll('InventoryItems', Array.from({ length: 5_000 }, (_, i) => ({ Name: `i${i}` })));
    seed.addAll('ActivityLogs', Array.from({ length: 5_000 }, () => ({})));
    const real = accessTo(seed.file);
    for (const query of ['', '?tab=inventory', '?tab=activity&from=2020-01-01', '?handler=ExportCsv']) {
        const stop = new AbortController();
        let pages = 0;
        const server = app({
            ...real,
            readPaged: (body) => real.readPaged((db) => {
                const prepare = db.prepare.bind(db);
                db.prepare = ((sql: string) => {
                    if (/"(?:InventoryItems|ActivityLogs)"/.test(sql) && ++pages === 2) stop.abort();
                    return prepare(sql);
                }) as Db['prepare'];
                return body(db);
            }),
        });
        lines.length = 0;
        const res = await server.request(request(query, { signal: stop.signal }));
        assert.deepEqual([res.status, await res.text(), pages, lines], [400, '', 2, ['debug request aborted']], query);
    }
    // Without a signal, or with one that was not given, a read goes on
    await seed.read(async (db) => {
        stopWith(db, new AbortController().signal);
        await turn();
    });
});

/** Rows for a page or a file of more than one part each: lost pieces of two jobs, half of them written off, two tags per item. */
function manyRows(seed: Seed, count: number): void {
    seed.addAll('InventoryItems', Array.from({ length: count }, (_, i) => ({ Id: i + 1, Name: `i${i}` })));
    seed.addAll('Tags', [1, 2, 3].map((Id) => ({ Id, Name: `t${Id}` })));
    seed.addAll('InventoryItemTags', Array.from({ length: 2 * count }, (_, i) => ({ InventoryItemId: (i >> 1) + 1, TagId: i % 2 === 0 ? 3 : 1 })));
    seed.addAll('CheckoutRecords', Array.from({ length: 2 * count }, (_, i) => ({
        InventoryItemId: 1, JobNumber: `J-${i % 2}`, CheckedInAt: '2026-12-02 09:00:00', IsLost: i % 2,
        WrittenOffAt: i % 2 === 0 ? `2026-12-0${1 + (i >> 1) % 9} 10:00:00` : null, WrittenOffBy: i % 2 === 0 ? `w${i}` : null,
    })));
    enable(seed, 'module.jobs.enabled', 'module.asset-number.enabled');
}
const WRITTEN_OFF = 'show=writtenoff&from=2026-11-01&to=2026-12-31';

test('a request given up after the read: the markup and the lines of every file stop at the next part', async (t) => {
    const seed = reportDb(t);
    manyRows(seed, 1_500);
    seed.add('InventoryItems', reusable('Drill', { Id: 9_999, Quantity: 1_500 }));
    seed.addAll('ItemUnits', Array.from({ length: 1_500 }, (_, i) => ({ InventoryItemId: 9_999, SerialNumber: `S${i}`, SerialKey: `S${i}` })));
    enable(seed, 'module.software.enabled');
    seed.addAll('SoftwareEntries', Array.from({ length: 1_500 }, (_, i) => ({ Name: `App ${i}` })));
    const real = accessTo(seed.file);
    const files = ['ExportCsv', 'ExportCheckoutsCsv&show=All&from=', 'ExportJobsCsv&show=All', 'ExportLostCsv', `ExportLostCsv&${WRITTEN_OFF}`, 'ExportPiecesCsv', 'ExportSoftwareCsv&show=all'];
    for (const query of ['', '?tab=inventory', '?tab=lost', '?tab=pieces', '?tab=software&show=all', ...files.map((f) => `?handler=${f}`)]) {
        const stop = new AbortController();
        const server = app({
            ...real,
            readPaged: async (body) => {
                const read = await real.readPaged(body);
                stop.abort();
                return read;
            },
        });
        lines.length = 0;
        const res = await server.request(request(query, { signal: stop.signal }));
        assert.deepEqual([res.status, await res.text(), lines], [400, '', ['debug request aborted']], query);
        assert.equal((await serve(seed)(query)).status, 200, query);
    }
});

test('no statement of a large report reads more than 1,000 rows but that for what is gone of one item without a number, and none is lost between two pages', async (t) => {
    const seed = reportDb(t);
    manyRows(seed, 2_500);
    seed.run('UPDATE InventoryItems SET ItemType = 1, CheckedOutCount = 0, LostCount = 0, OutForMaintenanceCount = 0');
    seed.addAll('ItemUnits', Array.from({ length: 5_000 }, (_, i) => ({ InventoryItemId: (i >> 1) + 1, SerialNumber: `S${i}`, SerialKey: `S${i}` })));
    const real = accessTo(seed.file);
    let most = 0;
    const server = app({
        ...real,
        readPaged: (body) => real.readPaged((db) => {
            const prepare = db.prepare.bind(db);
            db.prepare = ((sql: string) => {
                const statement = prepare(sql);
                const read = statement.all.bind(statement) as (...params: unknown[]) => Record<string, unknown>[];
                statement.all = ((...params: unknown[]) => {
                    const rows = read(...params);
                    most = Math.max(most, rows.length);
                    return rows;
                }) as typeof statement.all;
                return statement;
            }) as Db['prepare'];
            return body(db);
        }),
    });
    const file = async (query: string, wanted = 1_000): Promise<string[]> => {
        most = 0;
        const res = await server.request(request(query));
        const rows = (await res.text()).trimEnd().split('\n').slice(1);
        assert.deepEqual([res.status, most], [200, wanted], query);
        return rows;
    };
    const items = await file('?handler=ExportCsv');
    assert.equal(items.length, 2_500);
    for (const line of items) {
        const n = Number(/^Reusable,i(\d+),/.exec(line)?.[1]);
        assert.ok(line.endsWith(`,t1; t3,S${2 * n}; S${2 * n + 1}`), line);
    }
    const writtenOff = (await file(`?handler=ExportLostCsv&${WRITTEN_OFF}`)).map((line) => line.split(','));
    // The newest first, those of the same time as they were stored
    const wanted = Array.from({ length: 2_500 }, (_, i) => ({ day: 1 + i % 9, who: `w${2 * i}` })).sort((a, b) => b.day - a.day);
    assert.deepEqual(writtenOff.map((cells) => cells[9]), wanted.map(({ who }) => who));
    assert.equal((await file('?handler=ExportCheckoutsCsv&show=All&from=')).length, 5_000);
    assert.equal((await (await server.request(request('?handler=ExportLostCsv&show=writtenoff&from=2026-12-03&to=2026-12-03'))).text()).trimEnd().split('\n').length, 1 + 278);
    for (const query of ['?handler=ExportLostCsv', '?handler=ExportJobsCsv&show=All']) await file(query);
    // Where the pieces of an item can be depends on all that is gone of it without a number, so that is read at once, as for each booking of it:
    // here the 2,500 lost records of the first item
    const pieces = async (wanted?: number): Promise<number> => new Set((await file('?handler=ExportPiecesCsv', wanted)).map((line) => line.split(',')[2])).size;
    assert.equal(await pieces(2_500), 5_000);
    // Of several items it is read in parts: here 125 records of each of 20
    seed.run('UPDATE CheckoutRecords SET InventoryItemId = 1 + (Id / 2) % 20 WHERE IsLost = 1');
    assert.equal(await pieces(), 5_000);
});

test('the rows: marked, escaped and with the dates of the site\'s zone', async (t) => {
    const seed = reportDb(t);
    allModules(seed);
    const place = '<b>Shelf</b>';
    seed.add('InventoryItems', { Name: 'Gone', ExpiryDate: '2026-12-21', Quantity: 1, MinimumQuantity: 1, Location: place });
    seed.add('InventoryItems', { Name: 'Soon', ExpiryDate: '2026-12-22', Quantity: 5, SKU: 'S-1', Location: '' });
    const tool = seed.add('InventoryItems', reusable('Drill', { Quantity: 3, CheckedOutCount: 2 }));
    const kit = seed.add('InventoryItems', { Name: 'Set', ItemType: KIT });
    seed.add('KitComponents', { KitItemId: kit, ComponentItemId: tool, Quantity: 2 });
    for (let i = 0; i < 51; i++) seed.add('CheckoutRecords', { InventoryItemId: tool, CheckedOutAt: '2026-12-01 10:00:00', JobNumber: 'J-1' });
    const back = seed.add('KitCheckouts', { KitItemId: kit, NeedsReconciliation: 1, CheckedInAt: '2026-12-02 10:00:00' });
    const get = serve(seed);
    const text = async (query: string, options?: Ask): Promise<string> => (await (await get(query, options)).text()).replace(/\s+/g, ' ');

    const stock = await text('');
    assert.match(stock, /<tr class="il-paper-warn" data-type="Consumable" data-low="true" data-search="Gone &lt;b&gt;Shelf&lt;\/b&gt;">/);
    assert.match(stock, /<span class="il-st il-st-bad il-boxed"><i class="bi bi-calendar-x" aria-hidden="true"><\/i>Expired<\/span>/);
    assert.match(stock, /<span class="il-st il-st-warn il-boxed"><i class="bi bi-clock-history" aria-hidden="true"><\/i>Dec 22<\/span>/);
    // Before midnight in the zone of the site, nothing has expired yet
    assert.doesNotMatch(await text('', { shell: { zone: 'UTC' } }), /<\/i>Expired<\/span>/);
    assert.match(await text('?tab=expiry', { lang: 'de' }), /<span class="il-st il-st-bad il-boxed"><i class="bi bi-calendar-x" aria-hidden="true"><\/i>21\. Dez\. 2026<\/span>/);
    const inventory = await text('?tab=inventory');
    assert.match(inventory, /<option value="">All Locations<\/option> <option value="&lt;b&gt;Shelf&lt;\/b&gt;">&lt;b&gt;Shelf&lt;\/b&gt;<\/option> <\/select>/);
    const out = await text('?tab=checkout');
    assert.equal([...out.matchAll(/<tr class="il-paper-warn" style="display:none!important">/g)].length, 1);
    assert.equal([...out.matchAll(/<tr class="il-paper-warn">/g)].length, 50);
    assert.match(out, /<strong>51 pieces<\/strong> currently checked out \(checkouts: 51\)\./);
    assert.match(await text('?tab=kits'), /need 2, 1 available<\/span> <span class="il-st il-st-bad il-boxed"><i class="[^"]*" aria-hidden="true"><\/i>short 1<\/span>/);
    assert.match(await text('?tab=reconcile'), new RegExp(`onclick="openReconcile\\(${back}\\)"`));
    assert.match(await text('?tab=jobs', { lang: 'de' }), /51 Ausleihen, insgesamt \d+ T\. \d+ Std\./);
    assert.match(await text('?tab=barcodes'), /data-sku-val="S-1" data-location="" data-pick="">/);
});

/** The Barcode Sheet with these label sizes saved: its cards with their sizes, the select, and the block of the window. */
async function sheet(get: ReturnType<typeof serve>, query = '', options?: Ask) {
    const page = await (await get(`?tab=barcodes${query}`, options)).text();
    return {
        page,
        cards: [...page.matchAll(/data-sku-val="([^"]*)" data-location="[^"]*" data-pick="[^"]*"( data-size="([^"]*)")?>/g)].map((m) => [m[1], m[3] ?? null]),
        options: [...(page.match(/<select id="label-format"[\s\S]*?<\/select>/)?.[0] ?? '').matchAll(/<option (.*?)<\/option>/g)].map((m) => m[1]),
        groups: page.includes('id="label-groups"'),
        edit: page.includes('id="label-sizes-edit"'),
        script: /<script src="\/js\/label-sizes\.js\?v=/.test(page),
        block: JSON.parse(page.match(/<script type="application\/json" id="label-sizes">(.*?)<\/script>/)?.[1] ?? 'null') as unknown,
    };
}

test('the Barcode Sheet without shared label sizes (#14): only Admin and Manager get the window, a Viewer nothing new', async (t) => {
    const seed = reportDb(t);
    const get = serve(seed);
    // Without a label there is only the notice
    const empty = await sheet(get);
    assert.deepEqual([empty.edit, empty.script, empty.block], [false, false, null]);
    seed.add('Categories', { Id: 3, Name: 'Tools' });
    seed.add('InventoryItems', { Name: 'a', SKU: 'S-1', CategoryId: 3 });
    seed.add('Locations', { Id: 1, Name: 'Shelf' });
    for (const query of ['', '&show=locations']) {
        for (const roles of ['Admin', 'Manager']) {
            const { cards, options, groups, edit, script, block } = await sheet(get, query, { roles });
            assert.deepEqual([cards.map(([, size]) => size), options, groups, edit, script], [[null], [], false, true, true], roles);
            assert.deepEqual(block, { rev: '', sizes: [], locations: null, uncategorized: null, categories: {}, categoryList: [{ id: 3, name: 'Tools' }] }, roles);
        }
        const { page } = await sheet(get, query, { roles: 'Viewer' });
        assert.doesNotMatch(page, /label-(?:format|groups|sizes)|data-size/);
    }
});

test('the Barcode Sheet with shared label sizes (#14): each label with its own, the select in the language, the window only for Admin and Manager', async (t) => {
    const seed = reportDb(t);
    const get = serve(seed);
    const hostile = `<b>"&'`, escaped = '&lt;b&gt;&quot;&amp;&#39;';
    for (const [Id, Name] of [[3, hostile], [4, 'Paint'], [5, 'Bolts']] as const) seed.add('Categories', { Id, Name });
    for (const [Name, CategoryId] of [['a', 3], ['b', 4], ['c', null], ['d', 5]] as const) seed.add('InventoryItems', { Name, SKU: Name, CategoryId });
    seed.add('Locations', { Id: 1, Name: 'Shelf' });
    const sizes = [{ name: hostile, width: 62.5, height: 29 }, { name: 'Box', width: 100, height: 60 }];
    const save = (more: Record<string, unknown>): void => {
        const Value = JSON.stringify({ sizes, locations: null, uncategorized: null, categories: {}, ...more });
        seed.run(`DELETE FROM AppSettings WHERE "Key" = 'labels.sizes'`);
        seed.add('AppSettings', { Key: 'labels.sizes', Value });
    };
    save({ locations: 'Box', uncategorized: 'Box', categories: { 3: hostile, 5: 'Box' } });

    for (const roles of ['Admin', 'Manager', 'Viewer']) {
        const items = await sheet(get, '', { roles });
        assert.deepEqual(items.cards, [['a', escaped], ['b', null], ['c', 'Box'], ['d', 'Box']], roles);
        assert.deepEqual(items.options, ['value="">Own size', `value="${escaped}" data-width="62.5" data-height="29">${escaped} (62.5 × 29 mm)`,
            'value="Box" data-width="100" data-height="60">Box (100 × 60 mm)'], roles);
        assert.doesNotMatch(items.page, /<b>"/);
        const editor = roles !== 'Viewer';
        assert.deepEqual([items.groups, items.edit, items.script, items.block !== null], [true, editor, editor, editor], roles);
        const places = await sheet(get, '&show=locations', { roles });
        assert.deepEqual([places.cards, places.options, places.groups, places.block], [[['LOC00001', 'Box']], items.options, true, items.block], roles);
    }
    const { block, options } = await sheet(get, '', { lang: 'de' });
    assert.deepEqual(options.map((o) => o!.split('>')[1]), ['Eigene Größe', `${escaped} (62,5 × 29 mm)`, 'Box (100 × 60 mm)']);
    const { rev, ...rest } = block as { rev: string };
    assert.match(rev, /^[0-9a-f]{16}$/);
    assert.deepEqual(rest, { sizes, locations: 'Box', uncategorized: 'Box', categories: { 3: hostile, 5: 'Box' },
        categoryList: [{ id: 3, name: hostile }, { id: 5, name: 'Bolts' }, { id: 4, name: 'Paint' }] });

    // A piece with a serial number has the size of the category of its item (#10)
    seed.add('ItemUnits', { InventoryItemId: seed.add('InventoryItems', reusable('Radio', { CategoryId: 3 })), SerialNumber: 'R-1', SerialKey: 'R-1' });
    const serials = await sheet(get, '&show=serials');
    assert.deepEqual([serials.cards, serials.groups, serials.edit], [[['R-1', escaped]], true, true]);

    // Sizes that no label has: the select, but no line of buttons
    save({ locations: 'Box' });
    const none = await sheet(get);
    assert.deepEqual([none.options.length, none.groups, none.cards.every(([, size]) => size === null)], [3, false, true]);
    // A text edited by hand that cannot be read: the sheet as without sizes, and its revision, so that a save replaces it
    seed.run(`UPDATE AppSettings SET "Value" = '{broken' WHERE "Key" = 'labels.sizes'`);
    const broken = await sheet(get);
    assert.deepEqual([broken.options, broken.groups, (broken.block as { rev: string }).rev.length], [[], false, 16]);
});
