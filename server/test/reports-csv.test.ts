// The files of the Reports page (#65 step 9): the jobs and the lost pieces with the cases of the .NET app's tests, and
// the inventory, whose format the import reads. The checkouts' file is in reports-checkouts.test.ts. At the end the files
// of the .NET app the contract test recorded, built again from the same rows.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import { csvDownload } from '../src/lib/csv.ts';
import { today } from '../src/lib/zone.ts';
import { MODULES } from '../src/modules/registry.ts';
import { checkoutsCsv, fileName, inventoryCsv, jobsCsv, lostCsv } from '../src/modules/reports/csv.ts';
import { checkoutList, type CheckoutRow } from '../src/modules/reports/data/checkout-list.ts';
import { jobReport, NO_JOB_FILTER, type JobSummary } from '../src/modules/reports/data/jobs.ts';
import { lostReport, writtenOffReport, type LostRow } from '../src/modules/reports/data/lost.ts';
import { reportQuery } from '../src/modules/reports/query.ts';
import { deleteClientMachine } from '../src/stock/client-machines.ts';
import { deleteClient } from '../src/stock/clients.ts';
import { consume } from '../src/stock/consume.ts';
import { deleteItem } from '../src/stock/item-delete.ts';
import { itemTags, reportItems } from '../src/stock/items.ts';
import { checkIn, markLost } from '../src/stock/records.ts';
import { serialNumbers } from '../src/stock/units.ts';
import { writeOff } from '../src/stock/write-off.ts';
import { contract, recorded } from './contract-records.ts';
import { installs } from './machine-helpers.ts';
import { KIT, LANGUAGES, reportDb, reusable, textsOf, type Seed, type Values } from './report-helpers.ts';
import { list, row } from './scan-helpers.ts';

const MONDAY = '2026-03-02 09:00:00';
/** A drill that was out for an hour and a half and, almost, a minute more. */
const job = (jobNumber: string, who: string): JobSummary => ({
    jobNumber, lastActivityAt: MONDAY,
    consumables: [{ itemName: 'Screws, wood', quantityUsed: 11, client: null }, { itemName: 'Glue', quantityUsed: 2, client: 'Müller' }],
    reusables: [{
        itemName: 'Drill',
        checkouts: [{ who, inMachine: false, quantity: 1, checkedOutAt: MONDAY, endedAt: '2026-03-02 10:30:59.9999999', duration: 91n * 600_000_000n - 1n, standing: 'Returned', expectedBack: false, client: 'Acme', serial: 'FXC' }],
    }],
});

test('there is one row per consumable and per checkout, with the duration in whole minutes, the rest cut', async () => {
    const lines = (await jobsCsv([job('J-1', 'Sam')], 'en')).join('').split('\n');
    assert.deepEqual(lines, ['Job,Item,Type,Quantity,Who,CheckedOut (UTC),Ended (UTC),MinutesOut,Status,Client,SerialNumber,Machine',
        'J-1,"Screws, wood",Consumable,11,,,,,,,,', 'J-1,Glue,Consumable,2,,,,,,Müller,,', 'J-1,Drill,Reusable,1,Sam,2026-03-02 09:00,2026-03-02 10:30,90,Returned,Acme,FXC,', '']);
    assert.deepEqual((await jobsCsv([job('J-1', 'Sam')], 'de')).join('').split('\n').slice(1),
        ['J-1;"Screws, wood";Consumable;11;;;;;;;;', 'J-1;Glue;Consumable;2;;;;;;Müller;;', 'J-1;Drill;Reusable;1;Sam;2026-03-02 09:00;2026-03-02 10:30;90;Returned;Acme;FXC;', '']);
});

test('the minutes of a checkout stamped after the clock are cut toward 0 too', async () => {
    const early = (seconds: bigint): JobSummary => {
        const { reusables: [drill], ...rest } = job('J-1', 'Sam');
        return { ...rest, consumables: [], reusables: [{ ...drill!, checkouts: [{ ...drill!.checkouts[0]!, endedAt: null, duration: seconds * -10_000_000n, standing: 'Checked out' }] }] };
    };
    const minutes = (await jobsCsv([early(30n), early(90n), early(120n)], 'en')).join('').trimEnd().split('\n').slice(1).map((line) => line.split(',')[7]);
    assert.deepEqual(minutes, ['0', '-1', '-2']);
});

test('a text that starts with = or @ gets an apostrophe', async () => {
    const csv = (await jobsCsv([job('=1+1', '@cmd')], 'en')).join('');
    assert.ok(csv.includes("'=1+1,"));
    assert.ok(csv.includes("'@cmd,"));
});

test('the lost pieces have one line for each record', async () => {
    const lost: LostRow = {
        itemId: 1, itemName: 'Drill, large', itemLocation: 'A1', sku: 'DR-1', lastCheckedOutBy: '=Sam', storedBy: '=Sam', clientName: null, quantity: 2, lostAt: '2026-03-02 09:05:00',
        jobNumber: 'J-7', notes: 'two\nlines', writtenOffAt: '2026-03-03 09:05:00', writtenOffBy: 'kim', serial: '=1+1', asset: null, condition: null, direct: false, wasIn: null,
    };
    const lamp: LostRow = { ...lost, itemId: 2, itemName: 'Lamp', itemLocation: null, sku: null, lastCheckedOutBy: 'Kai', storedBy: 'Kai', clientName: 'Acme', quantity: 1,
        jobNumber: null, notes: null, writtenOffAt: null, writtenOffBy: null, serial: null };
    assert.equal((await lostCsv([lost, lamp], 'en')).join(''),
        'Item,SKU,Location,Quantity,LastWith,Client,Job,Lost (UTC),WrittenOff (UTC),WrittenOffBy,Notes,SerialNumber,Machine\n'
        + '"Drill, large",DR-1,A1,2,\'=Sam,,J-7,2026-03-02 09:05,2026-03-03 09:05,kim,"two\nlines",\'=1+1,\n'
        + 'Lamp,,,1,Kai,Acme,,2026-03-02 09:05,,,,,\n');
    assert.equal((await lostCsv([lamp], 'de')).join('').split('\n')[1], 'Lamp;;;1;Kai;Acme;;2026-03-02 09:05;;;;;');
});

test('a machine is in the last column of the three lists and never in that of a person; the client is the one who has it (#11)', async (t) => {
    const seed = reportDb(t), LAPTOP = 1, RAM = 2, now = Date.UTC(2026, 2, 2, 10);
    seed.add('InventoryItems', reusable('Laptop', { Id: LAPTOP }));
    seed.add('InventoryItems', reusable('RAM', { Id: RAM }));
    seed.add('ItemUnits', { Id: 1, InventoryItemId: LAPTOP, SerialNumber: 'L-1', SerialKey: 'L-1' });
    seed.add('Clients', { Id: 1, FirstName: 'Acme' });
    seed.add('ClientMachines', { Id: 1, ClientId: 1, Name: '=PC', Number: 'P-1', NumberKey: 'P-1' });
    // Named in the records as it was called then
    const part = (more: Values): number => seed.add('CheckoutRecords', { InventoryItemId: RAM, JobNumber: 'J', CheckedOutBy: 'Old name', CheckedOutAt: MONDAY, ...more });
    part({ Quantity: 1, InstalledInUnitId: 1 });
    part({ Quantity: 2, InstalledInClientMachineId: 1 });
    part({ Quantity: 3, InstalledInClientMachineId: 1, IsLost: 1, CheckedInAt: MONDAY });
    part({ Quantity: 4, InstalledInUnitId: 1, CheckedInAt: MONDAY });
    const lines = (parts: readonly string[]): string[] => parts.join('').trimEnd().split('\n').slice(1);
    const filter = { show: 'All', clientId: null, text: null, from: null, to: null, onlyOverdue: false, withUsed: false, withInstalled: true } as const;
    assert.deepEqual(lines(await checkoutsCsv(await seed.read((db) => checkoutList(db, filter, { zone: 'UTC', now, unknown: '' })), 'en')).sort(), [
        ',,RAM,,1,Installed,2026-03-02 09:00,,J,,,,Laptop (S/N L-1),', ',,RAM,,4,Returned,2026-03-02 09:00,2026-03-02 09:00,J,,,,Laptop (S/N L-1),',
        "Acme,,RAM,,2,Installed,2026-03-02 09:00,,J,,,,'=PC (S/N P-1),", "Acme,,RAM,,3,Lost,2026-03-02 09:00,2026-03-02 09:00,J,,,,'=PC (S/N P-1),",
    ]);
    assert.deepEqual(lines(await jobsCsv(await seed.read((db) => jobReport(db, NO_JOB_FILTER, { lang: 'en', now, deleted: '' })), 'en')).sort(), [
        'J,RAM,Reusable,1,,2026-03-02 09:00,,60,Installed,,,Laptop (S/N L-1)', "J,RAM,Reusable,2,,2026-03-02 09:00,,60,Installed,Acme,,'=PC (S/N P-1)",
        "J,RAM,Reusable,3,,2026-03-02 09:00,2026-03-02 09:00,0,Lost,Acme,,'=PC (S/N P-1)", 'J,RAM,Reusable,4,,2026-03-02 09:00,2026-03-02 09:00,0,Returned,,,Laptop (S/N L-1)',
    ]);
    // Expected back from the client: a state of its own in both files, not for what was lost there or came out
    seed.run('UPDATE CheckoutRecords SET ComesBack = 1');
    const states = (of: readonly string[], at: number): string[] => of.map((line) => line.split(',')).map((cells) => `${cells[at - 5 < 0 ? 3 : 4]} ${cells[at]}`).sort();
    assert.deepEqual(states(lines(await jobsCsv(await seed.read((db) => jobReport(db, NO_JOB_FILTER, { lang: 'en', now, deleted: '' })), 'en')), 8), [' Expected back', ' Installed', ' Lost', ' Returned']);
    assert.deepEqual(states(lines(await checkoutsCsv(await seed.read((db) => checkoutList(db, filter, { zone: 'UTC', now, unknown: '' })), 'en')), 5), ['1 Installed', '2 Expected back', '3 Lost', '4 Returned']);
    assert.deepEqual(lines(await lostCsv((await seed.read((db) => lostReport(db, { unknown: '' }))).rows, 'en')), ["RAM,,,3,,Acme,J,2026-03-02 09:00,,,,,'=PC (S/N P-1)"]);
});

installs('a machine that was deleted since is no person and no client in the three lists: only its name is left (#11)', async (s) => {
    const NOW = Date.UTC(2026, 11, 20, 10), at = (minutes: number): { now: number } => ({ now: NOW + minutes * 60_000 }), J = { jobNumber: 'J' };
    s.client(4, null, 'Ada', 'Miller');
    s.client(5, null, 'Bea', null);
    const pc = s.clientMachine(4, 'PC', 'P1'), old = s.clientMachine(5, 'Old', 'O1'), { laptop, ram } = s, screws = s.consumable('Screws', 50);
    // Ada has a drill and screws were used, so they are hers; RAM was in her PC, in Bea's machine and in the laptop, and one is written off
    await s.move(list([row(s.drill('Drill', 1))], { ...J, clientId: 4 }), at(0));
    await s.book((c) => void consume(c, { itemId: screws, quantity: 40, notes: null, ...J }));
    for (const [i, into] of [{ intoClientMachineId: pc.id }, { intoClientMachineId: old.id }, { intoUnitId: laptop.unit }].entries()) {
        await s.move(list([row(ram, i + 1)], { ...J, ...into }), at(i + 1));
        const id = Number(s.recordsOf(ram).at(-1)!['Id']);
        if (i === 0) {
            await s.book((c) => markLost(c, id, null), at(20));
            await s.book((c) => writeOff(c, id, null), at(30));
        } else await s.book((c) => checkIn(c, id, null), at(10));
    }
    const lines = (parts: readonly string[], who: number, machine: number): string[][] => parts.join('').trimEnd().split('\n').slice(1).map((line) => line.split(','))
        .filter((cells) => cells.includes('RAM')).map((cells) => [cells[who]!, cells[machine]!]).sort();
    const filter = { show: 'All', clientId: null, text: null, from: null, to: null, onlyOverdue: false, withUsed: false, withInstalled: true } as const;
    const jobs = (client: string | null) => s.access.readPaged((db) => jobReport(db, { ...NO_JOB_FILTER, client }, { lang: 'en', now: NOW, deleted: '' }));
    const inFiles = async (): Promise<unknown> => [
        lines(await checkoutsCsv(await s.access.readPaged((db) => checkoutList(db, filter, { zone: 'UTC', now: NOW, unknown: '' })), 'en'), 1, 12),
        lines(await jobsCsv(await jobs(null), 'en'), 4, 11),
        lines(await lostCsv((await s.access.readPaged((db) => writtenOffReport(db, { from: null, to: null }, 'UTC', { unknown: '' }))).rows, 'en'), 4, 12),
    ];
    const all = [['', 'Laptop (S/N L1)'], ['', 'Old (S/N O1)'], ['', 'PC (S/N P1)']], wanted = [all, all, [['', 'PC (S/N P1)']]];
    assert.deepEqual(await inFiles(), wanted);
    const used = async (client: string): Promise<unknown[]> => (await jobs(client)).map((job) => [job.reusables.map((r) => r.itemName), job.consumables.map((c) => c.itemName)]);
    // Bea's machine is still known, so it is not only Ada's job
    assert.deepEqual(await used('miller'), [[['Drill', 'RAM'], []]]);
    await s.book((c) => deleteClientMachine(c, pc.id));
    await s.book((c) => deleteClient(c, 5));
    await s.book((c) => deleteItem(c, laptop.item));
    assert.equal(s.recordsOf(ram).filter((r) => r['InstalledInUnitId'] !== null || r['InstalledInClientMachineId'] !== null).length, 0);
    assert.deepEqual(await inFiles(), wanted);
    assert.deepEqual([await used('miller'), await used('pc'), await used('bea')], [[[['Drill'], ['Screws']]], [], []]);
});

/** The inventory file of a database, as the route makes it. */
const inventory = async (seed: Seed): Promise<string> =>
    (await seed.read(async (db) => inventoryCsv((await reportItems(db)).items, await itemTags(db), await serialNumbers(db)))).join('');

test('the inventory lists every item by name with its tags, always with commas and with the empty column for serial numbers', async (t) => {
    const seed = reportDb(t);
    seed.add('Categories', { Id: 1, Name: 'Tools, big' });
    for (const [Id, Name] of [[1, 'zebra'], [2, 'alpha; "b"'], [3, 'mid']] as const) seed.add('Tags', { Id, Name });
    seed.add('InventoryItems', reusable('drill', { Id: 1, Quantity: 5, MinimumQuantity: 1, SKU: 'DR-1', Location: 'A1', CategoryId: 1, ExpiryDate: '2026-04-05', Description: 'two\nlines', ScanWarning: 'say "hi"' }));
    seed.add('InventoryItems', { Id: 2, Name: 'Zange', Quantity: -3 });
    seed.add('InventoryItems', { Id: 3, Name: 'Äpfel', ItemType: KIT, CategoryId: 9 });
    seed.add('InventoryItems', { Id: 4, Name: 'Zange', SKU: '=1+1', Location: 'a;b', Description: '\rx', ScanWarning: 'y\rz' });
    for (const [InventoryItemId, TagId] of [[1, 3], [1, 1], [4, 2]] as const) seed.add('InventoryItemTags', { InventoryItemId, TagId });
    assert.equal(await inventory(seed), 'Type,Name,Quantity,MinimumQuantity,SKU,Location,Category,ExpiryDate,Description,ScanWarning,Tags,SerialNumbers\n'
        + 'Consumable,Zange,-3,0,,,,,,,,\n'
        + 'Consumable,Zange,0,0,\'=1+1,a;b,,,"\'\rx","y\rz","alpha; ""b""",\n'
        + 'Reusable,drill,5,1,DR-1,A1,"Tools, big",2026-04-05,"two\nlines","say ""hi""",zebra; mid,\n'
        + 'Kit,Äpfel,0,0,,,,,,,,\n');
});

test('the serial numbers of an item are in the last column in the order they were entered, without the removed ones', async (t) => {
    const seed = reportDb(t);
    const pieces = (InventoryItemId: number, ...serials: string[]): void =>
        seed.addAll('ItemUnits', serials.map((SerialNumber) => ({ InventoryItemId, SerialNumber, SerialKey: SerialNumber.toUpperCase() })));
    for (const [i, Name] of ['Amp', 'Beamer', 'Cable', 'Drill', 'Easel', 'Fan', 'Glue'].entries()) seed.add('InventoryItems', reusable(Name, { Id: i + 1, Quantity: 5 }));
    seed.add('InventoryItemTags', { InventoryItemId: 1, TagId: seed.add('Tags', { Name: 'loud' }) });
    pieces(1, 'FXC-2', 'fxc-1');
    pieces(2, '=1+1', '=2');
    // A comma inside a number, and a quotation mark
    pieces(3, 'A,1', 'B 27"');
    pieces(4, "'=7");
    pieces(5, '00012345678901234567');
    seed.add('ItemUnits', { InventoryItemId: 1, SerialNumber: 'OLD', SerialKey: 'OLD', RetiredAt: MONDAY });
    seed.add('ItemUnits', { InventoryItemId: 6, SerialNumber: 'GONE', SerialKey: 'GONE', RetiredAt: MONDAY, LeftStock: 1 });
    // An older release made the item a consumable, which has no pieces
    pieces(7, 'LEFT');
    seed.run('UPDATE InventoryItems SET ItemType = 0 WHERE Id = 7');
    assert.deepEqual((await inventory(seed)).split('\n').slice(1), [
        'Reusable,Amp,5,0,,,,,,,loud,FXC-2; fxc-1', "Reusable,Beamer,5,0,,,,,,,,'=1+1; =2", 'Reusable,Cable,5,0,,,,,,,,"A,1; B 27"""', "Reusable,Drill,5,0,,,,,,,,''=7",
        'Reusable,Easel,5,0,,,,,,,,00012345678901234567', 'Reusable,Fan,5,0,,,,,,,,', 'Consumable,Glue,5,0,,,,,,,,', '',
    ]);
});

test('the inventory names a location inside another one (#23) alone', async (t) => {
    const seed = reportDb(t);
    seed.add('InventoryItems', reusable('Drill', { Location: 'Box 7' }));
    for (const [Id, Name] of [[1, 'Shelf A'], [2, 'Box 7']] as const) seed.add('Locations', { Id, Name });
    const before = await inventory(seed);
    seed.run('UPDATE Locations SET ParentId = 1 WHERE Id = 2');
    assert.equal(await inventory(seed), before);
    assert.ok(before.includes('Reusable,Drill,0,0,,Box 7,'));
});

test('a long file comes in parts that end at line ends', async () => {
    const row: CheckoutRow = {
        id: 1, itemId: 1, itemName: 'Drill', itemLocation: null, sku: null, kitName: null, checkedOutBy: 'Sam', checkPlace: null, storedBy: 'Sam', clientId: null, clientName: null, quantity: 1,
        checkedOutAt: MONDAY, checkedInAt: null, writtenOffAt: null, writtenOffBy: null, jobNumber: null, notes: null, standing: 'Checked out', daysOut: 0, serial: null, installed: null, expectedBack: false, machine: null, service: null,
    };
    const parts = await checkoutsCsv(Array<CheckoutRow>(2_500).fill(row), 'en');
    assert.deepEqual(parts.map((p) => p.match(/\n/g)!.length), [1_000, 1_000, 501]);
    assert.ok(parts.every((p) => p.endsWith('\n')));
    assert.equal(parts.join('').split('\n')[2_500], ',Sam,Drill,,1,Checked out,2026-03-02 09:00,,,,,,,');
    assert.equal((await checkoutsCsv([], 'en')).length, 1);
});

test('a file is named after what it holds and the day', () => {
    assert.equal(fileName('written-off', '2026-03-02'), 'written-off-2026-03-02.csv');
});

// The records and the rows they were taken from (tests/contract/writes/reports-csv.mjs). Only the files that show
// nothing but those rows can be built again here: the database of the contract test holds others too.
const RECORDED = ['checkouts-client', 'checkouts-from-to', 'checkouts-text-signs', 'jobs-client', 'jobs-job', 'jobs-unused', 'jobs-gone', 'jobs-hostile',
    'lost-written-off-march', 'lost-written-off-october'];
const ZONE = 'Europe/Berlin';

interface RecordedCase { readonly name: string; readonly path: string; readonly lang: string; readonly maskColumns?: readonly string[] }

/** The file of an export's address: its name without the day, and its parts. */
async function exported(seed: Seed, { path, lang }: RecordedCase, now: number): Promise<[Parameters<typeof fileName>[0], string[]]> {
    const url = new URL(path, 'http://127.0.0.1');
    const query = reportQuery(url.href, { roles: ['Admin'], modules: Object.fromEntries(MODULES.map((m) => [m.key, true])), reconcile: true, conditions: [], services: false, software: false }, today(ZONE, now));
    const unknown = textsOf(lang).t('Unknown');
    switch (url.searchParams.get('handler')) {
        case 'ExportCheckoutsCsv':
            return ['checkouts', await checkoutsCsv(await seed.read((db) => checkoutList(db, query.checkouts, { zone: ZONE, now, unknown })), lang)];
        case 'ExportJobsCsv':
            return ['jobs', await jobsCsv(await seed.read((db) => jobReport(db, query.jobs, { lang, now, deleted: textsOf(lang).t('Deleted item') })), lang)];
        case 'ExportLostCsv': {
            const { writtenOff } = query.lost;
            const { rows } = await seed.read((db) => (writtenOff ? writtenOffReport(db, query.lost, ZONE, { unknown }) : lostReport(db, { unknown })));
            return [writtenOff ? 'written-off' : 'lost', await lostCsv(rows, lang)];
        }
        default:
            throw new Error(`no export: ${path}`);
    }
}

for (const lang of LANGUAGES)
    test(`the files are the recorded ones, byte for byte (${lang})`, async (t) => {
        const now = Date.now();
        const { default: cases } = await contract('writes/reports-csv.mjs') as { default: RecordedCase[] };
        const { reportRows } = await contract('lib/report-fixtures.mjs');
        const { bytesAnswer } = await contract('lib/csv-records.mjs');
        const seed = reportDb(t);
        for (const [table, rows] of Object.entries(reportRows({ now: new Date(now) }).rows as Record<string, Values[]>))
            seed.addAll(table as Parameters<Seed['addAll']>[0], rows);
        for (const name of RECORDED) {
            const wanted = cases.find((c) => c.name === `rc-${name}-${lang}`);
            assert.ok(wanted !== undefined, name);
            const [kind, parts] = await exported(seed, wanted, now);
            const response = await new Hono().get('/', (c) => csvDownload(c, fileName(kind, today(ZONE, now)), parts)).request('/');
            const answer = bytesAnswer({ status: response.status, headers: response.headers, bytes: new Uint8Array(await response.arrayBuffer()) },
                { maskColumns: wanted.maskColumns });
            assert.deepEqual(answer, recorded('writes-reports-csv', `${wanted.name}|admin|${lang}`), wanted.name);
        }
    });
