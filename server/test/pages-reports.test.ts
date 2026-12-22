// GET /Reports in Node (#65 step 9, modules/reports): every tab for each role that may read, a tab behind a module or a
// role falling back to the stock report in any spelling, the handlers of the four files with their headers, HEAD, the
// titles, export links and scripts, 403, 503, an empty 500 for a file and the error page for the page. Each request
// reads only what it shows: Valuation and Forecast open even when the stock total is beyond an int. A request given up
// stops. The contract test compares the whole pages and files with those recorded of the .NET app.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { dbAccess, type DbAccess } from '../src/lib/db-access.ts';
import type { Db } from '../src/db/sqlite.ts';
import { TABS } from '../src/modules/reports/tabs.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { stopWith } from '../src/stock/items.ts';
import { turn } from '../src/lib/event-loop.ts';
import { assets, shell, texts, type ShellOptions } from './pages-helpers.ts';
import { KIT, reportDb, reusable, type Seed } from './report-helpers.ts';

const headers = JSON.parse(readFileSync(new URL('../../tests/contract/expected/headers.json', import.meta.url), 'utf8')) as
    Record<string, { names: string[]; cacheControl: string | null }>;
const KEY = 'reports-test-'.padEnd(43, 'k');
// 23:30 UTC: already the next day in Berlin
const NOW = Date.UTC(2026, 11, 21, 23, 30);
const GATED = ['cost', 'forecast', 'kits', 'maintenance', 'jobs'];
const FILES = ['ExportCheckoutsCsv', 'ExportCsv', 'ExportJobsCsv', 'ExportLostCsv'];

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
    const server = app(dbAccess(seed.file));
    return async (query: string, options: Ask = {}) => server.request(request(query, options));
};
const enable = (seed: Seed, ...keys: string[]): void => {
    for (const key of keys) seed.run(`INSERT INTO AppSettings ("Key", "Value", UpdatedAt) VALUES ('${key}', 'true', '2026-01-01')
        ON CONFLICT ("Key") DO UPDATE SET "Value" = 'true'`);
};
const allModules = (seed: Seed): void => enable(seed, ...GATED.map((m) => `module.${m}.enabled`), 'module.kits.reconcile');
const titleOf = (page: string): string => page.match(/<title>(.*?) - Inventory Store<\/title>/)?.[1] ?? '';
const activeOf = (page: string): string[] => [...page.matchAll(/<a href="\/Reports\?tab=(\w+)" class="nav-link active">/g)].map((m) => m[1]!);

const TITLES: Readonly<Record<string, string>> = {
    stock: 'Stock Levels Report', checkout: 'Checked Out Items', lost: 'Lost Items Report', inventory: 'Take Inventory', kits: 'Incomplete Kits',
    reconcile: 'Kit Reconciliation', expiry: 'Expiry Report', barcodes: 'Barcode Sheet', activity: 'Activity Log', valuation: 'Inventory Valuation',
    forecast: 'Consumption Forecast', maintenance: 'Maintenance Due Report', jobs: 'Jobs Report',
};
const MANAGED = ['valuation', 'forecast'];

test('every tab for each role: its title, its place in the navigation, its script; the managed ones are not a viewer\'s', async (t) => {
    const seed = reportDb(t);
    allModules(seed);
    const get = serve(seed);
    assert.deepEqual(TABS.map((tab) => tab.name), Object.keys(TITLES));
    for (const roles of ['Admin', 'Manager', 'Viewer'])
        for (const [name, title] of Object.entries(TITLES)) {
            const shown = roles === 'Viewer' && MANAGED.includes(name) ? 'stock' : name;
            for (const asked of [name, name.toUpperCase()]) {
                const res = await get(`?tab=${asked}`, { roles });
                const page = await res.text();
                assert.equal(res.status, 200, `${roles} ${asked}`);
                assert.deepEqual([titleOf(page), activeOf(page)], [shown === name ? title : TITLES['stock'], [shown]], `${roles} ${asked}`);
                assert.match(page, new RegExp(`<option value="/Reports\\?tab=${shown}" selected="selected">`));
                assert.equal(page.includes('?tab=valuation"'), roles !== 'Viewer', `${roles} ${asked}`);
                const scripts = [...page.slice(page.lastIndexOf('</main>')).matchAll(/src="\/js\/(reports[a-z-]*\.js)\?v=/g)].map((m) => m[1]);
                assert.deepEqual(scripts, [...(['reconcile', 'valuation', 'forecast'].includes(shown) ? [`reports-${shown}.js`] : []), 'reports.js']);
            }
        }
});

test('a tab whose module is off, or that does not exist, is the stock report, in any spelling', async (t) => {
    const seed = reportDb(t);
    const get = serve(seed);
    for (const tab of ['kits', 'KITS', 'reconcile', 'Reconcile', 'valuation', 'FORECAST', 'maintenance', 'Maintenance', 'jobs', 'JOBS', 'checkouts', '', '%20', 'nope']) {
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
    assert.deepEqual(names, recorded.names.filter((n) => n !== 'server'));
    assert.deepEqual([res.headers.get('content-type'), res.headers.get('cache-control'), res.headers.get('x-frame-options')],
        ['text/html; charset=utf-8', recorded.cacheControl, 'SAMEORIGIN']);
    assert.equal(Number(res.headers.get('content-length')), Buffer.byteLength(await res.text()));
    for (const query of ['', '?tab=activity', ...FILES.filter((f) => f !== 'ExportJobsCsv').map((f) => `?handler=${f}`)]) {
        const [head, full] = [await get(query, { method: 'HEAD' }), await get(query)];
        assert.deepEqual([head.status, await head.text(), [...head.headers.keys()]], [200, '', [...full.headers.keys()]], query);
    }
});

test('the files: name, type and headers; the day of the site\'s zone, the UTC day for the inventory', async (t) => {
    const seed = reportDb(t);
    enable(seed, 'module.jobs.enabled');
    const get = serve(seed);
    const names: Record<string, string> = {
        '?handler=ExportCsv': 'inventory-2026-12-21.csv', '?handler=ExportCheckoutsCsv': 'checkouts-2026-12-22.csv',
        '?handler=ExportJobsCsv': 'jobs-2026-12-22.csv', '?handler=ExportLostCsv': 'lost-2026-12-22.csv',
        '?handler=ExportLostCsv&show=writtenoff': 'written-off-2026-12-22.csv',
        // The name counts in any case, the first of two, and before the tab
        '?tab=jobs&handler=exportCSV': 'inventory-2026-12-21.csv', '?handler=ExportLostCsv&handler=ExportCsv': 'lost-2026-12-22.csv',
    };
    for (const [query, name] of Object.entries(names)) {
        const res = await get(query, { roles: 'Viewer' });
        const bytes = Buffer.from(await res.arrayBuffer());
        assert.deepEqual([res.status, res.headers.get('content-type'), res.headers.get('content-disposition')],
            [200, 'text/csv', `attachment; filename=${name}; filename*=UTF-8''${name}`], query);
        assert.deepEqual([...res.headers.keys()].filter((n) => n !== 'content-length').sort(),
            headers['reports-export-checkouts|admin|de']!.names.filter((n) => n !== 'server'), query);
        assert.deepEqual([bytes.subarray(0, 3).toString('hex'), Number(res.headers.get('content-length'))], ['efbbbf', bytes.length], query);
    }
    const utc = await get('?handler=ExportLostCsv', { shell: { zone: 'UTC' } });
    assert.match(utc.headers.get('content-disposition')!, /lost-2026-12-21\.csv/);
    // A handler the page does not have is the page
    assert.equal(titleOf(await (await get('?handler=Nope')).text()), 'Stock Levels Report');
});

test('the jobs file is an empty 404 while the module is off', async (t) => {
    const get = serve(reportDb(t));
    const res = await get('?handler=ExportJobsCsv');
    assert.deepEqual([res.status, await res.text(), res.headers.get('content-type')], [404, '', null]);
});

test('the export link holds the filter as .NET writes it, and the print names it', async (t) => {
    const seed = reportDb(t);
    enable(seed, 'module.jobs.enabled');
    const get = serve(seed);
    const link = async (query: string): Promise<string> => (await (await get(query)).text()).match(/<a href="([^"]*)" class="btn btn-sm btn-outline-success">/)![1]!;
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

test('a stock total beyond an int: the tabs over the stock show the error page, a file is an empty 500, Valuation and Forecast open', async (t) => {
    const seed = reportDb(t);
    allModules(seed);
    seed.addAll('InventoryItems', [{ Name: 'a', SKU: 'a', Quantity: 2_147_483_647 }, { Name: 'b', Quantity: 1 }]);
    const get = serve(seed);
    for (const tab of ['stock', 'barcodes']) {
        lines.length = 0;
        const res = await get(`?tab=${tab}`);
        assert.deepEqual([res.status, res.headers.get('cache-control'), titleOf(await res.text()), lines], [500, 'no-cache,no-store', 'Error', ['error request failed']], tab);
    }
    for (const tab of MANAGED) assert.deepEqual(activeOf(await (await get(`?tab=${tab}`)).text()), [tab]);
    seed.addAll('CheckoutRecords', [1, 2].map(() => ({ InventoryItemId: 1, IsLost: 1, Quantity: 2_147_483_647 })));
    const file = await get('?handler=ExportLostCsv');
    assert.deepEqual([file.status, await file.text(), file.headers.get('content-disposition')], [500, '', null]);
});

test('each request is one read transaction and reads only the tables of its tab', async (t) => {
    const seed = reportDb(t);
    allModules(seed);
    const real = dbAccess(seed.file);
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
    const tables = async (query: string): Promise<string[]> => {
        [reads, statements] = [0, []];
        const res = await server.request(request(query));
        await res.arrayBuffer();
        assert.deepEqual([res.status, reads], [200, 1], query);
        return [...new Set(statements.flatMap((sql) => [...sql.matchAll(/(?:FROM|JOIN)\s+"(\w+)"/g)].map((m) => m[1]!)))].filter((n) => n !== 'AppSettings').sort();
    };
    for (const tab of MANAGED) assert.deepEqual(await tables(`?tab=${tab}`), [], tab);
    assert.deepEqual(await tables('?tab=activity'), ['ActivityLogs']);
    assert.deepEqual(await tables('?tab=barcodes&show=locations'), ['Locations']);
    assert.deepEqual(await tables('?tab=reconcile'), ['InventoryItems', 'KitCheckouts', 'KitConsumableAllocations']);
    for (const tab of ['stock', 'inventory', 'kits', 'expiry', 'barcodes'])
        assert.deepEqual(await tables(`?tab=${tab}`), ['Categories', 'InventoryItems', 'KitComponents'], tab);
    assert.deepEqual(await tables('?handler=ExportCsv'), ['Categories', 'InventoryItemTags', 'InventoryItems', 'KitComponents', 'Tags']);
});

test('a request given up: the read stops at its next page, nothing is rendered, one debug line', async (t) => {
    const seed = reportDb(t);
    seed.addAll('InventoryItems', Array.from({ length: 5_000 }, (_, i) => ({ Name: `i${i}` })));
    seed.addAll('ActivityLogs', Array.from({ length: 5_000 }, () => ({})));
    const real = dbAccess(seed.file);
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
        InventoryItemId: 1, JobNumber: `J-${i % 2}`, CheckedInAt: '2026-12-02 10:00:00', IsLost: i % 2,
        WrittenOffAt: i % 2 === 0 ? `2026-12-0${1 + (i >> 1) % 9} 10:00:00` : null, WrittenOffBy: i % 2 === 0 ? `w${i}` : null,
    })));
    enable(seed, 'module.jobs.enabled');
}
const WRITTEN_OFF = 'show=writtenoff&from=2026-11-01&to=2026-12-31';

test('a request given up after the read: the markup and the lines of every file stop at the next part', async (t) => {
    const seed = reportDb(t);
    manyRows(seed, 1_500);
    const real = dbAccess(seed.file);
    const files = ['ExportCsv', 'ExportCheckoutsCsv&show=All&from=', 'ExportJobsCsv&show=All', 'ExportLostCsv', `ExportLostCsv&${WRITTEN_OFF}`];
    for (const query of ['', '?tab=inventory', '?tab=lost', ...files.map((f) => `?handler=${f}`)]) {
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

test('no statement of a large report reads more than 1,000 rows, and none is lost between two pages', async (t) => {
    const seed = reportDb(t);
    manyRows(seed, 2_500);
    const real = dbAccess(seed.file);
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
    const file = async (query: string): Promise<string[]> => {
        most = 0;
        const res = await server.request(request(query));
        const rows = (await res.text()).trimEnd().split('\n').slice(1);
        assert.deepEqual([res.status, most], [200, 1_000], query);
        return rows;
    };
    const items = await file('?handler=ExportCsv');
    assert.equal(items.length, 2_500);
    assert.ok(items.every((line) => line.endsWith(',t1; t3')));
    const writtenOff = (await file(`?handler=ExportLostCsv&${WRITTEN_OFF}`)).map((line) => line.split(','));
    // The newest first, those of the same time as they were stored
    const wanted = Array.from({ length: 2_500 }, (_, i) => ({ day: 1 + i % 9, who: `w${2 * i}` })).sort((a, b) => b.day - a.day);
    assert.deepEqual(writtenOff.map((cells) => cells[9]), wanted.map(({ who }) => who));
    assert.equal((await file('?handler=ExportCheckoutsCsv&show=All&from=')).length, 5_000);
    assert.equal((await (await server.request(request('?handler=ExportLostCsv&show=writtenoff&from=2026-12-03&to=2026-12-03'))).text()).trimEnd().split('\n').length, 1 + 278);
    for (const query of ['?handler=ExportLostCsv', '?handler=ExportJobsCsv&show=All']) await file(query);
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
    assert.match(stock, /<tr class="table-warning" data-type="Consumable" data-low="true" data-search="Gone &lt;b&gt;Shelf&lt;\/b&gt;">/);
    assert.match(stock, /<span class="badge bg-danger">Expired<\/span>/);
    assert.match(stock, /<span class="badge bg-warning text-dark">Dec 22<\/span>/);
    // Before midnight in the zone of the site, nothing has expired yet
    assert.doesNotMatch(await text('', { shell: { zone: 'UTC' } }), /bg-danger">Expired/);
    assert.match(await text('?tab=expiry', { lang: 'de' }), /<span class="badge bg-danger">21\. Dez\. 2026<\/span>/);
    const inventory = await text('?tab=inventory');
    assert.match(inventory, /<option value="">All Locations<\/option> <option value="&lt;b&gt;Shelf&lt;\/b&gt;">&lt;b&gt;Shelf&lt;\/b&gt;<\/option> <\/select>/);
    const out = await text('?tab=checkout');
    assert.equal([...out.matchAll(/<tr class="table-warning" style="display:none!important">/g)].length, 1);
    assert.equal([...out.matchAll(/<tr class="table-warning">/g)].length, 50);
    assert.match(out, /<strong>51 items<\/strong> currently checked out across 51 records\./);
    assert.match(await text('?tab=kits'), /need 2, 1 available<\/span> <span class="badge[^"]*">short 1<\/span>/);
    assert.match(await text('?tab=reconcile'), new RegExp(`onclick="openReconcile\\(${back}\\)"`));
    assert.match(await text('?tab=jobs', { lang: 'de' }), /51 Ausleihen, insgesamt \d+ T\. \d+ Std\./);
    assert.match(await text('?tab=barcodes'), /data-sku-val="S-1" data-location="" data-pick="">/);
});
