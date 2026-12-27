// POST /api/inventory/import (src/modules/inventory/import-route.ts, #65 step 10i): who may import, the form, the sizes, what is
// answered, that a request sent on too long ago or left by its client or a busy database imports nothing, and two imports at the same time.
// The rows themselves: item-import.test.ts.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { createApp, CULTURE_HEADER, KEY_HEADER } from '../src/app.ts';
import { holdWrites, releaseWrites, type DbAccess } from '../src/lib/db-access.ts';
import { MAX_MB } from '../src/modules/inventory/import-route.ts';
import { ROLES_HEADER, SENT_HEADER, USER_HEADER } from '../src/visitor.ts';
import { accessTo } from './any-db.ts';
import { items } from './item-helpers.ts';
import { answer, JSON_TYPE, NOW, patient, sentAgo } from './step7-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

const KEY = 'item-import-'.padEnd(43, 'k');
const KIM = Buffer.from(JSON.stringify({ id: 2, username: 'kim-ü', account: '2:2026' })).toString('base64url');
const HEADER = 'Type,Name,Quantity,MinimumQuantity,SKU,Location,Category,ExpiryDate,Description,ScanWarning,Tags\n';
const FILE = `${HEADER}Consumable,Bolt,5\n`, MB = 1024 * 1024;

interface Ask { readonly roles?: string | null; readonly user?: string | null; readonly headers?: Record<string, string>; readonly signal?: AbortSignal; readonly culture?: string }

function form(csv: string | Uint8Array | null, fields: Record<string, string> = {}): FormData {
    const data = new FormData();
    if (csv !== null) data.append('csvFile', new File([csv as string], 'items.csv', { type: 'text/csv' }));
    for (const [name, value] of Object.entries(fields)) data.append(name, value);
    return data;
}

function fixture(t: TestContext) {
    const s = items(t), lines: unknown[] = [];
    const appOn = (wrap: (db: DbAccess) => DbAccess = (db) => db) => {
        const app = createApp(KEY, repositoryTexts(), (level, msg, more) => lines.push([level, msg, more]), { db: wrap(accessTo(s.file)), now: () => NOW });
        return async (body: FormData | string | ReadableStream<Uint8Array>, { roles = 'Manager', user = KIM, headers = {}, signal, culture = 'en' }: Ask = {}) => answer(await app.request(
            new Request('http://node/api/inventory/import', {
                method: 'POST', body, duplex: 'half', signal: signal ?? null, headers: {
                    [KEY_HEADER]: KEY, [CULTURE_HEADER]: culture, ...sentAgo(), ...(roles === null ? {} : { [ROLES_HEADER]: roles }), ...(user === null ? {} : { [USER_HEADER]: user }), ...headers,
                },
            })));
    };
    return { ...s, lines, appOn, send: appOn() };
}
const result = (text: string) => [200, JSON_TYPE, JSON.stringify({ result: text })];
const refusal = (status: number, error: string) => [status, JSON_TYPE, JSON.stringify({ error })];

test('Admin and Manager import, as themselves; the box gives numbers; the log has counts and no cells', async (t) => {
    const f = fixture(t);
    f.insert('Categories', { Name: 'Tools', LocationRequired: 0, NumberTemplateId: f.template('IT-', 7, 3) });
    assert.deepEqual(await f.send(form(FILE)), result('ok:1 item imported successfully.'));
    const numbered = `${HEADER}Reusable,Saw,1,,,Shelf,Tools\nTable,Secret name,1\n`;
    assert.deepEqual(await f.send(form(numbered, { giveNumbers: 'true' }), { roles: 'Admin' }), result("warn:1 imported, 1 failed. Row 3: Type must be 'Reusable' or 'Consumable' (got 'Table')."));
    assert.deepEqual(await f.send(form(numbered, { giveNumbers: 'false' }), { culture: 'de' }), result("warn:1 importiert, 1 fehlgeschlagen. Zeile 3: Die Art muss „Mehrweg“ (Reusable) oder „Verbrauch“ (Consumable) sein (gefunden: „Table“)."));
    assert.deepEqual([1, 2, 3].map((id) => [f.item(id)['SKU'], f.item(id)['CreatedByUserId']]), [[null, 2], ['IT-007', 2], [null, 2]]);
    assert.deepEqual([...new Set(f.logs().map((l) => `${String(l['UserId'])} ${String(l['Username'])}`))], ['2 kim-ü']);
    assert.deepEqual(f.lines[1], ['info', 'items imported from a file', { imported: 1, refused: 1 }]);
    assert.ok(!/Secret|Saw|items\.csv/.test(JSON.stringify(f.lines)));
    f.sound();
});

test('German column names in any order; the answer names the columns that were not used', async (t) => {
    const f = fixture(t);
    const csv = 'Name;Farbe;Art;Menge;Schlagwörter;Quantity;Lagerort\nSäge;rot;Reusable;4;scharf;9;Regal 1\n';
    assert.deepEqual(await f.send(form(csv)), result('warn:1 item imported successfully. 2 columns were not used: Farbe, Quantity.'));
    assert.deepEqual(await f.send(form(csv), { culture: 'de' }), result('warn:1 Artikel importiert. 2 Spalten wurden nicht verwendet: Farbe, Quantity.'));
    assert.deepEqual(['Name', 'Quantity', 'Location', 'MinimumQuantity', 'SKU'].map((column) => f.item(1)[column]), ['Säge', 4, 'Regal 1', 0, null]);
    assert.deepEqual(f.tagsOf(1), ['scharf']);
    f.sound();
});

test('nobody else may import: 403, and nothing is read; without a user nothing is saved', async (t) => {
    const f = fixture(t), before = f.whole();
    for (const roles of ['Staff', 'Viewer', '', null]) assert.equal((await f.send(form(FILE), { roles }))[0], 403, String(roles));
    for (const user of [null, 'x', Buffer.from('{"id":0}').toString('base64url')]) assert.equal((await f.send(form(FILE), { user }))[0], 503, String(user));
    assert.equal(f.whole(), before);
});

test('what is no form, no file, a file refused as a whole and one that is too large import nothing', async (t) => {
    const f = fixture(t), before = f.whole();
    for (const [body, type] of [[FILE, 'text/csv'], ['x', 'multipart/form-data; boundary=y'], ['csvFile=x', 'application/x-www-form-urlencoded']] as const)
        assert.deepEqual(await f.send(body, { headers: { 'Content-Type': type } }), refusal(400, 'The request is not valid.'), type);
    for (const csv of [null, '']) assert.deepEqual(await f.send(form(csv, { giveNumbers: 'true' })), result('error:No file selected.'));
    assert.deepEqual(await f.send(form(`${FILE}Consumable,"Nut,1\n`)), result('error:Row 3: A quotation mark is missing or in the wrong place. Nothing was imported.'));
    assert.deepEqual(await f.send(form(HEADER + 'Consumable,x,1\n'.repeat(5_001))), result('error:The file has more than 5000 rows. Split it into several files.'));
    for (const size of [MAX_MB * MB + 1, (MAX_MB + 1) * MB])
        assert.deepEqual(await f.send(form(FILE + '\n'.repeat(size - FILE.length))), refusal(413, 'The file is larger than 2 MB. Nothing was imported.'), String(size));
    assert.equal(f.whole(), before);
    assert.deepEqual(await f.send(form(FILE + '\n'.repeat(MAX_MB * MB - FILE.length))), result('ok:1 item imported successfully.'), 'exactly 2 MB');
});

test('a request sent on too long ago or left by its client, and a database that stays busy, import nothing', async (t) => {
    const f = fixture(t), before = f.whole();
    const busy = refusal(503, 'The data is in use right now. Try again. Nothing was imported.');
    for (const headers of [sentAgo(12_000), sentAgo(60_000), { [SENT_HEADER]: '' }]) assert.deepEqual(await f.send(form(FILE), { headers }), busy);
    const request = new AbortController();
    holdWrites();
    const waiting = f.send(form(FILE), { signal: request.signal });
    await sleep(50);
    request.abort();
    releaseWrites();
    assert.equal((await waiting)[0], 503);
    const failing = (error: Error) => f.appOn((db) => ({ ...db, write: () => Promise.reject(error) }))(form(FILE));
    assert.deepEqual(await failing(Object.assign(new Error('database is locked'), { errcode: 5 })), busy);
    assert.deepEqual(await failing(new Error('disk')), [500, null, '']);
    assert.equal(f.whole(), before);
});

test('an upload that took longer than a booking may wait is imported: the time counts from its end', async (t) => {
    const f = fixture(t);
    const whole = new Request('http://node/', { method: 'POST', body: form(FILE) }), bytes = new Uint8Array(await whole.arrayBuffer());
    const slow = (wait: number): ReadableStream<Uint8Array> => new ReadableStream({
        async start(to) {
            to.enqueue(bytes.slice(0, 200));
            // In pieces: the server has to look at least once while nothing comes, also after the machine stood still
            for (let i = 0; i < wait / 40; i++) await sleep(40);
            to.enqueue(bytes.slice(200));
            to.close();
        },
    });
    // The app sent the first part on a minute ago; the rest comes now
    const ask = { headers: { 'Content-Type': whole.headers.get('Content-Type')!, ...sentAgo(60_000) } };
    assert.equal((await f.send(slow(0), ask))[0], 503, 'all was there at once: Node stood still for a minute');
    assert.deepEqual(await f.send(slow(400), ask), result('ok:1 item imported successfully.'));
    assert.equal((await f.send(slow(400), { headers: { ...ask.headers, [SENT_HEADER]: '' } }))[0], 503, 'no readable time');
    assert.equal(f.names('InventoryItems').length, 1);
});

test('two imports at the same time that make the same category, location and tag both end well, with different numbers', async (t) => {
    const f = fixture(t);
    const file = (n: number): string => HEADER + Array.from({ length: 1_200 }, (_, i) => `Reusable,item ${n}-${i},1,,,${['Shelf Ä', 'shelf ä'][n]},${['Tools', 'TOOLS'][n]},,,,${['New', 'new'][n]}`).join('\n');
    // The 12 s of a booking are not what is tested here
    const send = f.appOn(patient);
    const answers = await Promise.all([0, 1].map((n) => send(form(file(n)))));
    for (const a of answers) assert.deepEqual(a, result('ok:1200 items imported successfully.'));
    assert.deepEqual([f.names('Categories').length, f.names('Locations').length, f.names('Tags').length], [1, 1, 1]);
    assert.equal(f.names('InventoryItems').length, 2_400);
    f.sound();

    const g = fixture(t);
    g.insert('Categories', { Name: 'Tools', LocationRequired: 0, NumberTemplateId: g.template('IT-') });
    const numbered = g.appOn(patient);
    await Promise.all([0, 1].map((n) => numbered(form(file(n), { giveNumbers: 'true' }))));
    const numbers = Array.from({ length: 2_400 }, (_, i) => String(g.item(i + 1)['SKU']));
    assert.deepEqual([new Set(numbers).size, numbers.at(-1), g.next()], [2_400, 'IT-2400', [2_401]]);
});

test('a full file: each statement is prepared once, and every row is there', async (t) => {
    const f = fixture(t);
    f.insert('Categories', { Name: 'Tools', LocationRequired: 0, NumberTemplateId: f.template('GERÄT-', 1, 4) });
    const file = HEADER + Array.from({ length: 5_000 }, (_, i) => `Reusable,item ${i},1,,,Shelf ${i % 9},Tools,,,,tag ${i};all\n`).join('');
    let prepared = 0;
    const counted = f.appOn((access) => ({ ...access, write: (who, body, options) => patient(access).write(who, (db) => {
        const { prepare } = db;
        db.prepare = function (sql) { prepared++; return prepare.call(this, sql); };
        try { return body(db); } finally { db.prepare = prepare; }
    }, options) }));
    assert.deepEqual(await counted(form(file, { giveNumbers: 'true' })), result('ok:5000 items imported successfully.'));
    assert.ok(prepared < 100, `${prepared} statements prepared`);
    assert.deepEqual([f.names('InventoryItems').length, f.names('Tags').length, f.item(5_000)['SKU'], f.next()], [5_000, 5_001, 'GERÄT-5000', [5_001]]);
    f.sound();
});
