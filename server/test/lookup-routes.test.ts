// The routes of the online product lookup in Node (src/modules/lookup, #65 step 7f): the roles the .NET app forwards,
// the binding before the module, the module switch, the answers of the barcode lookup, the explorer's list, refresh and
// delete, and the switch and cache routes, in English and German, as the .NET handlers answered them (the records of
// tests/contract/expected hold the answers .NET gave) with the changes of brief 9.2 and 9.5.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { addItem, answer, JSON_TYPE, rows, setting, sql, stepApp } from './step7-helpers.ts';
import { clockedApp, ended, FOOD, lookupApp, SECOND, UPC, writeDeadlines, type Reply } from './lookup-helpers.ts';
import { LIMIT, reached } from './outbound-clock.ts';

const ANY = ['Admin', 'Manager', 'Staff', 'Viewer', ''];
const ROUTES: [string, 'GET' | 'POST', string[]][] = [
    ['/api/barcode-lookup?barcode=4000000000024', 'POST', ANY],
    ['/api/metadata', 'GET', ANY],
    ['/api/metadata/1/refresh', 'POST', ['Admin', 'Manager']],
    ['/api/metadata/1/delete', 'POST', ['Admin', 'Manager']],
    ['/api/lookup/sources', 'GET', ['Admin']],
    ['/api/lookup/sources', 'POST', ['Admin']],
    ['/api/lookup/cache/clear', 'POST', ['Admin']],
];
const SWITCHES = { openlibrary: true, upcitemdb: false, openfoodfacts: true, pubchem: false };
const INVALID = JSON.stringify({ error: 'The request is not valid.' });
const old = (file: string, barcode: string, source = 'upcitemdb') =>
    sql(file, "INSERT INTO ProductMetadata (Barcode, Source, Name, FetchedAt) VALUES (?, ?, 'Old', '2026-01-02 03:04:05.1234567')", barcode, source);

test('every route needs the key and one of its roles; without a database or the lookups 503', async (t) => {
    const app = await lookupApp(t, {});
    old(app.file, '4000000000024');
    for (const [path, method, allowed] of ROUTES) {
        const body = path.endsWith('sources') ? SWITCHES : {};
        assert.equal((await app.call(path, { method, body, key: null })).status, 401, path);
        for (const roles of ['', 'Admin1', 'admin', 'Staff', 'Viewer', 'Manager'].filter((r) => allowed !== ANY && !allowed.includes(r)))
            assert.deepEqual(await answer(await app.call(path, { method, body, roles })), [403, null, ''], `${method} ${path} ${roles}`);
        // The delete of row 1 answers 404 after its first pass
        for (const roles of allowed) assert.ok([200, 404].includes((await app.call(path, { method, body, roles: `X,${roles}` })).status), `${method} ${path} ${roles}`);
        assert.deepEqual(await answer(await app.call(path, { method, body, roles: null })), [403, null, ''], `${method} ${path} no header`);
        assert.equal((await stepApp(null).call(path, { method, body })).status, 503, path);
    }
    // Without the outbound lookups only the routes that go online answer 503
    const offline = stepApp(app.file);
    assert.equal((await offline.call('/api/barcode-lookup?barcode=1', { method: 'POST' })).status, 503);
    assert.equal((await offline.call('/api/metadata/1/refresh', { method: 'POST' })).status, 503);
    assert.equal((await offline.call('/api/metadata')).status, 200);
});

test('the barcode is bound before the module: missing, the empty 400; then the module, then "barcode required"', async (t) => {
    const app = await lookupApp(t, {});
    for (const on of ['true', 'false']) {
        setting(app.file, 'module.lookup.enabled', on);
        assert.deepEqual(await answer(await app.call('/api/barcode-lookup', { method: 'POST', type: null })), [400, null, ''], on);
        assert.deepEqual(await answer(await app.call('/api/barcode-lookup?Barcode', { method: 'POST', type: null })),
            on === 'true' ? [400, JSON_TYPE, '"barcode required"'] : [404, null, ''], `empty value ${on}`);
    }
    setting(app.file, 'module.lookup.enabled', null);
    assert.deepEqual(await answer(await app.lookUp(' \t　')), [400, JSON_TYPE, '"barcode required"']);
    assert.deepEqual(await answer(await app.lookUp('4000000000024')), [200, JSON_TYPE, '[]']);
    // Module off: every lookup route 404 without a body; the switches and Clear answer
    setting(app.file, 'module.lookup.enabled', 'false');
    for (const [path, method] of ROUTES.slice(0, 4)) assert.deepEqual(await answer(await app.call(path, { method, type: null })), [404, null, ''], path);
    assert.equal((await app.call('/api/lookup/sources')).status, 200);
    assert.equal((await app.call('/api/lookup/cache/clear', { method: 'POST', type: null })).status, 200);
});

test('the explorer lists every row by Barcode and Source with its linked items', async (t) => {
    const app = await lookupApp(t, {});
    old(app.file, '2', 'upcitemdb');
    old(app.file, '1', 'upcitemdb');
    old(app.file, '1', 'Openfoodfacts');
    const item = addItem(app.file, 'Torch');
    addItem(app.file, 'Other');
    sql(app.file, 'UPDATE InventoryItems SET SelectedMetadataId = 2, IsMetadataMatched = 1');
    const res = await app.call('/api/metadata', { roles: 'Viewer' });
    assert.equal(res.headers.get('content-type'), JSON_TYPE);
    const list = await res.json() as { id: number; source: string; linkedCount: number; fetchedAt: string }[];
    assert.deepEqual(list.map((r) => [r.id, r.source, r.linkedCount]), [[3, 'Openfoodfacts', 0], [2, 'upcitemdb', 2], [1, 'upcitemdb', 0]]);
    assert.deepEqual(Object.keys(list[0]!), ['id', 'barcode', 'source', 'name', 'description', 'imageUrl', 'brand', 'category', 'size', 'weight',
        'fetchedAt', 'linkedCount']);
    assert.equal(list[0]!.fetchedAt, '2026-01-02T03:04:05.123Z');
    assert.ok(item > 0);
});

test('refresh: missing row, a switched-off source, no connection, no data, and found, in English and German', async (t) => {
    let reply: readonly [number, unknown] = [200, UPC('New Torch')];
    const app = await lookupApp(t, { upcitemdb: () => reply, openfoodfacts: () => [200, FOOD('New Bar')] });
    old(app.file, '4000000000024');
    old(app.file, '4000000000031', 'OpenFoodFacts');
    old(app.file, '4000000000048', 'elsewhere');
    const refresh = async (id: number, culture = 'en') => answer(await app.call(`/api/metadata/${id}/refresh`, { method: 'POST', type: null, culture }));
    assert.deepEqual(await refresh(9), [404, JSON_TYPE, JSON.stringify({ error: 'Metadata not found.' })]);
    assert.deepEqual(await refresh(9, 'de'), [404, JSON_TYPE, JSON.stringify({ error: 'Produktdaten nicht gefunden.' })]);
    setting(app.file, 'privacy.lookup.upcitemdb', 'false');
    assert.deepEqual((await refresh(1))[2], JSON.stringify({ success: false, error: 'This source is switched off.' }));
    assert.deepEqual((await refresh(1, 'de'))[2], JSON.stringify({ success: false, error: 'Diese Quelle ist ausgeschaltet.' }));
    assert.equal(app.got.length, 0);
    setting(app.file, 'privacy.lookup.upcitemdb', null);
    reply = [200, { items: [] }];
    assert.deepEqual((await refresh(1))[2], JSON.stringify({ success: false, error: 'No data returned from the source.' }));
    reply = [503, {}];
    assert.deepEqual((await refresh(1, 'de'))[2], JSON.stringify({ success: false, error: 'Die Quelle hat keine Daten geliefert.' }));
    // Only the row's own source is asked, its name matched ignoring case; an unknown source asks nothing
    app.got.length = 0;
    const found = JSON.parse((await refresh(2))[2]) as { success: boolean; item: Record<string, unknown> };
    assert.deepEqual(app.got.map((g) => g.split(' ')[0]), ['openfoodfacts']);
    assert.deepEqual(found, { success: true, item: { id: 2, barcode: '4000000000031', source: 'OpenFoodFacts', name: 'New Bar',
        description: 'Sugar, cocoa butter', imageUrl: 'https://images.openfoodfacts.org/front.jpg', brand: 'Example Foods', category: 'snacks',
        size: '100 g', weight: null, fetchedAt: '2026-12-15T12:00:00.000Z', linkedCount: 0 } });
    assert.equal(rows(app.file, 'SELECT FetchedAt FROM ProductMetadata WHERE Id = 2')[0]!['FetchedAt'], '2026-12-15 12:00:00');
    app.got.length = 0;
    assert.deepEqual((await refresh(3))[2], JSON.stringify({ success: false, error: 'No data returned from the source.' }));
    assert.equal(app.got.length, 0);
    // No connection: the source cannot be reached (refused at once)
    Object.assign(app.services, { upcitemdb: { origin: 'http://127.0.0.1:9', domain: 'x.invalid' } });
    assert.deepEqual((await refresh(1))[2], JSON.stringify({ success: false, error: 'Lookup failed: no connection.' }));
    assert.deepEqual((await refresh(1, 'de'))[2], JSON.stringify({ success: false, error: 'Suche fehlgeschlagen: keine Verbindung.' }));
});

test('delete: the items unlinked without touching UpdatedAt, the row and its saved lookup gone, one transaction', async (t) => {
    const app = await lookupApp(t, {});
    old(app.file, '4000000000024');
    old(app.file, '4000000000031');
    const a = addItem(app.file, 'A');
    const b = addItem(app.file, 'B');
    sql(app.file, 'UPDATE InventoryItems SET SelectedMetadataId = 1, IsMetadataMatched = 1 WHERE Id = ?', a);
    sql(app.file, 'UPDATE InventoryItems SET SelectedMetadataId = 2, IsMetadataMatched = 1 WHERE Id = ?', b);
    sql(app.file, "INSERT INTO LookupCache VALUES ('upcitemdb', '4000000000024', 1, 'miss', NULL, '2026-12-15 12:00:00', '2026-12-16 12:00:00'), "
        + "('openfoodfacts', '4000000000024', 1, 'miss', NULL, '2026-12-15 12:00:00', '2026-12-16 12:00:00')");
    const res = await app.call('/api/metadata/1/delete', { method: 'POST', type: null, roles: 'Manager' });
    assert.deepEqual(await answer(res), [200, JSON_TYPE, '{"success":true,"unlinked":1}']);
    assert.deepEqual(rows(app.file, 'SELECT Id, SelectedMetadataId, IsMetadataMatched, UpdatedAt FROM InventoryItems ORDER BY Id'), [
        { Id: a, SelectedMetadataId: null, IsMetadataMatched: 0, UpdatedAt: '2026-01-01 00:00:00' },
        { Id: b, SelectedMetadataId: 2, IsMetadataMatched: 1, UpdatedAt: '2026-01-01 00:00:00' },
    ]);
    assert.deepEqual(rows(app.file, 'SELECT Id FROM ProductMetadata'), [{ Id: 2 }]);
    assert.deepEqual(rows(app.file, 'SELECT Service FROM LookupCache'), [{ Service: 'openfoodfacts' }]);
    assert.deepEqual(await answer(await app.call('/api/metadata/1/delete', { method: 'POST', type: null, culture: 'de' })),
        [404, JSON_TYPE, JSON.stringify({ error: 'Produktdaten nicht gefunden.' })]);
    assert.deepEqual(await answer(await app.call('/api/metadata/x/delete', { method: 'POST', type: null })), [404, null, '']);
});

test('the switches: read as booleans, on unless "false"; all four required, else 400 JSON and nothing written', async (t) => {
    const app = await lookupApp(t, {});
    setting(app.file, 'privacy.lookup.pubchem', 'False');
    setting(app.file, 'privacy.lookup.upcitemdb', 'false');
    const get = async () => (await app.call('/api/lookup/sources')).json();
    assert.deepEqual(await get(), { openlibrary: true, upcitemdb: false, openfoodfacts: true, pubchem: true });
    const before = rows(app.file, "SELECT * FROM AppSettings WHERE Key LIKE 'privacy.lookup.%' ORDER BY Key");
    for (const body of [{}, { openlibrary: false }, { ...SWITCHES, pubchem: null }, { ...SWITCHES, pubchem: 'false' }, '{', 'null', '[]'])
        for (const culture of ['en', 'de'])
            assert.deepEqual(await answer(await app.call('/api/lookup/sources', { method: 'POST', body, culture })),
                [400, JSON_TYPE, culture === 'en' ? INVALID : '{"error":"Die Anfrage ist ungültig."}'], `${JSON.stringify(body)} ${culture}`);
    assert.deepEqual(await answer(await app.call('/api/lookup/sources', { method: 'POST', type: null })), [400, JSON_TYPE, INVALID]);
    assert.deepEqual(rows(app.file, "SELECT * FROM AppSettings WHERE Key LIKE 'privacy.lookup.%' ORDER BY Key"), before);
    const res = await app.call('/api/lookup/sources', { method: 'POST', body: { OpenLibrary: true, upcitemdb: false, openfoodfacts: true, pubchem: false, other: 1 } });
    assert.deepEqual(await answer(res), [200, JSON_TYPE, '{"success":true}']);
    assert.deepEqual(await get(), SWITCHES);
    assert.deepEqual(rows(app.file, "SELECT Key, Value, UpdatedAt FROM AppSettings WHERE Key LIKE 'privacy.lookup.%' ORDER BY Key"), [
        { Key: 'privacy.lookup.openfoodfacts', Value: 'true', UpdatedAt: '2026-12-15 12:00:00' },
        { Key: 'privacy.lookup.openlibrary', Value: 'true', UpdatedAt: '2026-12-15 12:00:00' },
        { Key: 'privacy.lookup.pubchem', Value: 'false', UpdatedAt: '2026-12-15 12:00:00' },
        { Key: 'privacy.lookup.upcitemdb', Value: 'false', UpdatedAt: '2026-12-15 12:00:00' },
    ]);
});

test('the writes get what is left of 12 s: a source that answers late and a held lock still answer by then', LIMIT, async (t) => {
    // Both answers of the source come at 9 s of the lookups' clock, inside the budget of 10 s
    const { promise: released, resolve: release } = Promise.withResolvers<void>();
    const deadlines = writeDeadlines();
    const app = await clockedApp(t, { upcitemdb: async (): Promise<Reply> => (await released, [200, UPC()]) }, deadlines.wrap);
    old(app.file, '4000000000031');
    // Another connection (a write of the .NET app) holds the write lock the whole time
    const lock = new DatabaseSync(app.file);
    lock.prepare('BEGIN IMMEDIATE').run();
    t.after(() => {
        if (lock.isTransaction) lock.prepare('ROLLBACK').run();
        lock.close();
    });
    const answers = Promise.all([app.lookUp('4000000000024'), app.call('/api/metadata/1/refresh', { method: 'POST', type: null })]);
    await reached(() => app.got.filter((g) => g.startsWith('upcitemdb')).length === 2 && ended(app.lines).length === 1, 'both calls in flight');
    await app.clock.advance(9 * SECOND);
    release();
    assert.deepEqual((await answers).map((r) => r.status), [500, 500], 'each write gave up');
    assert.deepEqual(deadlines.given, [3 * SECOND, 3 * SECOND], 'what the 9 s left of the 12');
    lock.prepare('ROLLBACK').run();
    assert.deepEqual(rows(app.file, 'SELECT Name FROM ProductMetadata'), [{ Name: 'Old' }], 'nothing written');
    assert.deepEqual(rows(app.file, 'SELECT * FROM LookupCache'), []);
});
