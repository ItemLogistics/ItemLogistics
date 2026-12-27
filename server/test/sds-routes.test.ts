// The routes of the safety data sheets in Node (src/modules/sds, #65 step 7g): the roles the front hands on, the
// module switch before the binding, the order of the lookup's checks (a missing item before and after the
// fetch, the switch, the saved answer before the down state, the dot names), the attach as one transaction (a fault
// between the delete and the insert loses nothing), the preview, and the item's sheets, the list and the delete, in
// English and German, as the .NET handlers answered them (tests/contract/expected) but for what routes.ts names.
import assert from 'node:assert/strict';
import test from 'node:test';
import { openDb } from './any-db.ts';
import { answer, DAY, JSON_TYPE, rows, stepApp } from './step7-helpers.ts';
import { writeDeadlines } from './lookup-helpers.ts';
import { LIMIT, testClock } from './outbound-clock.ts';
import { ACETONE, sdsApp, SECOND } from './sds-helpers.ts';

const ANY = ['Admin', 'Manager', 'Staff', 'Viewer', ''];
const ROUTES: [string, 'GET' | 'POST', string[]][] = [
    ['/api/sds/item/1', 'GET', ANY],
    ['/api/sds/lookup?itemId=0&name=Acetone', 'POST', ['Admin', 'Manager']],
    ['/api/sds', 'GET', ['Admin', 'Manager']],
    ['/api/sds/1/delete', 'POST', ['Admin', 'Manager']],
    ['/api/sds/cache/clear', 'POST', ['Admin']],
];
const NOT_FOUND = { en: '{"error":"Item not found."}', de: '{"error":"Artikel nicht gefunden."}' };
const KEYS = ['id', 'inventoryItemId', 'source', 'chemicalName', 'cid', 'casNumber', 'signalWord', 'pictograms', 'hazardStatements',
    'precautionaryStatements', 'sdsUrl', 'fetchedAt'];
const oldSheet = (app: { sql: (s: string, ...v: (string | number | null)[]) => void }, itemId: number, name = 'Old Acetone', at = '2026-01-01 00:00:00') =>
    app.sql("INSERT INTO SafetyDataSheets (InventoryItemId, Source, ChemicalName, Cid, FetchedAt) VALUES (?, 'PubChem', ?, '180', ?)", itemId, name, at);

test('every route needs the key and one of its roles; without a database 503, the lookup also without the lookups', async (t) => {
    const app = await sdsApp(t);
    for (const [path, method, allowed] of ROUTES) {
        assert.equal((await app.call(path, { method, type: null, key: null })).status, 401, path);
        for (const roles of ['', 'Admin1', 'admin', 'Staff', 'Viewer', 'Manager'].filter((r) => allowed !== ANY && !allowed.includes(r)))
            assert.deepEqual(await answer(await app.call(path, { method, type: null, roles })), [403, null, ''], `${method} ${path} ${roles}`);
        for (const roles of allowed) assert.equal((await app.call(path, { method, type: null, roles: `X,${roles}` })).status, 200, `${method} ${path} ${roles}`);
        assert.deepEqual(await answer(await app.call(path, { method, type: null, roles: null })), [403, null, ''], `${method} ${path} no header`);
        assert.equal((await stepApp(null).call(path, { method, type: null })).status, 503, path);
    }
    const offline = stepApp(app.file);
    assert.equal((await offline.call('/api/sds/lookup?itemId=0&name=Acetone', { method: 'POST', type: null })).status, 503);
    assert.equal((await offline.call('/api/sds')).status, 200);
});

test('the module first; then itemId: missing or no int, the empty 400; then the name, the item', async (t) => {
    const app = await sdsApp(t);
    for (const on of ['true', 'false']) {
        app.setting('module.sds.enabled', on);
        for (const query of ['?name=Acetone', '?itemId=abc&name=Acetone', '?itemId=&name=x', '?itemId=1.0&name=x', '?itemId=1&itemId=2&name=x'])
            assert.deepEqual(await answer(await app.call(`/api/sds/lookup${query}`, { method: 'POST', type: null })), [on === 'true' ? 400 : 404, null, ''], `${query} ${on}`);
        assert.deepEqual(await answer(await app.call('/api/sds/lookup?itemId=1', { method: 'POST', type: null })),
            on === 'true' ? [400, JSON_TYPE, '{"error":"name required"}'] : [404, null, ''], `no name ${on}`);
    }
    // Off by default: every route 404 without a body
    app.setting('module.sds.enabled', null);
    for (const [path, method] of ROUTES) assert.deepEqual(await answer(await app.call(path, { method, type: null })), [404, null, ''], path);
    app.setting('module.sds.enabled', 'true');
    assert.deepEqual(await answer(await app.lookUp(' \t　')), [400, JSON_TYPE, '{"error":"name required"}']);
    assert.deepEqual(await answer(await app.call('/api/sds/item/x')), [404, null, '']);
    // A missing item: 404 before going online, nothing asked, nothing written; itemId 0 and below are previews
    for (const culture of ['en', 'de'] as const)
        assert.deepEqual(await answer(await app.lookUp('Acetone', { itemId: 999, culture })), [404, JSON_TYPE, NOT_FOUND[culture]]);
    assert.deepEqual([app.got.length, app.sheets().length, app.cache().length], [0, 0, 0]);
    // The name before the item, the item before PubChem's switch
    assert.deepEqual(await answer(await app.lookUp(' ', { itemId: 999 })), [400, JSON_TYPE, '{"error":"name required"}']);
    app.setting('privacy.lookup.pubchem', 'false');
    assert.deepEqual(await answer(await app.lookUp('Acetone', { itemId: 999 })), [404, JSON_TYPE, NOT_FOUND.en]);
    assert.equal(app.got.length, 0);
});

test('PubChem switched off: said so in English and German, nothing asked, the item keeps its sheets', async (t) => {
    const app = await sdsApp(t);
    oldSheet(app, app.item);
    app.setting('privacy.lookup.pubchem', 'false');
    for (const [culture, error] of [['en', 'This source is switched off.'], ['de', 'Diese Quelle ist ausgeschaltet.']] as const)
        assert.deepEqual(await (await app.lookUp('Acetone', { culture })).json(), { success: false, error, suggestions: [] });
    assert.deepEqual([app.got.length, app.sheets().length], [0, 1]);
    app.setting('privacy.lookup.pubchem', 'False');
    assert.equal((await (await app.lookUp('Acetone')).json() as { success: boolean }).success, true, 'only "false" is off');
    // Its saved answers are not read either: the sheet just saved and a saved miss stay unused while it is off
    assert.equal(app.cache().length, 1);
    app.sql("INSERT INTO LookupCache (Service, Query, Version, Outcome, Result, FetchedAt, ExpiresAt) VALUES ('pubchem', 'azeton', 1, 'miss', "
        + "'{\"suggestions\":[\"Acetone\"]}', '2026-12-15 12:00:00', '2026-12-16 12:00:00')");
    app.setting('privacy.lookup.pubchem', 'false');
    const [sheet] = app.sheets();
    app.got.length = 0;
    for (const name of ['acetone', 'Azeton'])
        assert.deepEqual(await (await app.lookUp(name)).json(), { success: false, error: 'This source is switched off.', suggestions: [] }, name);
    assert.deepEqual([app.got.length, app.sheets()], [0, [sheet]], 'nothing asked, the item keeps the sheet');
    assert.equal(app.cache().length, 2, 'the saved answers stay');
});

test('attach: the item\'s sheets replaced by the new one, the complete sheet saved 30 days and answered from there', async (t) => {
    const app = await sdsApp(t);
    oldSheet(app, app.item);
    oldSheet(app, app.item, 'Second');
    const res = await app.lookUp('  Acetone ');
    assert.equal(res.headers.get('content-type'), JSON_TYPE);
    const body = await res.json() as { success: boolean; sheets: Record<string, unknown>[] };
    assert.deepEqual(body, { success: true, sheets: [{ id: 3, inventoryItemId: app.item, source: 'pubchem', chemicalName: 'Acetone', ...ACETONE,
        fetchedAt: '2026-12-15T12:00:00.000Z' }] });
    assert.deepEqual(Object.keys(body.sheets[0]!), KEYS);
    assert.deepEqual(app.sheets(), [{ Id: 3, InventoryItemId: app.item, Source: 'pubchem', ChemicalName: 'Acetone', Cid: '180', CasNumber: '67-64-1',
        SignalWord: 'Danger', Pictograms: 'Flammable; Irritant', HazardStatements: ACETONE.hazardStatements,
        PrecautionaryStatements: ACETONE.precautionaryStatements, SdsUrl: ACETONE.sdsUrl, FetchedAt: '2026-12-15 12:00:00' }]);
    const [saved] = app.cache();
    assert.deepEqual([saved!['Query'], saved!['Outcome'], saved!['FetchedAt'], saved!['ExpiresAt']], ['acetone', 'found', '2026-12-15 12:00:00', '2027-01-14 12:00:00']);
    assert.equal(app.got.length, 3);
    // The same name in another case, later: answered from the saved sheet (its time), the name as typed, nothing asked
    app.got.length = 0;
    app.time.add(DAY);
    const again = await (await app.lookUp('ACETONE', { itemId: 0 })).json() as { sheets: Record<string, unknown>[] };
    assert.deepEqual([again.sheets[0]!['id'], again.sheets[0]!['inventoryItemId'], again.sheets[0]!['chemicalName'], again.sheets[0]!['signalWord'],
        again.sheets[0]!['fetchedAt']], [0, 0, 'ACETONE', 'Danger', '2026-12-15T12:00:00.000Z']);
    assert.equal(app.got.length, 0);
    assert.equal(app.sheets().length, 1, 'a preview writes no sheet');
    assert.deepEqual(app.cache().map((r) => r['FetchedAt']), ['2026-12-15 12:00:00'], 'reading never writes');
    // Saved while PubChem is down: still answered (read before the down state)
    Object.assign(app.services, { pubchem: { origin: 'http://127.0.0.1:9', domain: 'x.invalid' } });
    assert.equal((await (await app.lookUp('Ethanol')).json() as { error: string }).error, 'Lookup failed: no connection.');
    assert.equal(app.lookups.isDown('pubchem'), true);
    assert.equal((await (await app.lookUp('acetone')).json() as { success: boolean }).success, true, 'from the saved sheet');
    // Expired after 30 days
    app.time.add(29 * DAY);
    assert.equal((await (await app.lookUp('acetone')).json() as { error: string }).error, 'Lookup failed: no connection.');
});

test('a saved miss is answered with its suggestions without asking, also while PubChem is down, for 1 day', async (t) => {
    const app = await sdsApp(t, (path) => (path.includes('/cids/') ? [404, { Fault: {} }]
        : path.includes('autocomplete') ? [200, { dictionary_terms: { compound: ['Acetone', 'Acetal'] } }] : undefined));
    const miss = { success: false, error: 'No exact chemical match for "Azeton".', suggestions: ['Acetone', 'Acetal'] };
    oldSheet(app, app.item);
    assert.deepEqual(await (await app.lookUp('Azeton')).json(), miss);
    assert.deepEqual(app.cache().map((r) => [r['Query'], r['Outcome']]), [['azeton', 'miss']]);
    // PubChem unreachable from here on: the saved miss still answers, in German too, and nothing is asked
    Object.assign(app.services, { pubchem: { origin: 'http://127.0.0.1:9', domain: 'x.invalid' } });
    await app.lookUp('Ethanol');
    assert.equal(app.lookups.isDown('pubchem'), true);
    app.got.length = 0;
    app.time.add(DAY - 1000);
    assert.deepEqual(await (await app.lookUp(' AZETON ')).json(), { ...miss, error: 'No exact chemical match for "AZETON".' });
    assert.deepEqual(await (await app.lookUp('Azeton', { culture: 'de' })).json(), { ...miss, error: 'Kein genauer Treffer für den Stoff „Azeton“.' });
    assert.equal(app.got.length, 0);
    assert.deepEqual(app.sheets().map((r) => r['ChemicalName']), ['Old Acetone'], 'a miss keeps the item\'s sheet');
    // Expired after 1 day
    app.time.add(1000);
    assert.equal((await (await app.lookUp('Azeton')).json() as { error: string }).error, 'Lookup failed: no connection.');
});

test('a name of 10,000 letters is answered and not saved, so it is asked for again; a usual one is answered from the cache the second time', async (t) => {
    const app = await sdsApp(t, (path) => (path.includes('/cids/') ? [404, { Fault: {} }] : path.includes('autocomplete') ? [200, { dictionary_terms: { compound: ['Acetone'] } }] : undefined));
    for (const [name, saved] of [['x'.repeat(10_000), []], ['Azeton', ['azeton']]] as const) {
        const asked: boolean[] = [];
        for (let i = 0; i < 2; i++) {
            app.got.length = 0;
            const res = await app.lookUp(name);
            assert.deepEqual([res.status, await res.json()], [200, { success: false, error: `No exact chemical match for "${name}".`, suggestions: ['Acetone'] }]);
            asked.push(app.got.length > 0);
        }
        assert.deepEqual([app.cache().map((r) => r['Query']), asked], [saved, [true, saved.length === 0]]);
    }
    assert.deepEqual(app.lines.filter(({ level }) => level !== 'info'), [], 'nothing went wrong with the cache');
});

// Year 0000 is a date to JavaScript, not to .NET's DateTime, which reads every sheet
for (const bad of ['garbage', '0000-01-01 00:00:00']) test(`a saved sheet whose FetchedAt is no EF date (${bad}) counts as absent: PubChem asked again, the sheet gets the time of now`, async (t) => {
    const app = await sdsApp(t);
    oldSheet(app, app.item);
    assert.equal((await (await app.lookUp('Acetone', { itemId: 0 })).json() as { success: boolean }).success, true);
    app.sql('UPDATE LookupCache SET FetchedAt = ?', bad);
    app.got.length = 0;
    app.time.add(1000);
    const res = await app.lookUp('Acetone');
    assert.equal(res.status, 200);
    assert.equal((await res.json() as { sheets: Record<string, unknown>[] }).sheets[0]!['fetchedAt'], '2026-12-15T12:00:01.000Z');
    assert.equal(app.got.length, 3, 'asked again');
    assert.deepEqual(app.sheets().map((r) => [r['ChemicalName'], r['FetchedAt']]), [['Acetone', '2026-12-15 12:00:01']]);
    assert.deepEqual(app.cache().map((r) => r['FetchedAt']), ['2026-12-15 12:00:01'], 'saved again');
    assert.equal((await app.call(`/api/sds/item/${app.item}`)).status, 200);
});

test('a saved sheet of year 0001, the first date .NET reads, is used as it is', async (t) => {
    const app = await sdsApp(t);
    assert.equal((await (await app.lookUp('Acetone', { itemId: 0 })).json() as { success: boolean }).success, true);
    app.sql("UPDATE LookupCache SET FetchedAt = '0001-01-01 00:00:00'");
    app.got.length = 0;
    assert.equal((await app.lookUp('Acetone')).status, 200);
    assert.equal(app.got.length, 0, 'not asked');
    assert.deepEqual(app.sheets().map((r) => r['FetchedAt']), ['0001-01-01 00:00:00']);
});

test('a preview writes only the saved answer; a negative itemId is kept in the answer; "." and ".." are never sent', async (t) => {
    const app = await sdsApp(t);
    const body = await (await app.lookUp('Ethanol', { itemId: -5 })).json() as { sheets: Record<string, unknown>[] };
    assert.deepEqual([body.sheets[0]!['id'], body.sheets[0]!['inventoryItemId'], body.sheets[0]!['cid']], [0, -5, '702']);
    assert.deepEqual([app.sheets().length, app.cache().map((r) => r['Query'])], [0, ['ethanol']]);
    app.got.length = 0;
    for (const name of ['.', ' .. '])
        assert.deepEqual(await (await app.lookUp(name)).json(), { success: false, error: `No exact chemical match for "${name.trim()}".`, suggestions: [] });
    assert.deepEqual([app.got.length, app.cache().length], [0, 1]);
    // A name over 128 characters is sent all the same (only the barcodes have that cap)
    await app.lookUp('x'.repeat(200), { itemId: 0 });
    assert.ok(app.got[0]!.includes('x'.repeat(200)));
    // A sheet whose GHS and CAS views gave no data (PubChem answers 404) is attached but not saved
    const toluene = await (await app.lookUp('Toluene')).json() as { sheets: Record<string, unknown>[] };
    assert.deepEqual([toluene.sheets[0]!['cid'], toluene.sheets[0]!['signalWord'], toluene.sheets[0]!['casNumber']], ['1140', null, null]);
    assert.deepEqual(app.cache().map((r) => r['Query']), ['ethanol']);
});

test('one transaction: a fault between the delete and the insert keeps the old sheet; an item gone meanwhile writes nothing', async (t) => {
    let gone = false;
    const app = await sdsApp(t, (path) => {
        if (gone && path.includes('/cids/')) {
            app.sql('DELETE FROM SafetyDataSheets WHERE InventoryItemId = ?', app.item);
            app.sql('DELETE FROM InventoryItems WHERE Id = ?', app.item);
        }
        return undefined;
    });
    oldSheet(app, app.item);
    app.sql("CREATE TRIGGER fault BEFORE INSERT ON SafetyDataSheets BEGIN SELECT RAISE(ABORT, 'fault'); END");
    assert.equal((await app.lookUp('Acetone')).status, 500);
    assert.deepEqual(app.sheets().map((r) => r['ChemicalName']), ['Old Acetone'], 'the delete was rolled back');
    assert.deepEqual(app.cache(), [], 'the saved sheet with it');
    app.sql('DROP TRIGGER fault');
    // The item is deleted while PubChem answers (with its sheet): checked again in the
    // write, 404, nothing written. The item is made again before each language, so both reach the second check.
    gone = true;
    for (const culture of ['en', 'de'] as const) {
        app.sql("INSERT OR IGNORE INTO InventoryItems (Id, Name, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, "
            + "CreatedAt, UpdatedAt, CreatedByUserId, ItemType) VALUES (?, 'Solvent', 1, 0, 0, 0, 0, '2026-01-01', '2026-01-01', 1, 0)", app.item);
        const before = app.got.length;
        assert.deepEqual(await answer(await app.lookUp('Methanol', { culture })), [404, JSON_TYPE, NOT_FOUND[culture]]);
        assert.ok(app.got.length > before, `${culture}: went online, so the 404 is the second check's`);
    }
    assert.deepEqual([app.sheets(), app.cache()], [[], []]);
});

test('the item\'s sheets by Source, the list of all with the item\'s name, the delete', async (t) => {
    const app = await sdsApp(t);
    const other = Number(rows(app.file, "INSERT INTO InventoryItems (Name, Quantity, LocationRequired, MinimumQuantity, IsPublic, IsMetadataMatched, "
        + "CreatedAt, UpdatedAt, CreatedByUserId, ItemType) VALUES ('Äther', 1, 0, 0, 0, 0, '2026-01-01', '2026-01-01', 1, 0) RETURNING Id")[0]!['Id']);
    oldSheet(app, app.item, 'b', '2026-01-03 00:00:00.5');
    app.sql("INSERT INTO SafetyDataSheets (InventoryItemId, Source, ChemicalName, FetchedAt) VALUES (?, 'Manual', 'a', '2026-01-02 00:00:00')", app.item);
    oldSheet(app, other, 'c', '2026-01-04 00:00:00');
    // A sheet of an item deleted without the cascade (Node's connections keep foreign keys off)
    const loose = openDb(app.file);
    loose.prepare("INSERT INTO SafetyDataSheets (InventoryItemId, Source, ChemicalName, FetchedAt) VALUES (999, 'pubchem', 'd', '2026-01-01 00:00:00')").run();
    loose.close();
    const item = await (await app.call(`/api/sds/item/${app.item}`, { roles: 'Staff' })).json() as Record<string, unknown>[];
    assert.deepEqual(item.map((s) => [s['source'], s['chemicalName']]), [['Manual', 'a'], ['PubChem', 'b']], 'by Source, binary');
    assert.deepEqual(Object.keys(item[0]!), KEYS);
    assert.equal(item[1]!['fetchedAt'], '2026-01-03T00:00:00.500Z');
    assert.deepEqual(await (await app.call('/api/sds/item/12345')).json(), []);
    for (const [culture, deleted] of [['en', '(deleted item)'], ['de', '(gelöschter Artikel)']] as const) {
        const all = await (await app.call('/api/sds', { culture, roles: 'Manager' })).json() as Record<string, unknown>[];
        assert.deepEqual(all.map((s) => [s['chemicalName'], s['itemName']]), [['c', 'Äther'], ['b', 'Solvent'], ['a', 'Solvent'], ['d', deleted]]);
        assert.deepEqual(Object.keys(all[0]!), [...KEYS.slice(0, 2), 'itemName', ...KEYS.slice(2)]);
    }
    assert.deepEqual(await answer(await app.call('/api/sds/1/delete', { method: 'POST', type: null })), [200, JSON_TYPE, '{"success":true}']);
    assert.deepEqual(await answer(await app.call('/api/sds/1/delete', { method: 'POST', type: null })), [200, JSON_TYPE, '{"success":true}'], 'always');
    assert.deepEqual(app.sheets().map((r) => r['ChemicalName']), ['a', 'c', 'd']);
    assert.deepEqual(await answer(await app.call('/api/sds/x/delete', { method: 'POST', type: null })), [404, null, '']);
});

test('the delete also deletes the saved answer of the sheet\'s name, so the next lookup asks PubChem again', async (t) => {
    const app = await sdsApp(t);
    const sheetId = async (name: string) => ((await (await app.lookUp(name)).json()) as { sheets: { id: number }[] }).sheets[0]!.id;
    await sheetId('Ethanol');
    const id = await sheetId(' Acetone ');
    assert.deepEqual(app.cache().map((r) => r['Query']), ['acetone', 'ethanol']);
    assert.deepEqual(await answer(await app.call(`/api/sds/${id}/delete`, { method: 'POST', type: null })), [200, JSON_TYPE, '{"success":true}']);
    assert.deepEqual([app.sheets().length, app.cache().map((r) => r['Query'])], [0, ['ethanol']], 'only its own name');
    app.got.length = 0;
    await sheetId('Acetone');
    assert.equal(app.got.length, 3, 'the name, GHS and CAS asked again');
    // A broken cache does not fail the delete
    app.sql('DROP TABLE LookupCache');
    const again = Number(app.sheets()[0]!['Id']);
    assert.deepEqual(await answer(await app.call(`/api/sds/${again}/delete`, { method: 'POST', type: null })), [200, JSON_TYPE, '{"success":true}']);
    assert.equal(app.sheets().length, 0);
});

test('a saved answer that cannot be read or written fails no lookup; a write that waits too long ends within the deadline of the lookup', LIMIT, async (t) => {
    // The answer of a name takes 4 s of the lookups' clock, which stands otherwise: 8 of the 12 s are left for the write
    const clock = testClock();
    const deadlines = writeDeadlines();
    const app = await sdsApp(t, async (path) => (path.includes('/cids/') && await clock.advance(4 * SECOND), undefined), { clock, wrap: deadlines.wrap });
    app.sql('DROP TABLE LookupCache');
    assert.equal((await (await app.lookUp('Acetone')).json() as { success: boolean }).success, true, 'attached without the cache');
    assert.equal((await (await app.lookUp('Ethanol', { itemId: 0 })).json() as { success: boolean }).success, true, 'a preview too');
    assert.equal(app.sheets().length, 1);
    // The barcode lookup shares the cache log: the same broken table is no second line
    assert.equal((await app.call('/api/barcode-lookup?barcode=4000000000024', { method: 'POST', type: null })).status, 200);
    assert.equal(app.lines.filter((l) => l.fields['event'] === 'lookup-cache-error').length, 1, 'one line until it works again');
    app.sql('CREATE TABLE LookupCache (Service TEXT NOT NULL, Query TEXT NOT NULL, Version INTEGER NOT NULL, Outcome TEXT NOT NULL, Result TEXT NULL, '
        + 'FetchedAt TEXT NOT NULL, ExpiresAt TEXT NOT NULL, PRIMARY KEY (Service, Query))');
    // Another connection holds the write lock past the write's deadline (what is left of the lookup's, not the
    // 12 s of a plain write): the preview answers all the same, an attach fails and the item keeps its sheet
    const lock = openDb(app.file);
    lock.prepare('BEGIN IMMEDIATE').run();
    t.after(() => {
        if (lock.isTransaction) lock.prepare('ROLLBACK').run();
        lock.close();
    });
    const sheets = app.sheets();
    deadlines.given.length = 0;
    const timed = async (name: string, itemId: number): Promise<[Response, number]> => {
        const t0 = performance.now();
        const res = await app.lookUp(name, { itemId });
        return [res, performance.now() - t0];
    };
    const [preview, previewMs] = await timed('Benzene', 0);
    assert.equal((await preview.json() as { success: boolean }).success, true);
    const [attached, attachMs] = await timed('Toluene', app.item);
    assert.equal(attached.status, 500);
    assert.deepEqual(deadlines.given, [8 * SECOND, 8 * SECOND], 'the deadline of each write');
    for (const ms of [previewMs, attachMs]) assert.ok(ms >= 8 * SECOND, `waited ${ms} ms`);
    lock.prepare('ROLLBACK').run();
    assert.deepEqual([app.cache(), app.sheets()], [[], sheets]);
});
