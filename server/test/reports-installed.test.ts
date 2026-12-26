// Reports > Checked Out with parts in machines (#11): the choice "Installed" while something is, the line with the way to it, the
// page of what is installed with its print and file, and the other lists of what is open. The rows themselves are in reports-checkouts.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { reportDb, reusable, type Seed } from './report-helpers.ts';

const KEY = 'reports-installed-'.padEnd(43, 'k'), NOW = Date.UTC(2026, 11, 25, 12), LONG = '2026-10-01 10:00:00';
const LAPTOP = 1, RAM = 2, ANNA = 4;

/** A laptop on Shelf A, Anna's PC, and RAM: three out to Bob, all for a long time. install: two in the laptop and one in the PC. */
function seeded(t: TestContext) {
    const seed: Seed = reportDb(t);
    seed.add('InventoryItems', reusable('Laptop', { Id: LAPTOP, Location: 'Shelf A', Quantity: 1 }));
    seed.add('InventoryItems', reusable('RAM', { Id: RAM, Quantity: 9, CheckedOutCount: 6 }));
    seed.add('ItemUnits', { Id: 1, InventoryItemId: LAPTOP, SerialNumber: 'L&1', SerialKey: 'L&1' });
    seed.add('Clients', { Id: ANNA, FirstName: 'Anna' });
    seed.add('ClientMachines', { Id: 1, ClientId: ANNA, Name: 'PC', Number: 'P1', NumberKey: 'P1' });
    seed.add('CheckoutRecords', { InventoryItemId: RAM, CheckedOutBy: 'Bob', Quantity: 3, CheckedOutAt: LONG });
    const app = createApp(KEY, texts, () => undefined, { assets, db: dbAccess(seed.file), now: () => NOW });
    const get = async (query: string, lang = 'en'): Promise<string> => {
        const frame = encodeShell(shell({ user: {}, path: '/Reports', returnUrl: '%2FReports' }));
        const res = await app.request(new Request(`http://node/Reports${query}`, { headers: { [KEY_HEADER]: KEY, [CULTURE_HEADER]: lang, [ROLES_HEADER]: 'Viewer', [SHELL_HEADER]: frame } }));
        assert.equal(res.status, 200);
        return (await res.text()).replace(/\s+/g, ' ');
    };
    return {
        get, seed,
        install: (): void => {
            seed.add('CheckoutRecords', { InventoryItemId: RAM, CheckedOutBy: 'Laptop (S/N L&1)', Quantity: 2, CheckedOutAt: LONG, InstalledInUnitId: 1 });
            seed.add('CheckoutRecords', { InventoryItemId: RAM, CheckedOutBy: 'PC (S/N P1)', Quantity: 1, CheckedOutAt: LONG, InstalledInClientMachineId: 1 });
        },
    };
}
const choices = (page: string): string[] => [...page.split('id="co-show"')[1]!.split('</select>')[0]!.matchAll(/<option value="(\w+)"/g)].map((m) => m[1]!);
const link = (page: string): string[] | null => page.match(/<p class="il-rep-more"><a href="([^"]*)">([^<]*)<\/a>/)?.slice(1) ?? null;
const cells = (page: string): string[][] => [...(page.split('<tbody id="rco-tbody">')[1] ?? '').split('</tbody>')[0]!.matchAll(/<tr[^>]*>(.*?)<\/tr>/g)]
    .map((row) => [...row[1]!.matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((cell) => cell[1]!.replace(/<[^>]*>/g, '').trim()));

test('the choice of what is installed is there while something is; its address always works', async (t) => {
    const { get, install } = seeded(t), without = ['Out', 'People', 'InCheck', 'Returned', 'Lost', 'WrittenOff', 'All'], all = without.toSpliced(2, 0, 'Installed');
    assert.deepEqual([choices(await get('?tab=checkout')), link(await get('?tab=checkout'))], [without, null]);
    const empty = await get('?tab=checkout&show=installed');
    assert.deepEqual([choices(empty), empty.includes('Nothing matches the filter.'), empty.includes('All clear')], [all, true, false]);
    install();
    for (const show of ['', '&show=Lost', '&show=People']) assert.deepEqual(choices(await get(`?tab=checkout${show}`)), all);
    assert.ok((await get('?tab=checkout', 'de')).includes('<option value="People">Bei Personen</option> <option value="Installed">Eingebaut</option> <option value="InCheck">In Prüfung</option>'));
});

test('below what is out a line says how much is installed and leads there, with the same client; not under a search or what is overdue', async (t) => {
    const { get, install } = seeded(t);
    install();
    const out = await get('?tab=checkout');
    assert.match(out, /<strong>3 pieces<\/strong> currently checked out \(checkouts: 1\)\./);
    assert.deepEqual([cells(out).length, link(out)], [1, ['/Reports?tab=checkout&show=Installed', 'Installed: 3']]);
    assert.deepEqual(link(await get(`?tab=checkout&client=${ANNA}`, 'de')), [`/Reports?tab=checkout&show=Installed&client=${ANNA}`, 'Eingebaut: 1']);
    for (const query of ['&client=99', '&q=ram', '&overdue=true', '&show=People', '&show=InCheck', '&show=All', '&show=Installed'])
        assert.equal(link(await get(`?tab=checkout${query}`)), null, query);
    assert.match(await get('?tab=checkout&show=All&from='), /1 checkout with 3 pieces in total <\/p> <p class="text-muted">Installed: 3<\/p>/);
});

test('what is installed: the machine, who has it or where it stands, and since when; nothing is overdue', async (t) => {
    const { get, install } = seeded(t);
    install();
    const page = await get('?tab=checkout&show=Installed');
    assert.match(page, /<title>Installed Parts - /);
    assert.match(page, /<div class="print-title">Installed Parts - /);
    assert.ok(page.includes('3 parts installed in machines.'));
    assert.deepEqual([...page.split('id="checkout-table"')[1]!.split('</thead>')[0]!.matchAll(/<th(?: [^>]*)?>(.*?)<\/th>/g)].map((m) => m[1]), ['Item', 'Machine', 'With', 'Qty', 'Installed since']);
    assert.deepEqual(cells(page).map((row) => row.slice(0, 4)), [['RAM', 'Laptop (S/N L&amp;1)', 'Shelf A', '2'], ['RAM', 'PC (S/N P1)', 'Anna', '1']]);
    for (const none of ['il-late', 'il-paper-warn', 'co-overdue', 'co-from', 'co-to']) assert.ok(!page.includes(none), none);
    const german = await get(`?tab=checkout&show=Installed&client=${ANNA}`, 'de');
    assert.ok(german.includes('1 Teil in Geräten eingebaut.') && german.includes('<title>Eingebaute Teile - '));
    assert.ok(german.includes('<p class="d-none d-print-block small mb-2">Filter: Eingebaut, Kunde: Anna</p>'));
    assert.deepEqual(cells(german).map((row) => row.slice(0, 3)), [['RAM', 'PC (S/N P1)', 'Anna']]);
    // The file has the same rows
    assert.ok(german.includes(`/Reports?handler=ExportCheckoutsCsv&amp;show=Installed&amp;client=${ANNA}&amp;q=&amp;from=&amp;to=&amp;overdue=`));
    assert.match(await get(`?handler=ExportCheckoutsCsv&show=Installed&client=${ANNA}`), /SerialNumber,Machine Anna,,RAM,,1,Installed,2026-10-01 10:00,,,,,,PC \(S\/N P1\) $/);
});

test('expected back: a choice while it is asked or something is, the same page with a mark on each part, and a state of its own in the file', async (t) => {
    const { get, install, seed } = seeded(t), listed = async (query = ''): Promise<boolean> => choices(await get(`?tab=checkout${query}`)).includes('ExpectedBack');
    install();
    assert.deepEqual([await listed(), await listed('&show=ExpectedBack'), (await get('?tab=checkout&show=Installed')).includes('Expected back')], [false, true, false]);
    assert.ok((await get('?tab=checkout&show=ExpectedBack')).includes('Nothing matches the filter.'));
    seed.run('UPDATE CheckoutRecords SET ComesBack = 1 WHERE InstalledInClientMachineId = 1');
    assert.deepEqual(choices(await get('?tab=checkout')), ['Out', 'People', 'Installed', 'ExpectedBack', 'InCheck', 'Returned', 'Lost', 'WrittenOff', 'All']);
    const page = await get('?tab=checkout&show=ExpectedBack');
    assert.match(page, /<title>Installed Parts - /);
    assert.deepEqual(cells(page).map((row) => row.slice(0, 4)), [['RAM', 'PC (S/N P1)', 'Anna Expected back', '1']]);
    for (const none of ['il-late', 'co-overdue', 'co-from', 'All clear']) assert.ok(!page.includes(none), none);
    assert.deepEqual(cells(await get('?tab=checkout&show=Installed', 'de')).map((row) => row[2]), ['Shelf A', 'Anna Wird zurückerwartet']);
    assert.ok((await get('?tab=checkout&show=ExpectedBack', 'de')).includes('>Filter: Wird zurückerwartet</p>'));
    assert.match(await get('?handler=ExportCheckoutsCsv&show=ExpectedBack'), /SerialNumber,Machine Anna,,RAM,,1,Expected back,2026-10-01 10:00,,,,,,PC \(S\/N P1\) $/);
    assert.match(await get('?handler=ExportCheckoutsCsv&show=Installed'), /,RAM,,2,Installed,.*,RAM,,1,Expected back,/);
    assert.equal(link(await get('?tab=checkout&show=ExpectedBack')), null);
});

test('what is installed: a machine in another one, the job, "-" when nothing says where the machine is, and 50 rows at first', async (t) => {
    const { get, seed } = seeded(t), ADAPTER = 11, TOWER = 12;
    for (const [Id, name] of [[ADAPTER, 'Adapter'], [TOWER, 'Tower']] as const) {
        seed.add('InventoryItems', reusable(name, { Id, Quantity: 1 }));
        seed.add('ItemUnits', { Id, InventoryItemId: Id, SerialNumber: `${name[0]}-1`, SerialKey: `${name[0]}-1` });
    }
    seed.add('CheckoutRecords', { InventoryItemId: LAPTOP, UnitId: 1, CheckedOutBy: 'Anna', ClientId: ANNA, CheckedOutAt: LONG });
    seed.add('CheckoutRecords', { InventoryItemId: ADAPTER, UnitId: ADAPTER, CheckedOutBy: 'Laptop (S/N L&1)', CheckedOutAt: LONG, InstalledInUnitId: 1 });
    seed.add('CheckoutRecords', { InventoryItemId: RAM, CheckedOutBy: 'Adapter (S/N A-1)', Quantity: 2, CheckedOutAt: LONG, JobNumber: 'J&7', InstalledInUnitId: ADAPTER });
    seed.addAll('CheckoutRecords', Array.from({ length: 50 }, () => ({ InventoryItemId: RAM, CheckedOutBy: 'Tower (S/N T-1)', CheckedOutAt: LONG, InstalledInUnitId: TOWER })));
    const page = await get('?tab=checkout&show=Installed'), rows = cells(page).map((row) => row.slice(0, 4));
    assert.deepEqual(rows.slice(0, 3), [['RAM Job J&amp;7', 'Adapter (S/N A-1), in Laptop (S/N L&amp;1)', 'Anna', '2'], ['Adapter S/N A-1', 'Laptop (S/N L&amp;1)', 'Anna', '1'], ['RAM', 'Tower (S/N T-1)', '-', '1']]);
    assert.deepEqual([...page.split('<tbody id="rco-tbody">')[1]!.split('</tbody>')[0]!.matchAll(/<tr([^>]*)>/g)].map((row) => row[1]!.includes('display:none')), rows.map((_, i) => i >= 50));
    assert.equal(rows.length, 52);
});

test('a page reads the machines and what is in them once, also for a client', async (t) => {
    const { get, install } = seeded(t);
    install();
    const prepare = t.mock.method(DatabaseSync.prototype, 'prepare');
    const reads = (part: string): number => prepare.mock.calls.filter((call) => call.arguments[0].includes(part)).length;
    for (const show of ['Out', 'Installed', 'All']) {
        prepare.mock.resetCalls();
        await get(`?tab=checkout&show=${show}&client=${ANNA}`);
        assert.deepEqual([reads('(SELECT "InstalledInUnitId" FROM "CheckoutRecords" WHERE "InstalledInUnitId" IS NOT NULL /* any order */)'), reads('AND ("i"."CheckedInAt" IS NULL OR "i"."IsLost" <> 0)')], [1, 1], show);
    }
});

test('with people and in check: the days and places of what is out, a loan of weeks too, and "All clear" for neither', async (t) => {
    const { get, install, seed } = seeded(t);
    install();
    const people = await get('?tab=checkout&show=People', 'de');
    assert.deepEqual([cells(people).length, people.includes('co-overdue'), people.includes('co-from'), people.includes('Tage ausgeliehen'), people.includes('<title>Ausgeliehene Artikel - ')], [1, true, false, true, true]);
    assert.ok(people.includes('1 Ausleihe, insgesamt 3 Stück'));
    assert.ok(people.includes('>Filter: Bei Personen</p>'));
    const none = await get('?tab=checkout&show=InCheck');
    assert.deepEqual([none.includes('Nothing matches the filter.'), none.includes('All clear'), none.includes('co-overdue'), none.includes('co-from')], [true, false, false, false]);
    seed.add('Locations', { Id: 1, Name: 'Shelf A' });
    seed.run("INSERT INTO CheckRecords (CheckoutRecordId, LocationId) SELECT Id, 1 FROM CheckoutRecords WHERE CheckedOutBy = 'Bob'");
    const held = await get('?tab=checkout&show=InCheck');
    assert.deepEqual([cells(held).length, held.includes('<p class="text-muted">In check: 3</p>'), held.includes(' in total')], [1, true, false]);
    assert.equal(cells(await get('?tab=checkout&show=People')).length, 0);
});

test('Stock and Take Inventory read what is installed: a line of its own, and not checked out', async (t) => {
    const { get, install } = seeded(t);
    const out = (page: string): string => [...page.split('>RAM</td>')[1]!.split('</tr>')[0]!.matchAll(/<td class="text-end[^"]* d-lg-table-cell">([^<]*)<\/td>/g)].at(-2)![1]!;
    for (const tab of ['stock', 'inventory']) assert.deepEqual([(await get(`?tab=${tab}`)).includes('Installed: '), out(await get(`?tab=${tab}`))], [false, '6'], tab);
    install();
    for (const tab of ['stock', 'inventory']) assert.deepEqual([(await get(`?tab=${tab}`)).split('Installed: 3<').length, out(await get(`?tab=${tab}`))], [2, '3'], tab);
});
