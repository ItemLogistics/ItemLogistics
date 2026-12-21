// The barcode lookup in Node (src/modules/lookup, #65 step 7f): each source read as BarcodeMetadataFetcher read it
// (taken whole or dropped whole), the image filter, the barcodes never sent, the order of the answer, one lookup for
// lookups of one barcode at the same time, the switches, the down state and slots of lib/outbound/get.ts as the
// lookups meet them, and the answer when every source asked failed to connect (#65 step 8e, owner decision O3).
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import test from 'node:test';
import { DOWN_S } from '../src/lib/outbound/get.ts';
import { asks, publicImage, readAnswer, sendable } from '../src/modules/lookup/sources.ts';
import { BARCODE_UA, BOOK, FIELDS, FOOD, lookupApp, SECOND, UPC, type Reply } from './lookup-helpers.ts';
import { rows, setting, sql } from './step7-helpers.ts';

const ISBN = '9780000000002';
const NO_CONNECTION = { success: false, error: 'Lookup failed: no connection.' };
const NO_CONNECTION_DE = { success: false, error: 'Suche fehlgeschlagen: keine Verbindung.' };
// The parse of get.ts with its reviver, as the sources get it
const read = async (service: 'openlibrary' | 'upcitemdb' | 'openfoodfacts', json: string, barcode = ISBN) => {
    const t = { after: (fn: () => Promise<void> | void) => void after.push(fn) };
    const after: (() => Promise<void> | void)[] = [];
    const app = await lookupApp(t, { [service]: () => [200, json] as const });
    try {
        await app.lookUp(barcode);
        return rows(app.file, 'SELECT Source, Name, Description, ImageUrl, Brand, Category, Size, Weight FROM ProductMetadata');
    } finally {
        for (const fn of after.reverse()) await fn();
    }
};

test('each source is read as before: Open Library, UPC Item DB and Open Food Facts', async (t) => {
    const app = await lookupApp(t, { openlibrary: (b) => [200, BOOK(b)], upcitemdb: () => [200, UPC()], openfoodfacts: () => [200, FOOD()] });
    const res = await app.lookUp(` ${ISBN}\t`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), [
        { id: 1, source: 'openlibrary', name: 'The Contract Handbook', description: 'How to record what a server does.',
            imageUrl: 'https://covers.openlibrary.org/b/id/1-L.jpg', brand: 'Example Press', category: 'Software testing', size: '312 pages',
            weight: '1.2 pounds' },
        { id: 2, source: 'upcitemdb', name: 'Example Hand Torch', description: 'A small torch.', imageUrl: 'https://images.example.com/torch-1.jpg',
            brand: 'Example Tools', category: 'Hardware > Tools', size: '', weight: '0.3 lb' },
        { id: 3, source: 'openfoodfacts', name: 'Example Cocoa Bar', description: 'Sugar, cocoa butter', imageUrl: 'https://images.openfoodfacts.org/front.jpg',
            brand: 'Example Foods', category: 'snacks', size: '100 g', weight: null },
    ]);
    assert.deepEqual(app.got.sort(), [`openfoodfacts /api/v2/product/${ISBN}${FIELDS}`, `openlibrary /api/books?bibkeys=ISBN:${ISBN}&format=json&jscmd=data`,
        `upcitemdb /prod/trial/lookup?upc=${ISBN}`]);
    assert.deepEqual(new Set(app.agents), new Set([BARCODE_UA]));
    assert.deepEqual(rows(app.file, 'SELECT Barcode, Source FROM ProductMetadata ORDER BY Id').map((r) => `${r['Barcode']} ${r['Source']}`),
        [`${ISBN} openlibrary`, `${ISBN} upcitemdb`, `${ISBN} openfoodfacts`]);
    // Stored now: answered from the database, ordered by Source, nothing asked
    app.got.length = 0;
    assert.deepEqual((await (await app.lookUp(ISBN)).json() as { source: string }[]).map((r) => r.source), ['openfoodfacts', 'openlibrary', 'upcitemdb']);
    assert.deepEqual(app.got, []);
});

test('the answer keeps the order of the sources, whichever answers first; Open Library only for 978 and 979', async (t) => {
    const app = await lookupApp(t, {
        openlibrary: async (b) => (await sleep(150), [200, BOOK(b)]), upcitemdb: async () => (await sleep(50), [200, UPC()]),
        openfoodfacts: () => [200, FOOD()],
    });
    assert.deepEqual((await (await app.lookUp('9790000000001')).json() as { source: string }[]).map((r) => r.source), ['openlibrary', 'upcitemdb', 'openfoodfacts']);
    app.got.length = 0;
    assert.deepEqual((await (await app.lookUp('4000000000024')).json() as { source: string }[]).map((r) => r.source), ['upcitemdb', 'openfoodfacts']);
    assert.deepEqual(app.got.map((g) => g.split(' ')[0]).sort(), ['openfoodfacts', 'upcitemdb']);
    assert.equal(asks('openlibrary', '978'), true);
    assert.equal(asks('openlibrary', '4978'), false);
});

test('a wrong type anywhere drops the whole source; a blank name is no product', async () => {
    const book = (patch: Record<string, unknown>) => JSON.stringify({ [`ISBN:${ISBN}`]: { ...BOOK(ISBN)[`ISBN:${ISBN}`], ...patch } });
    assert.equal((await read('openlibrary', book({ number_of_pages: 312.0 }).replace('312', '312.0'))).length, 0, '312.0');
    assert.equal((await read('openlibrary', book({ number_of_pages: 2 ** 31 }))).length, 0, 'over int32');
    assert.equal((await read('openlibrary', book({ number_of_pages: 1e2 }).replace(':100', ':1e2'))).length, 0, 'exponent');
    assert.equal((await read('openlibrary', book({ number_of_pages: -0 }).replace(':0', ':-0')))[0]!['Size'], '0 pages');
    assert.equal((await read('openlibrary', book({ number_of_pages: '312' })))[0]!['Size'], null, 'a string is no number: no size');
    assert.equal((await read('openlibrary', book({ description: 5 }))).length, 0, 'description a number');
    assert.equal((await read('openlibrary', book({ description: 'plain' })))[0]!['Description'], 'plain');
    assert.equal((await read('openlibrary', book({ description: {} })))[0]!['Description'], null);
    assert.equal((await read('openlibrary', book({ cover: { medium: 'https://covers.example.org/m.jpg' } })))[0]!['ImageUrl'], 'https://covers.example.org/m.jpg');
    assert.equal((await read('openlibrary', book({ cover: { large: null, medium: 'https://covers.example.org/m.jpg' } })))[0]!['ImageUrl'], null);
    assert.equal((await read('openlibrary', book({ publishers: [{}] })))[0]!['Brand'], null);
    assert.equal((await read('openlibrary', book({ publishers: ['Example'] }))).length, 0, 'publisher not an object');
    assert.equal((await read('openlibrary', book({ subjects: {} }))).length, 0, 'subjects not an array');
    assert.equal((await read('openlibrary', book({ title: ' 　' }))).length, 0, 'blank title');
    assert.equal((await read('openlibrary', book({ title: 'A\\ud800' }).replace('A\\\\ud800', 'A\\ud800'))).length, 0, 'lone surrogate');
    assert.equal((await read('openlibrary', '[1]')).length, 0, 'root not an object');
    assert.equal((await read('openlibrary', 'not json')).length, 0, 'no JSON');
    assert.equal((await read('upcitemdb', JSON.stringify(UPC(12345)))).length, 0, 'title a number');
    assert.equal((await read('upcitemdb', JSON.stringify({ items: [{ title: 'T', images: [1] }] }))).length, 0, 'image a number');
    assert.equal((await read('upcitemdb', JSON.stringify({ items: {} }))).length, 0, 'items not an array');
    assert.equal((await read('upcitemdb', JSON.stringify({ items: [] }))).length, 0);
    assert.equal((await read('upcitemdb', JSON.stringify({ items: ['x'] }))).length, 0, 'item not an object');
    assert.equal((await read('openfoodfacts', JSON.stringify({ ...FOOD(), status: '1' }))).length, 0, 'status a string');
    assert.equal((await read('openfoodfacts', JSON.stringify({ ...FOOD(), status: 1 }).replace('"status":1', '"status":1.0'))).length, 0);
    assert.equal((await read('openfoodfacts', JSON.stringify({ ...FOOD(), status: 0 }))).length, 0);
    const tags = (list: unknown) => JSON.stringify({ status: 1, product: { product_name: 'P', categories_tags: list } });
    assert.equal((await read('openfoodfacts', tags(['EN:Snacks,en:x'])))[0]!['Category'], 'Snacks,x', 'every en: ignoring case');
    assert.equal((await read('openfoodfacts', tags([null])))[0]!['Category'], null);
    assert.equal((await read('openfoodfacts', tags([3]))).length, 0);
    // JsonDocument's depth: 64 levels pass, 65 fail
    const nest = (n: number) => `${'['.repeat(n - 1)}${']'.repeat(n - 1)}`;
    assert.ok(readAnswer('upcitemdb', JSON.parse(`{"items":[{"title":"T","x":${nest(62)}}]}`), ISBN) !== null);
    assert.throws(() => readAnswer('upcitemdb', JSON.parse(`{"items":[{"title":"T","x":${nest(63)}}]}`), ISBN));
});

test('image addresses: only http and https with a public-looking DNS name', () => {
    for (const ok of ['https://images.example.com/a.jpg', 'http://a.b/x', 'https://covers.openlibrary.org./b.jpg', 'https://shop.box/a.png'])
        assert.equal(publicImage(ok), ok, ok);
    for (const no of ['http://192.168.1.1/x.jpg', 'http://[::1]/x', 'http://0x7f.1/x', 'https://router/x', 'http://localhost/x',
        'http://printer.local/x', 'http://nas.lan/x', 'http://a.internal/x', 'http://box.home.arpa/x', 'http://pc.localdomain/x',
        'http://app.localhost/x', 'http://fritz.box/x', 'http://NAS.Fritz.Box/x', 'http://speedport.ip/x', 'http://pc.home/x',
        'http://wiki.corp/x', 'http://hr.intranet/x', 'http://git.private/x', 'ftp://files.example.com/x', 'javascript:alert(1)',
        '/relative.jpg', 'not a url', 'http://10.0.0.1:8080/x'])
        assert.equal(publicImage(no), null, no);
    assert.equal(publicImage(null), null);
});

test('a barcode is escaped; ".", ".." and one over 128 characters are never sent and answer []', async (t) => {
    const app = await lookupApp(t, {});
    await app.lookUp('40/../a?b&c=d#e');
    assert.ok(app.got.includes('upcitemdb /prod/trial/lookup?upc=40%2F..%2Fa%3Fb%26c%3Dd%23e'), app.got.join('\n'));
    app.got.length = 0;
    for (const barcode of ['.', '..', 'x'.repeat(129)]) {
        assert.deepEqual(await (await app.lookUp(barcode)).json(), [], barcode);
        assert.equal(sendable(barcode), false);
    }
    assert.deepEqual(app.got, []);
    assert.equal(sendable('x'.repeat(128)), true);
    assert.deepEqual(rows(app.file, "SELECT * FROM LookupCache WHERE Query IN ('.', '..')"), []);
});

test('lookups of one barcode at the same time ask each source once and save its products once', async (t) => {
    const app = await lookupApp(t, { upcitemdb: async () => (await sleep(100), [200, UPC()]) });
    const answers = await Promise.all([app.lookUp('4000000000024'), app.lookUp('4000000000024'), app.lookUp(' 4000000000024')]);
    const bodies = await Promise.all(answers.map((r) => r.json()));
    assert.deepEqual(bodies[1], bodies[0]);
    assert.deepEqual(bodies[2], bodies[0]);
    assert.equal(app.got.filter((g) => g.startsWith('upcitemdb')).length, 1);
    assert.equal(rows(app.file, 'SELECT * FROM ProductMetadata').length, 1);
});

test('a switched-off source is never asked; with all three off the answer is [] without a request', async (t) => {
    const app = await lookupApp(t, { upcitemdb: () => [200, UPC()], openfoodfacts: () => [200, FOOD()] });
    setting(app.file, 'privacy.lookup.upcitemdb', 'false');
    assert.deepEqual((await (await app.lookUp('4000000000024')).json() as { source: string }[]).map((r) => r.source), ['openfoodfacts']);
    assert.deepEqual(app.got.map((g) => g.split(' ')[0]), ['openfoodfacts']);
    for (const s of ['openlibrary', 'openfoodfacts']) setting(app.file, `privacy.lookup.${s}`, 'false');
    app.got.length = 0;
    assert.deepEqual(await (await app.lookUp(ISBN)).json(), []);
    assert.deepEqual(app.got, []);
    // Anything but "false" is on
    setting(app.file, 'privacy.lookup.upcitemdb', 'False');
    assert.equal((await (await app.lookUp('4000000000031')).json() as unknown[]).length, 1);
});

test('a source that hangs: the others answer by the budget\'s end, and stay up; twice in a row marks it down', async (t) => {
    const app = await lookupApp(t, { upcitemdb: () => [200, UPC()], openfoodfacts: () => 'hang' }, SECOND);
    const started = performance.now();
    assert.deepEqual((await (await app.lookUp('4000000000024')).json() as { source: string }[]).map((r) => r.source), ['upcitemdb']);
    const ms = performance.now() - started;
    assert.ok(ms >= 10 * SECOND - 20 && ms < 10 * SECOND + 500, `${ms} ms`);
    assert.equal(app.lookups.isDown('upcitemdb'), false);
    assert.equal(app.lookups.isDown('openfoodfacts'), false, 'one timeout is one strike');
    // The slots the budget ended stay held for LOOKUP_HOLD_S; the next lookups find a free one (3 in all)
    await app.lookUp('4000000000031');
    assert.equal(app.lookups.isDown('openfoodfacts'), true);
    assert.equal(app.lines.filter((l) => l.fields['event'] === 'lookup-down').length, 1);
    app.got.length = 0;
    await app.lookUp('4000000000048');
    assert.deepEqual(app.got.map((g) => g.split(' ')[0]), ['upcitemdb'], 'a down service is not asked');
    // No barcode in a log line
    assert.ok(!JSON.stringify(app.lines).includes('40000000000'));
});

test('a refresh probes a service that is down, one at a time; the second answers at once', async (t) => {
    let hang = true;
    const app = await lookupApp(t, { upcitemdb: async (): Promise<Reply> => (hang ? 'hang' : (await sleep(200), [200, UPC('New')])) }, SECOND);
    for (const b of ['4000000000017', '4000000000024']) {
        await app.lookUp(b);
    }
    assert.equal(app.lookups.isDown('upcitemdb'), true);
    sql(app.file, "INSERT INTO ProductMetadata (Barcode, Source, Name, FetchedAt) VALUES ('4000000000055', 'upcitemdb', 'Old', '2026-01-01 00:00:00'), "
        + "('4000000000062', 'UpcItemDb', 'Old', '2026-01-01 00:00:00')");
    hang = false;
    app.got.length = 0;
    const refresh = (id: number) => app.call(`/api/metadata/${id}/refresh`, { method: 'POST', type: null });
    const [first, second] = await Promise.all([refresh(1), (async () => (await sleep(20), refresh(2)))()]);
    assert.deepEqual(await second.json(), { success: false, error: 'Lookup failed: no connection.' });
    assert.equal(((await first.json()) as { success: boolean }).success, true);
    assert.equal(app.got.length, 1, 'one probe');
    assert.equal(app.lookups.isDown('upcitemdb'), false, 'an answer brings it up');
    assert.equal(((await (await refresh(2)).json()) as { item: { name: string } }).item.name, 'New');
});

test('repeated refreshes while a service hangs hold at most one call of it; the rest answer at once', async (t) => {
    const app = await lookupApp(t, { upcitemdb: () => 'hang' }, SECOND);
    // Two lookups mark it down (two timeouts in a row); their calls keep their slots for LOOKUP_HOLD_S
    await app.lookUp('4000000000017');
    await app.lookUp('4000000000024');
    assert.equal(app.lookups.isDown('upcitemdb'), true);
    for (let i = 0; i < 5; i++)
        sql(app.file, "INSERT INTO ProductMetadata (Barcode, Source, Name, FetchedAt) VALUES (?, 'upcitemdb', 'U', '2026-01-01 00:00:00')", `40000000001${i}0`);
    app.got.length = 0;
    const started = performance.now();
    const answers = await Promise.all(Array.from({ length: 5 }, (_, i) =>
        app.call(`/api/metadata/${i + 1}/refresh`, { method: 'POST', type: null }).then((r) => r.json())));
    assert.ok(performance.now() - started < 10 * SECOND + 500);
    assert.deepEqual(new Set(answers.map((a) => JSON.stringify(a))), new Set([JSON.stringify(NO_CONNECTION)]));
    assert.deepEqual(app.got.map((g) => g.split(' ')[0]), ['upcitemdb'], 'one probe');
    assert.equal(app.lookups.isDown('upcitemdb'), true);
    // Refreshes one after another: the probe the budget ended still holds its slot, so each answers at once
    for (let i = 1; i <= 3; i++) {
        const asked = performance.now();
        assert.deepEqual(await (await app.call(`/api/metadata/${i}/refresh`, { method: 'POST', type: null })).json(), NO_CONNECTION);
        assert.ok(performance.now() - asked < 5 * SECOND, `refresh ${i}: ${performance.now() - asked} ms`);
    }
    assert.deepEqual(app.got.map((g) => g.split(' ')[0]), ['upcitemdb'], 'still one probe');
    // The three calls the budget ended still hold every slot: each source asked ends waiting for one, said as no connection
    app.got.length = 0;
    assert.deepEqual(await (await app.lookUp('9780000000002')).json(), NO_CONNECTION);
    assert.deepEqual(app.got, [], 'no slot left for Open Library and Open Food Facts within the hold');
});

test('a refresh that fails keeps a down service down 5 minutes from then; refreshes one after another send one call', async (t) => {
    // 20 ms per second: a budget of 200 ms, the 5 s line at 100 ms, a hold of 1.2 s, 5 minutes of 6 s
    const second = 20;
    const app = await lookupApp(t, { upcitemdb: () => 'hang' }, second);
    await app.lookUp('4000000000017');
    await app.lookUp('4000000000024');
    const downAt = performance.now();
    assert.equal(app.lookups.isDown('upcitemdb'), true);
    for (let i = 0; i < 3; i++)
        sql(app.file, "INSERT INTO ProductMetadata (Barcode, Source, Name, FetchedAt) VALUES (?, 'upcitemdb', 'U', '2026-01-01 00:00:00')", `40000000002${i}0`);
    // Half the window later (the slots of the two lookups free again), refreshes one after another
    await sleep((DOWN_S / 2) * second);
    app.got.length = 0;
    for (let i = 1; i <= 3; i++)
        assert.deepEqual(await (await app.call(`/api/metadata/${i}/refresh`, { method: 'POST', type: null })).json(), NO_CONNECTION, `refresh ${i}`);
    assert.deepEqual(app.got.map((g) => g.split(' ')[0]), ['upcitemdb'], 'one call: the first probe holds its slot');
    await sleep(Math.max(0, downAt + DOWN_S * second + 500 - performance.now()));
    assert.equal(app.lookups.isDown('upcitemdb'), true, 'past the first window: down 5 minutes from the failed probe');
});

test('every source asked refused: the answer says no connection in the visitor\'s language, and nothing is saved', async (t) => {
    const app = await lookupApp(t, {}, 1000, ['openlibrary', 'upcitemdb', 'openfoodfacts']);
    const res = await app.lookUp('4000000000024');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), NO_CONNECTION, 'a UPC: Open Library is not asked, the two asked both failed');
    assert.deepEqual(await (await app.lookUp('4000000000031', 'Staff', 'de')).json(), NO_CONNECTION_DE);
    assert.equal(app.lookups.isDown('upcitemdb') && app.lookups.isDown('openfoodfacts'), true);
    // Port 1 refused the calls (lookup-helpers.ts): nothing listens there
    assert.deepEqual(app.lines.filter((l) => l.fields['event'] === 'lookup-down').map((l) => [l.fields['service'], l.fields['outcome']]).sort(),
        [['openfoodfacts', 'refused'], ['upcitemdb', 'refused']], 'each source down as refused');
    // Two sources down (not called), Open Library refused: the same answer
    assert.deepEqual(await (await app.lookUp(ISBN)).json(), NO_CONNECTION);
    assert.deepEqual(rows(app.file, 'SELECT * FROM LookupCache'), []);
    assert.deepEqual(rows(app.file, 'SELECT * FROM ProductMetadata'), []);
    // A stored product is answered as before, nothing asked
    sql(app.file, "INSERT INTO ProductMetadata (Barcode, Source, Name, FetchedAt) VALUES ('4000000000048', 'upcitemdb', 'Kept', '2026-01-01 00:00:00')");
    assert.deepEqual((await (await app.lookUp('4000000000048')).json() as { name: string }[]).map((r) => r.name), ['Kept']);
    // No source asked: every one switched off, or a barcode none may be sent
    assert.deepEqual(await (await app.lookUp('.')).json(), []);
    for (const s of ['openlibrary', 'upcitemdb', 'openfoodfacts']) setting(app.file, `privacy.lookup.${s}`, 'false');
    assert.deepEqual(await (await app.lookUp('4000000000055')).json(), []);
    assert.deepEqual(app.got, []);
});

test('every source asked timed out within the budget: no connection', async (t) => {
    const app = await lookupApp(t, { upcitemdb: () => 'hang', openfoodfacts: () => 'hang' }, SECOND);
    const started = performance.now();
    assert.deepEqual(await (await app.lookUp('4000000000024')).json(), NO_CONNECTION);
    assert.ok(performance.now() - started < 10 * SECOND + 500);
    assert.deepEqual(rows(app.file, 'SELECT * FROM LookupCache'), []);
});

test('an answer of any source asked keeps today\'s answer: a miss, a 5xx, no JSON, a product', async (t) => {
    const replies: Record<string, Reply> = { '4000000000017': [404, {}], '4000000000024': [503, {}], '4000000000031': [200, 'not json'],
        '4000000000048': [200, UPC()] };
    const app = await lookupApp(t, { upcitemdb: (b) => replies[b]! }, 1000, ['openfoodfacts']);
    for (const barcode of ['4000000000017', '4000000000024', '4000000000031'])
        assert.deepEqual(await (await app.lookUp(barcode)).json(), [], barcode);
    assert.deepEqual((await (await app.lookUp('4000000000048')).json() as { source: string }[]).map((r) => r.source), ['upcitemdb']);
    assert.equal(app.lookups.isDown('openfoodfacts'), true, 'the other source failed each time');
    assert.deepEqual(rows(app.file, 'SELECT Service, Query FROM LookupCache'), [{ Service: 'upcitemdb', Query: '4000000000017' }]);
    // The saved miss: UPC Item DB is not asked again, and its "not found" still holds next to the source that failed
    app.got.length = 0;
    assert.deepEqual(await (await app.lookUp('4000000000017')).json(), []);
    assert.deepEqual(app.got, []);
    // The source with the saved miss switched off: only the failing source is left, so no connection
    setting(app.file, 'privacy.lookup.upcitemdb', 'false');
    assert.deepEqual(await (await app.lookUp('4000000000017')).json(), NO_CONNECTION);
});

test('each source asked has a saved miss: nothing is asked, the answer stays []', async (t) => {
    const app = await lookupApp(t, {});
    assert.deepEqual(await (await app.lookUp('4000000000017')).json(), []);
    app.got.length = 0;
    assert.deepEqual(await (await app.lookUp('4000000000017')).json(), []);
    assert.deepEqual(app.got, []);
});
