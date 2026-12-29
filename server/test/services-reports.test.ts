// The contracts of the clients (#461) in Reports > Checked Out and its file, and in the file of a client: the line of a checkout, the filter and the search,
// also for parts, which have what the checkout of their machine has; the print and the export link; the column, last and under the chosen name; the audit
// history of a file. While the module is off, or there is no entry, nothing of it is there.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { accessTo, onPrepare } from './any-db.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { at, KIT, reportDb, reusable, type Values } from './report-helpers.ts';
import { justSent, setting } from './step7-helpers.ts';

const KEY = 'services-reports-'.padEnd(43, 'k'), KIM = Buffer.from(JSON.stringify({ id: 7, username: 'kim', account: '7:2026' })).toString('base64url');
const DAY = 86_400_000, NOW = Date.UTC(2026, 11, 25, 12), TOKENS = /(?<=")[\w-]{60,}(?=")/g;
const [ADA, BEA] = [4, 5], [LAPTOP, RAM, ADAPTER, DRILL, CASE, SCREWS] = [1, 2, 3, 4, 5, 6];
/** Of Ada: 1, 2 with what is over, 4 without a checkout, 5 of a kit of consumables alone. 3 is Bea's. */
const [MANAGED, SLA, BEAS, UNUSED, KITS] = [1, 2, 3, 4, 5], GONE = 99;
const HEAD = 'Client,Person,Item,SKU,Quantity,Status,CheckedOut (UTC),Ended (UTC),Job,Notes,Kit,SerialNumber,Machine', REPORT = `${HEAD},CheckPlace`;

function fixture(t: TestContext) {
    const seed = reportDb(t), ago = (days: number): string => at(NOW - days * DAY);
    seed.add('InventoryItems', reusable('Laptop', { Id: LAPTOP, Quantity: 4 }));
    seed.add('InventoryItems', reusable('RAM', { Id: RAM, Quantity: 50 }));
    seed.add('InventoryItems', reusable('Adapter', { Id: ADAPTER, Quantity: 1 }));
    seed.add('InventoryItems', reusable('Drill', { Id: DRILL, Quantity: 9 }));
    seed.add('InventoryItems', { Id: CASE, Name: 'Case', ItemType: KIT });
    seed.add('InventoryItems', { Id: SCREWS, Name: 'Screws', Quantity: 9 });
    for (const [Id, InventoryItemId, SerialNumber] of [[1, LAPTOP, 'L-1'], [2, LAPTOP, 'L-2'], [3, LAPTOP, 'L-3'], [4, LAPTOP, 'L-4'], [5, ADAPTER, 'A-1']] as const) seed.add('ItemUnits', { Id, InventoryItemId, SerialNumber, SerialKey: SerialNumber });
    seed.add('Clients', { Id: ADA, FirstName: 'Ada', LastName: 'Miller' });
    seed.add('Clients', { Id: BEA, FirstName: 'Bea' });
    seed.add('ClientMachines', { Id: 1, ClientId: ADA, Name: 'PC', Number: 'P-1', NumberKey: 'P-1' });
    for (const [Id, ClientId, Name] of [[MANAGED, ADA, 'Managed updates'], [SLA, ADA, 'SLA'], [BEAS, BEA, 'Managed updates'], [UNUSED, ADA, 'Unused'], [KITS, ADA, 'Kits only']] as const) seed.add('ClientServices', { Id, ClientId, Name });
    seed.add('KitCheckouts', { KitItemId: CASE, ClientId: ADA, ServiceId: KITS });
    const record = (InventoryItemId: number, days: number, more: Values): void => void seed.add('CheckoutRecords', { InventoryItemId, CheckedOutAt: ago(days), ...more });
    // Laptops: Ada's under the first entry and without one, Bea's, and one on the shelf
    record(LAPTOP, 3, { UnitId: 1, ClientId: ADA, CheckedOutBy: 'Ada Miller', ServiceId: MANAGED });
    record(LAPTOP, 4, { UnitId: 2, ClientId: ADA, CheckedOutBy: 'Ada Miller' });
    record(LAPTOP, 5, { UnitId: 3, ClientId: BEA, CheckedOutBy: 'Bea', ServiceId: BEAS });
    // 8 parts in the first, two of them in an adapter and one expected back, and one that was lost there; one that came out again; and parts in the other machines
    record(RAM, 2, { Quantity: 4, CheckedOutBy: 'stored', InstalledInUnitId: 1 });
    record(RAM, 2, { CheckedOutBy: 'stored', InstalledInUnitId: 1, ComesBack: 1, InstalledForClientId: ADA });
    record(ADAPTER, 2, { UnitId: 5, CheckedOutBy: 'stored', InstalledInUnitId: 1 });
    record(RAM, 2, { Quantity: 2, CheckedOutBy: 'stored', InstalledInUnitId: 5 });
    record(RAM, 2, { CheckedOutBy: 'stored', InstalledInUnitId: 1, IsLost: 1, CheckedInAt: ago(1) });
    record(RAM, 2, { Quantity: 7, CheckedOutBy: 'stored', InstalledInUnitId: 1, CheckedInAt: ago(1) });
    record(RAM, 2, { Quantity: 11, CheckedOutBy: 'stored', InstalledInUnitId: 2 });
    record(RAM, 2, { Quantity: 12, CheckedOutBy: 'stored', InstalledInUnitId: 3, ComesBack: 1, InstalledForClientId: BEA });
    record(RAM, 2, { Quantity: 13, CheckedOutBy: 'stored', InstalledInClientMachineId: 1 });
    record(RAM, 2, { Quantity: 14, CheckedOutBy: 'stored', InstalledInUnitId: 4 });
    // Drills: under the first with a job, over for 60 days under the second, and with an Id that leads nowhere
    record(DRILL, 9, { ClientId: ADA, CheckedOutBy: 'Ada Miller', JobNumber: 'J-7', ServiceId: MANAGED });
    record(DRILL, 90, { ClientId: ADA, CheckedOutBy: 'Ada Miller', CheckedInAt: ago(60), Quantity: 2, ServiceId: SLA });
    record(DRILL, 1, { ClientId: ADA, CheckedOutBy: 'Ada Miller', Quantity: 3, ServiceId: GONE });
    setting(seed.file, 'module.services.enabled', 'true');

    const app = createApp(KEY, texts, () => undefined, { assets, db: accessTo(seed.file), now: () => NOW });
    const get = async (path: string, lang = 'en', role = 'Viewer'): Promise<string> => {
        const headers = { [KEY_HEADER]: KEY, [CULTURE_HEADER]: lang, [ROLES_HEADER]: role, [USER_HEADER]: KIM, ...justSent(), [SHELL_HEADER]: encodeShell(shell({ user: {}, path: '/Reports', returnUrl: '%2FReports' })) };
        const res = await app.request(new Request(`http://node${path}`, { headers }));
        assert.equal(res.status, 200, path);
        return Buffer.from(await res.arrayBuffer()).toString('utf8').replace(/^\ufeff/, '').replace(TOKENS, '');
    };
    const page = (query = '', lang?: string): Promise<string> => get(`/Reports?tab=checkout${query}`, lang);
    const lines = async (path: string, lang?: string): Promise<string[]> => (await get(path, lang)).trimEnd().split('\n');
    return { ...seed, get, page, lines, off: (): void => setting(seed.file, 'module.services.enabled', 'false'), name: (name: string): void => setting(seed.file, 'module.services.name', name) };
}
const textIn = (markup: string): string => markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const rowsOf = (page: string): string[] => [...(page.split('<tbody id="rco-tbody">')[1] ?? '').split('</tbody>')[0]!.matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)].map((row) => textIn(row[1]!));
const linkOf = (page: string): string => page.match(/<a href="(\/Reports\?handler=[^"]*)" class="btn il-btn">/)![1]!.replaceAll('&amp;', '&');
const more = (page: string): string[] | null => page.match(/<p class="il-rep-more"><a href="([^"]*)">([^<]*)<\/a>/)?.slice(1) ?? null;
const printed = (page: string): string | null => page.match(/<p class="d-none d-print-block small mb-2">Filter: ([^<]*)</)?.[1] ?? null;
const select = (page: string): string => page.split('id="co-entry"')[1]!.split('</select>')[0]!;
const options = (page: string): string[][] => [...select(page).matchAll(/<option value="([^"]*)"( selected="selected")?>([^<]*)</g)].map((m) => [m[1]!, ...(m[2] === undefined ? [] : ['*']), m[3]!]);

/** What the page and its file show, by item, quantity and entry; they have the same rows. */
async function listed(s: ReturnType<typeof fixture>, query: string): Promise<string[]> {
    const page = await s.page(query), [head, ...file] = await s.lines(linkOf(page));
    assert.equal(head, `${REPORT},Contract`, query);
    const rows = file.map((line) => line.split(',')).map((cells) => `${cells[4]} ${cells[2]} ${cells.at(-1)}`.trim());
    assert.equal(rowsOf(page).length, rows.length, query);
    for (const [i, row] of rowsOf(page).entries()) assert.equal(row.match(/Contract: (Managed updates|SLA)/)?.[1] ?? '', file[i]!.split(',').at(-1), `${query} ${row}`);
    return rows.sort();
}
const UNDER = ['1 Drill Managed updates', '1 Laptop Managed updates'], PARTS = ['1 Adapter Managed updates', '1 RAM Managed updates', '2 RAM Managed updates', '4 RAM Managed updates'];

test('the filter: one entry, any, none, one without a checkout, of another client or unknown; the page and its file have the same rows', async (t) => {
    const s = fixture(t);
    const out = [...UNDER, '1 Laptop', '1 Laptop Managed updates', '3 Drill'].sort();
    for (const [query, wanted] of [
        ['', out], ['&service=', out], ['&service=x', out], [`&service=${MANAGED}`, UNDER], ['&service=any', [...UNDER, '1 Laptop Managed updates'].sort()],
        [`&service=${BEAS}`, ['1 Laptop Managed updates']], [`&service=${SLA}`, []], [`&service=${UNUSED}`, []], [`&service=${KITS}`, []], [`&service=${GONE}`, []], ['&service=0', []], ['&service=-1', []],
        [`&client=${ADA}&service=${MANAGED}`, UNDER], [`&client=${ADA}&service=${BEAS}`, []], [`&client=${ADA}&service=any`, UNDER],
        [`&service=${MANAGED}&q=drill`, ['1 Drill Managed updates']], [`&service=${MANAGED}&overdue=true`, ['1 Drill Managed updates']], ['&q=MANAGED', [...UNDER, '1 Laptop Managed updates'].sort()], ['&q=sla', []],
        [`&show=Returned&service=${SLA}`, []], [`&show=Returned&from=&service=${SLA}`, ['2 Drill SLA']], [`&show=Returned&from=&service=${MANAGED}`, []],
        [`&show=All&from=&service=${SLA}`, ['2 Drill SLA']], ['&show=All&from=&q=sla', ['2 Drill SLA']],
    ] as const) assert.deepEqual(await listed(s, query), wanted, query);
});

test('parts follow the machine: the number below the list, what is installed, expected back and lost, with both filters', async (t) => {
    const s = fixture(t), of = `&service=${MANAGED}`;
    for (const [query, wanted] of [
        [`&show=Installed${of}`, PARTS], [`&show=Installed&client=${ADA}${of}`, PARTS], [`&show=Installed&client=${BEA}${of}`, []], [`&show=Installed&service=${BEAS}`, ['12 RAM Managed updates']],
        [`&show=Installed&client=${ADA}`, ['11 RAM', '13 RAM', ...PARTS].sort()], ['&show=Installed&service=any', ['12 RAM Managed updates', ...PARTS].sort()], ['&show=Installed&q=managed', ['12 RAM Managed updates', ...PARTS].sort()],
        [`&show=ExpectedBack${of}`, ['1 RAM Managed updates']], ['&show=ExpectedBack&service=any', ['1 RAM Managed updates', '12 RAM Managed updates']],
        [`&show=Lost&from=${of}`, ['1 RAM Managed updates']], [`&show=All&from=${of}`, [...UNDER, ...PARTS, '1 RAM Managed updates'].sort()],
        // One that came out has none: nobody stored where its machine was then
        ['&show=Returned&from=', ['2 Drill SLA', '7 RAM']],
    ] as const) assert.deepEqual(await listed(s, query), wanted, query);
    for (const [query, link] of [
        ['', ['/Reports?tab=checkout&show=Installed', 'Installed: 58']], [of, [`/Reports?tab=checkout&show=Installed&service=${MANAGED}`, 'Installed: 8']], ['&service=any', ['/Reports?tab=checkout&show=Installed&service=any', 'Installed: 20']],
        [`&client=${ADA}${of}`, [`/Reports?tab=checkout&show=Installed&client=${ADA}&service=${MANAGED}`, 'Installed: 8']], [`&client=${ADA}`, [`/Reports?tab=checkout&show=Installed&client=${ADA}`, 'Installed: 32']],
        [`&client=${BEA}${of}`, null], [`&service=${SLA}`, null], [`${of}&q=laptop`, null],
    ] as const) assert.deepEqual(more(await s.page(query)), link, query);
    assert.ok(textIn(await s.page(`&show=Installed${of}`)).includes('8 parts installed in machines.'));
    // The machine comes back, and nothing in it is under the entry any more
    s.run(`UPDATE "CheckoutRecords" SET "CheckedInAt" = '${at(NOW)}' WHERE "UnitId" = 1`);
    assert.deepEqual(await listed(s, `&show=Installed${of}`), []);
});

test('the filter is kept: in the select, the export link, the print and "Clear"; it offers the entries with a checkout and the one chosen now', async (t) => {
    const s = fixture(t), ALL = ['', 'All'], ANY = ['any', 'With any entry'], ada = [String(MANAGED), 'Managed updates · Ada Miller'], sla = [String(SLA), 'SLA · Ada Miller'], bea = [String(BEAS), 'Managed updates · Bea'];
    const chosen = ([value, words]: string[]): string[] => [value!, '*', words!], clear = (page: string): boolean => page.includes('<a href="/Reports?tab=checkout" class="btn il-btn">Clear</a>');
    const plain = await s.page();
    assert.deepEqual([options(plain), clear(plain), printed(plain), linkOf(plain)], [[chosen(ALL), ANY, ada, bea, sla], false, null, '/Reports?handler=ExportCheckoutsCsv&show=Out&client=&q=&from=&to=&overdue=']);
    assert.ok(plain.includes('<label for="co-entry" class="text-break">Contract</label>'));
    for (const [query, marked, words] of [
        ['service=any', [ALL, chosen(ANY), ada, bea, sla], 'With any entry'], [`service=${SLA}`, [ALL, ANY, ada, bea, chosen(sla)], 'Contract: SLA · Ada Miller'],
        [`service=${UNUSED}`, [ALL, ANY, ada, bea, sla, chosen([String(UNUSED), 'Unused · Ada Miller'])], 'Contract: Unused · Ada Miller'], [`service=${GONE}`, [ALL, ANY, ada, bea, sla], 'Contract: -'],
        [`client=${ADA}&service=${BEAS}`, [ALL, ANY, ada, chosen(bea), sla], 'Client: Ada Miller, Contract: Managed updates · Bea'],
    ] as const) {
        const page = await s.page(`&${query}`);
        assert.deepEqual([options(page), clear(page), printed(page)], [marked, true, words], query);
        assert.ok(linkOf(page).endsWith(`&overdue=&${query.split('&').at(-1)!}`), linkOf(page));
        assert.ok(!page.includes('All clear'));
    }
    // Two of the same name for one client, as after a renewal, say what tells them apart; one of another client does not
    s.run(`UPDATE "ClientServices" SET "Name" = 'Managed updates', "Number" = 'V-2', "EndsOn" = '2027-12-31' WHERE "Id" = ${SLA}`);
    const twice = await s.page(`&service=${SLA}`);
    assert.deepEqual([options(twice).slice(2), printed(twice)], [[chosen([String(SLA), 'Managed updates (V-2 · End Dec 31, 2027) · Ada Miller']), [String(MANAGED), 'Managed updates (No end) · Ada Miller'], bea], 'Contract: Managed updates (V-2 · End Dec 31, 2027) · Ada Miller']);
    s.run(`UPDATE "ClientServices" SET "Name" = 'SLA', "Number" = NULL, "EndsOn" = NULL WHERE "Id" = ${SLA}`);
    const german = await s.page(`&show=All&from=&service=${MANAGED}`, 'de');
    assert.equal(printed(german), 'Alles, Vertrag: Managed updates · Ada Miller');
    assert.deepEqual(options(german).slice(0, 2), [['', 'Alle'], ['any', 'Mit irgendeinem Eintrag']]);
    assert.ok(rowsOf(german).some((row) => row.startsWith('Drill Auftrag J-7 Vertrag: Managed updates ')), rowsOf(german).join('\n'));
});

test('a name that is a formula, has a separator or is markup is text on the page and guarded in the files, as an entry and as the name of the module', async (t) => {
    const s = fixture(t);
    for (const [name, en, de, shown] of [['=1+1', "'=1+1", "'=1+1", '=1+1'], ['Nr; "x"', '"Nr; ""x"""', '"Nr; ""x"""', 'Nr; &quot;x&quot;'], ['<b>', '<b>', '<b>', '&lt;b&gt;'], ['N'.repeat(40), 'N'.repeat(40), 'N'.repeat(40), 'N'.repeat(40)]] as const) {
        s.name(name);
        s.run(`UPDATE "ClientServices" SET "Name" = '${name}' WHERE "Id" = ${MANAGED}`);
        for (const [lang, separator, cell] of [['en', ',', en], ['de', ';', de]] as const) {
            const page = await s.page(`&service=${MANAGED}`, lang);
            assert.ok(page.includes(`<label for="co-entry" class="text-break">${shown}</label>`) && options(page).some((option) => option.at(-1) === `${shown} · Ada Miller`) && !page.includes('<b>'), `${lang} ${name}`);
            assert.ok(rowsOf(page).every((row) => row.includes(`${shown}: ${shown}`)), name);
            assert.equal(printed(page), `${shown}: ${shown} · Ada Miller`);
            const file = await s.lines(linkOf(page), lang);
            assert.deepEqual([file.length, file.every((line) => line.endsWith(`${separator}${separator}${cell}`) || line === file[0]), file[0]], [3, true, `${REPORT},${en}`.replaceAll(',', separator)], `${lang} ${name}`);
        }
    }
});

test('the file of a client has the entry in its last column, for each state', async (t) => {
    const s = fixture(t);
    s.add('StockMovements', { InventoryItemId: SCREWS, ClientId: ADA, Timestamp: at(NOW) });
    const [head, ...all] = await s.lines(`/api/clients/${ADA}/history.csv`);
    assert.equal(head, `${HEAD},Contract`);
    assert.deepEqual(all.map((line) => line.split(',')).map((cells) => [cells[4], cells[2], cells.at(-1)]), [['3', 'Drill', ''], ['1', 'Laptop', 'Managed updates'], ['1', 'Laptop', ''], ['1', 'Drill', 'Managed updates'], ['1', 'Screws', ''], ['2', 'Drill', 'SLA']]);
    s.name('Sub Services');
    const returned = await s.lines(`/api/clients/${ADA}/history.csv?show=Returned`, 'de');
    assert.deepEqual([returned.length, returned[0], returned[1]!.endsWith(';SLA')], [2, `${HEAD.replaceAll(',', ';')};Sub Services`, true]);
});

test('off, or on without an entry: the pages and files are byte for byte as before, whatever is stored', async (t) => {
    const s = fixture(t);
    const paths = ['', `&client=${ADA}`, '&show=All&from=', '&show=Installed', '&q=managed', '&q=laptop'].flatMap((query) => [`/Reports?tab=checkout${query}`, `/Reports?handler=ExportCheckoutsCsv${query}`]).concat(`/api/clients/${ADA}/history`, `/api/clients/${ADA}/history.csv`);
    // The menu has a link more while the module is on
    const every = async (more = ''): Promise<string[]> => (await Promise.all(paths.map((path) => s.get(`${path}${path.startsWith('/Reports') ? more : ''}`)))).map((text) => text.split('<div class="page-content il-rep">').at(-1)!.split('</main>')[0]!);
    s.off();
    const off = await every(), asked = await every(`&service=${MANAGED}`);
    s.run('UPDATE "CheckoutRecords" SET "ServiceId" = NULL');
    assert.deepEqual([off, asked], [await every(), off], 'off: nothing of what is stored, and the filter is not read');
    assert.doesNotMatch(off.join(), /Contract|Managed|co-entry|service=/);
    s.run('DELETE FROM "ClientServices"');
    s.run(`UPDATE "CheckoutRecords" SET "ServiceId" = ${MANAGED} WHERE "UnitId" = 1`);
    setting(s.file, 'module.services.enabled', 'true');
    assert.deepEqual([await every(), await every('&service=any')], [off, off], 'on without an entry');
    // One that an older release left behind when it deleted the client counts as none
    s.run(`INSERT INTO "ClientServices" ("ClientId", "Name", "CreatedAt", "UpdatedAt") VALUES (${ADA}, 'Left', '2026-01-01 00:00:00', '2026-01-01 00:00:00')`);
    s.run('UPDATE "ClientServices" SET "ClientId" = 77');
    assert.deepEqual(await every(), off, 'one whose client is gone');
});

test('more than a page of rows under one entry: the page holds them all, the first 50 to be seen, and the file has every one', async (t) => {
    const s = fixture(t);
    for (let i = 0; i < 60; i++) s.add('CheckoutRecords', { InventoryItemId: DRILL, ClientId: ADA, CheckedOutAt: at(NOW - DAY), ServiceId: i % 6 === 0 ? SLA : MANAGED });
    assert.equal((await listed(s, `&service=${MANAGED}`)).length, 52);
    const page = await s.page(`&service=${MANAGED}`);
    assert.equal(page.split('<tbody id="rco-tbody">')[1]!.split('</tbody>')[0]!.split('display:none!important').length - 1, 2);
    assert.ok(textIn(page).includes('52 pieces currently checked out (checkouts: 52).'));
});

test('the entries are read once for a page, not for each row, and not at all while the module is off', async (t) => {
    const s = fixture(t);
    const reads = async (path: string): Promise<number> => {
        let count = 0;
        const stop = onPrepare((sql) => { if (/"ClientServices"/.test(sql)) count++; });
        try { await s.get(path); } finally { stop(); }
        return count;
    };
    const few = await reads('/Reports?tab=checkout&show=All&from=');
    for (let i = 0; i < 30; i++) s.add('CheckoutRecords', { InventoryItemId: DRILL, ClientId: ADA, ServiceId: i % 2 === 0 ? MANAGED : SLA });
    assert.ok(few > 0 && few < 8, String(few));
    assert.equal(await reads('/Reports?tab=checkout&show=All&from='), few);
    s.off();
    assert.equal(await reads('/Reports?tab=checkout&show=All&from='), 0);
});

test('the audit history says which entry a file was asked for: its name of today, any, or the number of one that is not there', async (t) => {
    const s = fixture(t);
    setting(s.file, 'module.audit.enabled', 'true');
    for (const service of [String(MANAGED), 'any', String(GONE), '']) await s.get(`/Reports?handler=ExportCheckoutsCsv&service=${service}`);
    s.run(`UPDATE "ClientServices" SET "Name" = 'Updates 2027' WHERE "Id" = ${MANAGED}`);
    for (const [lang, front, words] of [['en', 'List: Checkouts Selection: Out now', ['Contract: Updates 2027', 'Contract: With any entry', `Contract: #${GONE}`]], ['de', 'Liste: Ausleihen Auswahl: Gerade ausgeliehen', ['Vertrag: Updates 2027', 'Vertrag: Mit irgendeinem Eintrag', `Vertrag: #${GONE}`]]] as const) {
        const said = textIn(await s.get('/Reports?tab=audit', lang, 'Admin'));
        for (const word of words) assert.ok(said.includes(`${front} ${word}`), `${word}: ${said.slice(said.indexOf(front) - 100, said.indexOf(front) + 600)}`);
        assert.equal(said.split(front).length, 5);
    }
    assert.doesNotMatch(JSON.stringify(await s.read((db) => db.prepare('SELECT "Data" FROM "AuditValues"').all())), /Managed/);
});
