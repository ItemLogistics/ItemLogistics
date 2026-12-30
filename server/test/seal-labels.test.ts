// The printed seals (#460): "Next number" (src/stock/seal-number.ts), which is never one that something has, and the labels of the seals on the Barcode
// Sheet with their note (src/modules/seals/note.ts).
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { putSeal } from '../src/stock/seals.ts';
import { removeSerial } from '../src/stock/unit-edit.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { accessTo } from './any-db.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { sealed, seals, type Case, type Seals } from './seal-helpers.ts';
import { rows, sql, stepApp } from './step7-helpers.ts';

const next = (s: Seals, { unit }: Case, number: string | null = null): Promise<string> =>
    s.book((c) => putSeal(c, { unitId: unit, number, next: true, recordId: null })).then((seal) => seal.number);
const cases = (s: Seals, count: number, name = 'Box'): Case[] => Array.from({ length: count }, (_, i) => s.machine(`${name} ${i}`, `${name}-${i}`));

sealed('the next number: 00001 first, then the highest and one more, in small letters too; a typed one that only looks like it does not count', async (s) => {
    const [a, b, c, d, e, f, g, h] = cases(s, 8) as [Case, Case, Case, Case, Case, Case, Case, Case];
    assert.equal(await next(s, a), 'SEAL-00001');
    await s.put(b, 'SEAL-00099');
    await s.put(c, 'seal-00100');
    for (const [box, typed] of [[d, 'SEAL-7x'], [e, 'SEAL-99999999999999999999'], [f, 'SEAL-9007199254740993'], [g, 'XSEAL-00500']] as const) await s.put(box, typed);
    assert.equal(await next(s, h), 'SEAL-00101');
    // Opened or on a removed piece it still counts
    await s.open(Number(rows(s.file, "SELECT Id FROM Seals WHERE Number = 'SEAL-00101'")[0]!['Id']));
    assert.equal(await next(s, h), 'SEAL-00102');
    await s.book((change) => removeSerial(change, h.unit, false));
    assert.equal(await next(s, s.box), 'SEAL-00103');
});

sealed('the next number steps over what is another code, and over nine digits; a number typed higher is counted on from', async (s) => {
    const [a, b, c, d, e] = cases(s, 5) as [Case, Case, Case, Case, Case];
    s.reusable('Drill', 1, 'seal-00001');
    s.machine('Tower', 'SEAL-00002');
    s.client(5, 'Seal-00003', 'Ada', null);
    assert.equal(await next(s, a), 'SEAL-00004');
    s.reusable('Saw', 1, 'SEAL-00005');
    assert.equal(await next(s, b), 'SEAL-00006', 'an SKU that is the next number');
    await s.put(c, 'SEAL-00500');
    assert.equal(await next(s, d), 'SEAL-00501');
    await s.put(e, 'SEAL-999999999');
    assert.deepEqual([await next(s, s.box), await next(s, s.machine('Bag', 'B1'))], ['SEAL-1000000000', 'SEAL-1000000001']);
});

sealed('two at once get two numbers; one that was taken back comes again; a refusal takes none; a typed number wins', async (s) => {
    const boxes = cases(s, 6), numbers = await Promise.all(boxes.map((box) => next(s, box)));
    assert.deepEqual(numbers.toSorted(), [1, 2, 3, 4, 5, 6].map((n) => `SEAL-0000${n}`));
    await s.wrong(Number(rows(s.file, "SELECT Id FROM Seals WHERE Number = 'SEAL-00006'")[0]!['Id']));
    await s.asks(() => next(s, boxes[0]!));
    assert.equal(await next(s, s.box), 'SEAL-00006');
    assert.equal(await next(s, s.part, 'A-1'), 'A-1');
});

// ── The route and the page ──
const KEY = 'seal-labels-'.padEnd(43, 'k');
function fixture(t: TestContext) {
    const s = seals(t), { call } = stepApp(s.file, s.clock.now + 3_600_000), user = Buffer.from(JSON.stringify({ id: 1, username: 'alex', account: '1:2026' })).toString('base64url');
    const put = async (body: object): Promise<[number, any]> => { const res = await call('/api/seals/put', { method: 'POST', body, roles: 'Staff', headers: { [USER_HEADER]: user } }); const text = await res.text(); return [res.status, res.ok ? JSON.parse(text) : text]; };
    const logged: string[] = [], app = createApp(KEY, texts, (level, msg) => logged.push(`${level} ${msg}`), { assets, db: accessTo(s.file), now: () => s.clock.now });
    const page = async (query: string, lang = 'en', roles = 'Admin'): Promise<string> => {
        const res = await app.request(new Request(`http://node/Reports?tab=barcodes${query}`, { headers: { [KEY_HEADER]: KEY, [CULTURE_HEADER]: lang, [ROLES_HEADER]: roles, [SHELL_HEADER]: encodeShell(shell({ user: {}, path: '/Reports', returnUrl: '%2FReports' })) } }));
        assert.deepEqual([res.status, logged], [200, []], query);
        return (await res.text()).replace(/((?:name="__RequestVerificationToken" type="hidden"|id="af-token") value=")[^"]*/g, '$1');
    };
    return { ...s, put: s.put, send: put, page };
}
/** What the cards say: the name, the code, the line of the place and whether it is ticked */
const cards = (page: string): string[][] => [...page.matchAll(/data-name="([^"]*)"\s+data-sku-val="([^"]*)" data-location="([^"]*)" data-pick="([^"]*)"(?: data-size="([^"]*)")?/g)].map((m) => m.slice(1).map((v) => v ?? ''));
const set = (s: Pick<Seals, 'file'>, key: string, value: string): void => {
    sql(s.file, 'DELETE FROM AppSettings WHERE Key = ?', key);
    sql(s.file, "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, '2026-01-01 00:00:00')", key, value);
};

test('put with next: the number the app gave, the same one for the same request, and refused without either', async (t) => {
    const s = fixture(t), body = { requestId: 'one', unitId: s.box.unit, number: null, next: true, recordId: null }, [status, seal] = await s.send(body);
    assert.deepEqual([status, seal.number, seal.state], [200, 'SEAL-00001', 'intact']);
    assert.deepEqual([(await s.send(body))[1].id, rows(s.file, 'SELECT Id FROM Seals').length], [seal.id, 1]);
    for (const none of [{ next: false }, { next: null }, {}]) assert.deepEqual(await s.send({ requestId: 'two', unitId: s.part.unit, number: null, ...none }), [400, 'Enter or scan a seal number.']);
    assert.equal((await s.send({ ...body, requestId: 'three', unitId: s.part.unit, next: 'yes' }))[0], 400);
});

test('the labels: each seal that is on a piece now, by item and serial number, with the note in place of the location', async (t) => {
    const s = fixture(t), other = s.add(s.box.item, 'C0'), gone = s.machine('Bag', 'B1'), opened = s.machine('Drum', 'D1');
    assert.match(await s.page('&show=seals'), /Nothing is sealed at the moment\./);
    await s.put(s.box, 'SEAL-00002');
    await s.put({ unit: other }, 'SEAL-00001');
    await s.put(gone, 'G-1');
    await s.book((c) => removeSerial(c, gone.unit, false));
    await s.open(await s.put(opened, 'O-1'));
    await s.put(s.machine('Ärmel <1>', 'Ä1'), 'x "7"');
    const note = 'When broken, check it. Never re-seal.', page = await s.page(`&show=seals&pick=${s.box.unit}`);
    assert.deepEqual(cards(page), [['Ärmel &lt;1&gt; (S/N Ä1)', 'x &quot;7&quot;', note, '', ''], ['Case (S/N C0)', 'SEAL-00001', note, '', ''], ['Case (S/N C1)', 'SEAL-00002', note, '1', '']]);
    assert.deepEqual([...page.matchAll(/data-item="([^"]*)" data-serial="([^"]*)"/g)].map((m) => m.slice(1)), [['Ärmel &lt;1&gt;', 'Ä1'], ['Case', 'C0'], ['Case', 'C1']], 'the serial number by itself, for the printed label');
    assert.doesNotMatch(await s.page('&show=serials'), /data-(?:item|serial)=/);
    assert.ok(!page.includes('f-bc-location'), 'the note is no location to filter by');
    assert.match(page, /show=seals" class="il-chip" aria-current="true"><i [^>]*><\/i>Seals<\/a>/);
    assert.match(page, /id="print-filter"[^>]*data-unit="seals"/);
    const german = await s.page('&show=seals', 'de', 'Viewer');
    assert.deepEqual([cards(german)[0]![2], german.includes('Name oder Siegelnummer suchen…')], ['Bei Bruch prüfen. Nie wieder versiegeln.', true]);
    // One that was looked at late or whose piece is away is on it all the same
    await s.lent(s.box);
    assert.equal(cards(await s.page('&show=seals')).length, 3);
});

test('the note an admin wrote stands in every language, an empty one is that of the app; the size is the one of the category', async (t) => {
    const s = fixture(t), said = async (lang: string): Promise<string> => cards(await s.page('&show=seals', lang))[0]![2]!;
    await s.put(s.box);
    set(s, 'module.seals.note', ' Büro <Nord> ');
    assert.deepEqual([await said('en'), await said('de')], ['Büro &lt;Nord&gt;', 'Büro &lt;Nord&gt;']);
    for (const none of ['', '  ']) {
        set(s, 'module.seals.note', none);
        assert.equal(await said('de'), 'Bei Bruch prüfen. Nie wieder versiegeln.');
    }
    set(s, 'labels.sizes', JSON.stringify({ sizes: [{ name: 'Seal', width: 62, height: 29 }], locations: null, uncategorized: 'Seal', categories: {} }));
    assert.equal(cards(await s.page('&show=seals'))[0]![4], 'Seal');
});

test('with the module off the Barcode Sheet is as before: no button, and its address shows the items', async (t) => {
    const s = fixture(t);
    await s.put(s.box);
    assert.ok((await s.page('')).includes('show=seals'));
    s.turn(false);
    const page = await s.page(`&show=seals&pick=${s.box.unit}`);
    assert.equal(page, await s.page(''));
    assert.deepEqual([page.includes('show=seals'), page.includes('data-unit="items"')], [false, true]);
});
