// The saved lookups (src/modules/lookup/cache.ts, #65 step 7f, brief 9.7): the misses of the barcode sources for a
// day, read before the down state and the network; what is never saved; Version; the limits of the prune; a broken
// cache that fails no request; the Clear button; and the rows the explorer's refresh and delete change.
import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { dbAccess } from '../src/lib/db-access.ts';
import { CacheLog, MAX_RESULT_BYTES, pruneCache, schedulePrune, writeCache } from '../src/modules/lookup/cache.ts';
import { FOOD, lookupApp, UPC } from './lookup-helpers.ts';
import { DAY, NOW, rows, setting, sql, stepDb } from './step7-helpers.ts';

const cache = (file: string) => rows(file, 'SELECT Service, Query, Version, Outcome, Result, FetchedAt, ExpiresAt FROM LookupCache ORDER BY Service, Query');
const AT = '2026-12-15 12:00:00';
const NEXT_DAY = '2026-12-16 12:00:00';
const miss = (Service: string, Query: string) => ({ Service, Query, Version: 1, Outcome: 'miss', Result: null, FetchedAt: AT, ExpiresAt: NEXT_DAY });

test('the misses of the sources that answered are saved for a day and answer before the network', async (t) => {
    const app = await lookupApp(t, { upcitemdb: () => [200, { items: [] }], openfoodfacts: () => [404, {}] });
    assert.deepEqual(await (await app.lookUp('9780000000002')).json(), []);
    // Open Library answered 404 as well (no reply): all three saved
    assert.deepEqual(cache(app.file), [miss('openfoodfacts', '9780000000002'), miss('openlibrary', '9780000000002'), miss('upcitemdb', '9780000000002')]);
    app.got.length = 0;
    await app.lookUp('9780000000002');
    assert.deepEqual(app.got, [], 'answered from the saved misses');
    app.time.add(DAY - 1);
    await app.lookUp('9780000000002');
    assert.deepEqual(app.got, []);
    app.time.add(1);
    await app.lookUp('9780000000002');
    assert.equal(app.got.length, 3, 'expired: asked again');
    assert.equal(cache(app.file)[0]!['FetchedAt'], NEXT_DAY, 'saved again');
});

test('a found product is a ProductMetadata row, not a saved lookup; a refresh deletes the miss its source had', async (t) => {
    let found = false;
    const app = await lookupApp(t, { upcitemdb: () => (found ? [200, UPC('Torch')] : [200, { items: [] }]), openfoodfacts: () => [200, FOOD()] });
    await app.lookUp('4000000000024');
    assert.deepEqual(cache(app.file), [miss('upcitemdb', '4000000000024')]);
    assert.equal(rows(app.file, 'SELECT * FROM ProductMetadata').length, 1);
    // The refresh of the stored row asks its own source past the cache
    sql(app.file, "INSERT INTO ProductMetadata (Barcode, Source, Name, FetchedAt) VALUES ('4000000000024', 'upcitemdb', 'Old', '2026-01-01 00:00:00')");
    found = true;
    assert.equal(((await (await app.call('/api/metadata/2/refresh', { method: 'POST', type: null })).json()) as { success: boolean }).success, true);
    assert.deepEqual(cache(app.file), []);
    // A refresh that finds nothing saves the miss again; a delete of the row deletes it
    found = false;
    app.time.add(1000);
    assert.deepEqual(await (await app.call('/api/metadata/2/refresh', { method: 'POST', type: null })).json(),
        { success: false, error: 'No data returned from the source.' });
    assert.equal(cache(app.file).length, 1);
    await app.call('/api/metadata/2/delete', { method: 'POST', type: null });
    assert.deepEqual(cache(app.file), []);
});

test('never saved: a failure, 429, 5xx, an unreadable answer, a source dropped for a wrong type', async (t) => {
    const app = await lookupApp(t, { upcitemdb: (b) => (b.endsWith('1') ? [429, {}] : b.endsWith('2') ? [503, {}] : [200, UPC(5)]),
        openfoodfacts: () => [200, 'not json'] });
    for (const b of ['4000000000011', '4000000000012', '4000000000013']) await app.lookUp(b);
    assert.deepEqual(cache(app.file), []);
    // A source that cannot be reached
    const down = await lookupApp(t, {});
    const closed = { origin: 'http://127.0.0.1:9', domain: 'x.invalid' };
    Object.assign(down.services, { upcitemdb: closed, openfoodfacts: closed });
    await down.lookUp('4000000000024');
    assert.deepEqual(cache(down.file), []);
});

test('a saved row of another Version, an expired one or one of a switched-off service is not read', async (t) => {
    const app = await lookupApp(t, {});
    sql(app.file, "INSERT INTO LookupCache VALUES ('upcitemdb', '4000000000024', 2, 'miss', NULL, ?, ?), "
        + "('openfoodfacts', '4000000000024', 1, 'miss', NULL, '2026-12-14 12:00:00', ?)", AT, NEXT_DAY, AT);
    await app.lookUp('4000000000024');
    assert.deepEqual(app.got.map((g) => g.split(' ')[0]).sort(), ['openfoodfacts', 'upcitemdb']);
    assert.deepEqual(cache(app.file), [miss('openfoodfacts', '4000000000024'), miss('upcitemdb', '4000000000024')]);
    setting(app.file, 'privacy.lookup.upcitemdb', 'false');
    app.got.length = 0;
    await app.lookUp('4000000000024');
    assert.equal(app.got.length, 0);
    // A FetchedAt or an ExpiresAt that is no EF date (a text compares above every date): absent, asked, saved again
    setting(app.file, 'privacy.lookup.upcitemdb', null);
    sql(app.file, "INSERT INTO LookupCache VALUES ('upcitemdb', '4000000000031', 1, 'miss', NULL, 'garbage', ?), "
        + "('openfoodfacts', '4000000000031', 1, 'miss', NULL, ?, 'zzz')", NEXT_DAY, AT);
    await app.lookUp('4000000000031');
    assert.deepEqual(app.got.map((g) => g.split(' ')[0]).sort(), ['openfoodfacts', 'upcitemdb']);
    assert.deepEqual(cache(app.file).filter((r) => r['Query'] === '4000000000031'), [miss('openfoodfacts', '4000000000031'), miss('upcitemdb', '4000000000031')]);
});

test('the prune: expired rows and other Versions, then the oldest until 5,000 rows and 16 MiB hold', (t) => {
    const file = stepDb(t, 'lookup');
    const db = new DatabaseSync(file);
    t.after(() => db.close());
    const add = (query: string, fetched: string, expires: string, version = 1, result: string | null = null) =>
        db.prepare('INSERT INTO LookupCache VALUES (?, ?, ?, ?, ?, ?, ?)').run('pubchem', query, version, 'found', result, fetched, expires);
    add('expired', '2026-12-01 00:00:00', '2026-12-15 11:59:59');
    add('version', '2026-12-15 00:00:00', '2026-12-20 00:00:00', 2);
    for (let i = 0; i < 6; i++) add(`k${i}`, `2026-12-15 0${i}:00:00`, '2026-12-20 00:00:00', 1, 'x'.repeat(100));
    const now = new Date(NOW);
    assert.equal(pruneCache(db, now, { rows: 4, bytes: 1_000_000 }), 4);
    assert.deepEqual(db.prepare('SELECT Query FROM LookupCache ORDER BY Query').all().map((r) => r['Query']), ['k2', 'k3', 'k4', 'k5']);
    assert.equal(pruneCache(db, now, { rows: 10, bytes: 250 }), 2, 'the bytes: the newest two fit');
    assert.deepEqual(db.prepare('SELECT Query FROM LookupCache ORDER BY Query').all().map((r) => r['Query']), ['k4', 'k5']);
    assert.equal(pruneCache(db, now), 0);
    // The bytes count the Query too (a chemical name has no length limit): a newer 300-byte key with no Result leaves no room
    add('n'.repeat(300), '2026-12-15 09:00:00', '2026-12-20 00:00:00');
    assert.equal(pruneCache(db, now, { rows: 10, bytes: 310 }), 2);
    assert.deepEqual(db.prepare('SELECT length(Query) AS n FROM LookupCache').all().map((r) => r['n']), [300]);
});

test('the prune runs on its timer: first after firstMs, then every everyMs; a line each time it deleted rows', async (t) => {
    const file = stepDb(t, 'lookup');
    const add = (query: string, expires = '2026-12-15 11:59:59') =>
        sql(file, "INSERT INTO LookupCache VALUES ('pubchem', ?, 1, 'miss', NULL, '2026-12-01 00:00:00', ?)", query, expires);
    add('a');
    add('b');
    add('kept', NEXT_DAY);
    const lines: Record<string, unknown>[] = [];
    const stop = schedulePrune(dbAccess(file), (_level, _msg, fields = {}) => void lines.push(fields), { firstMs: 20, everyMs: 50 }, () => NOW);
    t.after(stop);
    const pruned = async (n: number): Promise<unknown[]> => {
        for (let i = 0; i < 200 && lines.length < n; i++) await sleep(10);
        return lines.map((l) => [l['event'], l['deleted']]);
    };
    const left = () => rows(file, 'SELECT Query FROM LookupCache ORDER BY Query').map((r) => r['Query']);
    assert.deepEqual(await pruned(1), [['lookup-cache-pruned', 2]]);
    assert.deepEqual(left(), ['kept']);
    // The interval goes on: each new expired row goes on the next run
    for (const [n, query] of [[2, 'c'], [3, 'd']] as const) {
        add(query);
        assert.equal((await pruned(n)).length, n, `run ${n}`);
        assert.deepEqual(left(), ['kept']);
    }
    assert.deepEqual(lines.map((l) => l['deleted']), [2, 1, 1]);
    // Stopped: no further run
    stop();
    add('e');
    await sleep(150);
    assert.deepEqual(left(), ['e', 'kept']);
});

test('a result over 16 KiB is not saved; the rest of the write goes on', (t) => {
    const file = stepDb(t, 'lookup');
    const db = new DatabaseSync(file);
    t.after(() => db.close());
    const log = new CacheLog(() => {});
    db.prepare('BEGIN IMMEDIATE').run();
    writeCache(db, [
        { service: 'pubchem', query: 'big', outcome: 'found', result: { text: 'x'.repeat(MAX_RESULT_BYTES) }, days: 30 },
        { service: 'pubchem', query: 'small', outcome: 'found', result: { text: 'ä' }, days: 30 },
    ], new Date(NOW), log);
    db.prepare('COMMIT').run();
    assert.deepEqual(db.prepare('SELECT Query, Result, ExpiresAt FROM LookupCache').all().map((r) => ({ ...r })),
        [{ Query: 'small', Result: '{"text":"ä"}', ExpiresAt: '2027-01-14 12:00:00' }]);
});

test('a broken cache fails no request: the lookup goes on without it, one warn line', async (t) => {
    const app = await lookupApp(t, { upcitemdb: () => [200, UPC()] });
    sql(app.file, 'DROP TABLE LookupCache');
    assert.deepEqual((await (await app.lookUp('4000000000024')).json() as { source: string }[]).map((r) => r.source), ['upcitemdb']);
    assert.equal((await app.lookUp('4000000000031')).status, 200);
    assert.equal((await app.call('/api/metadata/1/delete', { method: 'POST', type: null })).status, 200);
    assert.equal(app.lines.filter((l) => l.fields['event'] === 'lookup-cache-error').length, 1);
    assert.ok(!JSON.stringify(app.lines).includes('4000000000'));
    assert.equal(rows(app.file, 'SELECT * FROM ProductMetadata').length, 1, 'both saved, the first deleted');
});

test('reads work, writes fail (a full disk): one warn line, not one a lookup; a write that works ends it', async (t) => {
    const app = await lookupApp(t, { upcitemdb: () => [200, UPC()] });
    sql(app.file, "CREATE TRIGGER full BEFORE INSERT ON LookupCache BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
    const errors = () => app.lines.filter((l) => l.fields['event'] === 'lookup-cache-error');
    for (const barcode of ['4000000000024', '4000000000031', '4000000000048']) assert.equal((await app.lookUp(barcode)).status, 200);
    assert.deepEqual(errors().map((l) => l.fields['what']), ['write']);
    assert.equal(rows(app.file, 'SELECT * FROM ProductMetadata').length, 3, 'the products saved all the same');
    sql(app.file, 'DROP TRIGGER full');
    await app.lookUp('4000000000055');
    sql(app.file, "CREATE TRIGGER full BEFORE INSERT ON LookupCache BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
    await app.lookUp('4000000000062');
    assert.equal(errors().length, 2, 'a new broken period, a new line');
});

test('Clear: every saved lookup deleted, the number answered', async (t) => {
    const app = await lookupApp(t, {});
    await app.lookUp('4000000000024');
    await app.lookUp('4000000000031');
    const res = await app.call('/api/lookup/cache/clear', { method: 'POST', body: {} });
    assert.deepEqual(await res.json(), { success: true, removed: 4 });
    assert.deepEqual(cache(app.file), []);
    assert.deepEqual(await (await app.call('/api/lookup/cache/clear', { method: 'POST', type: null })).json(), { success: true, removed: 0 });
    // The safety data sheets have a route of their own for the same, each with its own module: either works without the other
    await app.lookUp('4000000000024');
    for (const [on, off] of [['lookup', 'sds'], ['sds', 'lookup']] as const) {
        setting(app.file, `module.${on}.enabled`, 'true');
        setting(app.file, `module.${off}.enabled`, 'false');
        const clear = (module: string): Promise<Response> => app.call(`/api/${module}/cache/clear`, { method: 'POST', body: {} });
        sql(app.file, "INSERT OR REPLACE INTO LookupCache VALUES ('pubchem', 'x', 1, 'miss', NULL, '2026-12-15 12:00:00', '2026-12-16 12:00:00')");
        const before = cache(app.file).length;
        assert.equal((await clear(off)).status, 404, off);
        assert.equal(cache(app.file).length, before, off);
        assert.deepEqual(await (await clear(on)).json(), { success: true, removed: before }, on);
        assert.deepEqual(cache(app.file), [], on);
    }
});
