// Reports > Software (#459): a row for each software and licence and each device it is on, and one for what is on none; the filter of its own page, with a text that finds
// a device too; the page with it, its print and its file; who has them, and that the key and the notes are in none of them.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { softwareList, type SoftwareFilter } from '../src/modules/reports/data/software.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { listSoftware } from '../src/stock/software-read.ts';
import { devicesWith } from '../src/stock/software-devices.ts';
import { accessTo, alter, onPrepare, type At } from './any-db.ts';
import { installs, type Fixture } from './machine-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { reportDb, reusable, textsOf } from './report-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { rows as rowsOf, sql } from './stock-helpers.ts';

const KEY = 'reports-software-'.padEnd(43, 'k'), NOW = Date.UTC(2026, 11, 28, 12), TODAY = '2026-12-28', ALL: SoftwareFilter = { text: null, kind: 'all', show: 'all' };
const HEADS = 'Kind,Name,Version,Seats,Used,End,NextCheck,State,Item,SKU,SerialNumber,Location,With';
/** Each answer has tokens of its own. */
const TOKENS = /(?<=")[\w-]{60,}(?=")/g;

const set = (file: At, key: string, value: string): void => {
    rowsOf(file, 'DELETE FROM AppSettings WHERE "Key" = ? RETURNING Id', key);
    sql(file, `INSERT INTO AppSettings ("Key", "Value", UpdatedAt) VALUES (?, ?, '2026-01-01 00:00:00')`, key, value);
};
const turn = (file: At, on: boolean): void => set(file, 'module.software.enabled', String(on));
const visit = (file: At) => async (query: string, { lang = 'en', roles = 'Viewer' } = {}): Promise<{ status: number; text: string; name: string | null }> => {
    const app = createApp(KEY, texts, () => undefined, { assets, db: accessTo(file), now: () => NOW });
    const frame = encodeShell(shell({ user: {}, path: '/Reports', returnUrl: '%2FReports'}));
    const res = await app.request(new Request(`http://node/Reports${query}`, { headers: { [KEY_HEADER]: KEY, [CULTURE_HEADER]: lang, [ROLES_HEADER]: roles, [SHELL_HEADER]: frame } }));
    return { status: res.status, name: /filename=([^;]*)/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? null, text: Buffer.from(await res.arrayBuffer()).toString('utf8').replace(/^\ufeff/, '').replace(TOKENS, '') };
};
const textIn = (markup: string): string => markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const cells = (page: string): string[][] => [...(page.split('<tbody id="rsw-tbody">')[1] ?? '').split('</tbody>')[0]!.matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)]
    .map((tr) => [...tr[1]!.matchAll(/<td[^>]*>(.*?)<\/td>/gs)].map((td) => textIn(td[1]!)));
const linkOf = (page: string): string => page.match(/<a href="\/Reports(\?handler=[^"]*)" class="btn il-btn">/)![1]!.replaceAll('&amp;', '&');
const lines = async (get: ReturnType<typeof visit>, query: string, lang = 'en'): Promise<string[]> => {
    const { status, text } = await get(query, { lang });
    assert.equal(status, 200, query);
    return text.trimEnd().split('\n');
};

interface Entry { readonly version?: string; readonly seats?: number; readonly ends?: string; readonly check?: string; readonly on?: readonly number[] }
/** With a key and notes, which nothing here may show. */
function entry(file: At, id: number, name: string, { version, seats, ends, check, on = [] }: Entry = {}): void {
    sql(file, `INSERT INTO SoftwareEntries (Id, Name, Version, Seats, LicenceKey, EndsOn, CheckEvery, CheckUnit, NextCheckOn, Notes, CreatedAt, UpdatedAt)
        VALUES (?, ?, ?, ?, 'KEYMARK-1', ?, ?, ?, ?, 'NOTEMARK', '2026-11-01 00:00:00', '2026-11-01 00:00:00')`, id, name, version ?? null, seats ?? null, ends ?? null, check === undefined ? null : 6, check === undefined ? null : 1, check ?? null);
    for (const unit of on) sql(file, "INSERT INTO DeviceSoftware (SoftwareId, UnitId, CreatedAt) VALUES (?, ?, '2026-12-01 08:00:00')", id, unit);
}

/** Four drills with an entry each way they can stand, and entries of every state. */
async function seeded(s: Fixture): Promise<Record<'d1' | 'd2' | 'd3' | 'd4' | 'drill', number>> {
    s.client(4, null, 'Ada', 'Miller');
    const drill = s.drill('Drill', 5), shelf = s.shelf('Shelf B'), pc = s.clientMachine(4, 'PC', 'P1');
    sql(s.file, 'UPDATE InventoryItems SET SKU = ? WHERE Id = ?', 'DR-1', drill);
    const [d1, d2, d3, d4] = ['D1', 'D2', 'D3', 'D4'].map((serial) => s.add(drill, serial, { AssetNumber: `INV-${serial}`, AssetKey: `INV-${serial}` })) as [number, number, number, number];
    await s.place(drill, d1, shelf);
    await s.out(drill, d2, { by: 'Bob' });
    await s.move(list([row(drill, 1, { unitId: d3 })], { locationId: s.returns }));
    await s.move(list([row(drill, 1, { unitId: d4 })], { intoClientMachineId: pc.id }));
    turn(s.file, true);
    entry(s.file, 1, 'Debian', { version: '13', ends: '2028-06-30', on: [d1, d2] });
    entry(s.file, 2, 'Adobe CC', { seats: 5, ends: '2027-01-15', check: '2026-12-01', on: [d2, d3] });
    entry(s.file, 3, 'Backup', { seats: 2 });
    entry(s.file, 4, 'Old', { seats: 1, ends: '2026-12-01' });
    entry(s.file, 5, 'Older', { version: '1', ends: '2025-01-01', on: [d4] });
    return { d1, d2, d3, d4, drill };
}
const listOf = (file: At, filter: Partial<SoftwareFilter> = {}): Promise<string[]> => accessTo(file).readPaged(async (db) =>
    (await softwareList(db, { ...ALL, ...filter }, TODAY, textsOf('en'))).map(({ label, device }) => (device === null ? label : `${label} on ${device.serialNumber}`)));

installs('a row for each entry and device, one for what is on none, and what each filter leaves', async (s) => {
    const { d1 } = await seeded(s);
    const every = ['Adobe CC on D2', 'Adobe CC on D3', 'Backup', 'Debian 13 on D1', 'Debian 13 on D2', 'Old', 'Older 1 on D4'];
    assert.deepEqual([...await listOf(s.file)].sort(), every);
    for (const [filter, left] of [
        // As on the page of the module: what has expired and is on no device is left out
        [{ show: 'current' }, every.filter((one) => one !== 'Old')], [{ kind: 'licence' }, ['Adobe CC on D2', 'Adobe CC on D3', 'Backup', 'Old']], [{ kind: 'software' }, ['Debian 13 on D1', 'Debian 13 on D2', 'Older 1 on D4']],
        [{ show: 'free' }, ['Adobe CC on D2', 'Adobe CC on D3', 'Backup']], [{ show: 'expired' }, ['Old', 'Older 1 on D4']],
        [{ show: 'due' }, ['Adobe CC on D2', 'Adobe CC on D3', 'Old', 'Older 1 on D4']],
        // The text finds an entry with all its devices, or the devices themselves: by item, SKU, serial number, place, a place around it, and who has it
        [{ text: 'debian 13' }, ['Debian 13 on D1', 'Debian 13 on D2']], [{ text: 'd2' }, ['Adobe CC on D2', 'Debian 13 on D2']], [{ text: 'dr-1' }, every.filter((one) => one.includes(' on '))], [{ text: 'shelf b' }, ['Debian 13 on D1']],
        [{ text: 'BOB' }, ['Adobe CC on D2', 'Debian 13 on D2']], [{ text: 'miller' }, ['Older 1 on D4']], [{ text: 'returns' }, ['Adobe CC on D3']], [{ text: 'inv-d1' }, []], [{ text: 'KEYMARK' }, []], [{ text: 'NOTEMARK' }, []],
        [{ text: 'bob', kind: 'licence' }, ['Adobe CC on D2']],
    ] as const) assert.deepEqual([...await listOf(s.file, filter)].sort(), left, JSON.stringify(filter));
    entry(s.file, 6, 'Nagios', { on: [d1] });
    entry(s.file, 7, 'Spare');
    assert.deepEqual([await listOf(s.file, { show: 'noend' }), await listOf(s.file, { show: 'unused' })], [['Nagios on D1'], ['Spare']], 'of software alone, as there');
    set(s.file, 'module.asset-number.enabled', 'true');
    assert.deepEqual(await listOf(s.file, { text: 'inv-d1' }), ['Debian 13 on D1', 'Nagios on D1'], 'the additional number while its module is on');
    // A piece that was removed has none, and an entry is not lost with its last device
    sql(s.file, "UPDATE ItemUnits SET RetiredAt = '2026-12-02 08:00:00' WHERE Id = ?", d1);
    assert.deepEqual(await listOf(s.file, { text: 'debian' }), ['Debian 13 on D2']);
    sql(s.file, 'DELETE FROM DeviceSoftware WHERE SoftwareId = 1');
    assert.deepEqual(await listOf(s.file, { text: 'debian' }), ['Debian 13']);
});

installs('a device is said as the page of the module says it, in the language of the reader, and one with two open records is there once', async (s) => {
    const { d2, drill } = await seeded(s);
    // Only a damaged database can have two
    alter(s.file, 'DROP INDEX "IX_CheckoutRecords_UnitId_Open"');
    sql(s.file, "INSERT INTO CheckoutRecords (InventoryItemId, UnitId, CheckedOutBy, Quantity, CheckedOutAt, IsLost) VALUES (?, ?, 'Kim', 1, '2026-12-20 08:00:00', 0)", drill, d2);
    for (const lang of ['en', 'de']) {
        const t = textsOf(lang);
        const [rows, pages] = await accessTo(s.file).readPaged(async (db) => [await softwareList(db, ALL, TODAY, t), new Map(listSoftware(db).map((one) => [one.id, devicesWith(db, t.t, one.id)]))] as const);
        for (const [id, devices] of pages)
            assert.deepEqual(rows.flatMap((r) => (r.id === id && r.device !== null ? [[r.device.unitId, r.device.item, r.device.serialNumber, r.device.holder(t.t)]] : [])), devices.map((d) => [d.unitId, d.item, d.serialNumber, d.holder]), `${lang} ${id}`);
    }
    assert.equal((await listOf(s.file, { text: 'kim' })).length, 2);
    sql(s.file, "DELETE FROM CheckoutRecords WHERE CheckedOutBy = 'Kim'");
});

installs('the page: its columns, the form, what is printed of the filter, and a file with the same rows', async (s) => {
    const { d1, d2 } = await seeded(s);
    const get = visit(s.file), { text: page } = await get('?tab=software');
    const find = (rows: string[][], ...words: string[]): string[] => rows.find((r) => words.every((word) => r.join(' ').includes(word)))!;
    assert.deepEqual(find(cells(page), 'Adobe', 'D2'), ['Adobe CC Licence', '3 of 5 free', 'Jan 15, 2027 Expiring soon', 'Dec 1, 2026 Overdue', 'Drill DR-1', 'D2', 'Shelf A', 'Bob']);
    assert.deepEqual(find(cells(page), 'Backup'), ['Backup Licence', '2 of 2 free', 'No end', '-', 'On no device', '-', '-', '-']);
    assert.deepEqual(find(cells(page), 'Older').slice(1, 3), ['-', 'Jan 1, 2025 Expired']);
    assert.ok(textIn(page).includes('4 entries · on 4 devices') && page.includes('Filter: Show: Not expired or still on a device'), 'what paper says');
    assert.equal(linkOf(page), '?handler=ExportSoftwareCsv&q=&kind=all&show=current');
    assert.ok(!page.includes('class="btn il-btn">Clear</a>'));
    // More devices than seats, and a check whose day has come or is today; of software on no device none is due, as on the page of the module
    entry(s.file, 6, 'Tight', { seats: 1, check: TODAY, on: [d1, d2] });
    entry(s.file, 7, 'Unused', { version: '2', check: '2026-12-01' });
    entry(s.file, 8, 'Used', { version: '2', check: '2026-12-01', on: [d1] });
    const more = cells((await get('?tab=software&show=all')).text);
    assert.deepEqual([find(more, 'Tight').slice(1, 4), find(more, 'Unused').slice(1, 5), find(more, 'Used 2').slice(1, 4)],
        [['2 of 1 seats used', 'No end', 'Dec 28, 2026 Check due'], ['-', 'Not entered', 'Dec 1, 2026', 'On no device'], ['-', 'Not entered', 'Dec 1, 2026 Overdue']]);
    sql(s.file, 'DELETE FROM DeviceSoftware WHERE SoftwareId > 5');
    sql(s.file, 'DELETE FROM SoftwareEntries WHERE Id > 5');
    const { text: german } = await get('?tab=software&kind=licence&show=due&q=bob', { lang: 'de' });
    assert.deepEqual(cells(german), [['Adobe CC Lizenz', '3 von 5 frei', '15. Jan. 2027 Läuft bald ab', '1. Dez. 2026 Überfällig', 'Drill DR-1', 'D2', 'Shelf A', 'Bob']]);
    assert.ok(german.includes('value="bob"') && german.includes('<option value="licence" selected="selected">') && german.includes('<option value="due" selected="selected">'));
    for (const query of ['', '&show=all', '&kind=software', '&show=free&q=d2', '&kind=nope&show=nope', '&show=expired']) {
        const { text } = await get(`?tab=software${query}`);
        assert.deepEqual((await lines(get, linkOf(text))).slice(1).map((l) => l.split(',')[10] || '-'), cells(text).map((r) => r[5]), query);
    }
    const { text: none } = await get('?tab=software&q=nothing');
    assert.ok(none.includes('Nothing matches the filter.') && !none.includes('rsw-tbody') && none.includes('class="btn il-btn">Clear</a>'));
    set(s.file, 'module.asset-number.enabled', 'true');
    assert.deepEqual(find(cells((await get('?tab=software')).text), 'Debian', 'D1').slice(5, 7), ['D1', 'INV-D1']);
    for (const text of [page, german, (await get('?tab=software&show=all', { roles: 'Admin' })).text]) assert.ok(!/KEYMARK|NOTEMARK|hasKey/.test(text), 'neither the key nor the notes');
});

installs('its file: English headings and states in every language, the additional number while its module is on, a formula is guarded, and no key', async (s) => {
    const { d1 } = await seeded(s), get = visit(s.file), address = '?handler=ExportSoftwareCsv&show=all';
    const all = await lines(get, address);
    assert.equal(all[0], HEADS);
    assert.deepEqual(all.slice(1).sort(), [
        'Licence,Adobe CC,,5,2,2027-01-15,2026-12-01,Expiring soon,Drill,DR-1,D2,Shelf A,Bob', 'Licence,Adobe CC,,5,2,2027-01-15,2026-12-01,Expiring soon,Drill,DR-1,D3,Shelf A,In check: Returns',
        'Licence,Backup,,2,0,,,Current,,,,,', 'Licence,Old,,1,0,2026-12-01,,Expired,,,,,',
        'Software,Debian,13,,2,2028-06-30,,Current,Drill,DR-1,D1,Shelf B,', 'Software,Debian,13,,2,2028-06-30,,Current,Drill,DR-1,D2,Shelf A,Bob',
        'Software,Older,1,,1,2025-01-01,,Expired,Drill,DR-1,D4,Shelf A,"Installed in PC (S/N P1), with client Ada Miller"',
    ].sort());
    assert.deepEqual(await lines(get, address, 'de'), all.map((line) => line.replaceAll(/,(?! )/g, ';')), 'the separator of the language, and nothing else of it');
    assert.equal((await get(address)).name, 'software-2026-12-28.csv');
    set(s.file, 'module.asset-number.enabled', 'true');
    set(s.file, 'module.asset-number.name', '=Nr');
    entry(s.file, 6, '=1+1', { version: '@x', on: [d1] });
    const some = await lines(get, `${address}&q=${encodeURIComponent('=1+1')}`);
    assert.deepEqual(some, ["Kind,Name,Version,Seats,Used,End,NextCheck,State,Item,SKU,SerialNumber,'=Nr,Location,With", "Software,'=1+1,'@x,,1,,,Current,Drill,DR-1,D1,INV-D1,Shelf B,"]);
    assert.ok(!/KEYMARK|NOTEMARK|haskey/i.test((await get(address, { roles: 'Admin' })).text), 'nor for an admin');
});

test('without the module, and without an entry, there is no such tab and no such file; with one the readers of the reports have both', async (t) => {
    const seed = reportDb(t), get = visit(seed.file), nothing = async (why: string): Promise<void> => {
        for (const roles of ['Admin', 'Manager', 'Viewer']) {
            const { text } = await get('?tab=software', { roles }), csv = await get('?handler=ExportSoftwareCsv', { roles });
            assert.deepEqual([text.includes('id="stock-tbody"'), text.includes('tab=software'), text.includes('ExportSoftwareCsv'), csv.status, csv.text], [true, false, false, 404, ''], `${why} ${roles}`);
        }
    };
    await nothing('off, no entry');
    turn(seed.file, true);
    await nothing('on, no entry');
    entry(seed.file, 1, 'Debian');
    for (const [roles, status] of [['Admin', 200], ['Manager', 200], ['Viewer', 200], ['Staff', 403]] as const)
        assert.deepEqual([(await get('?tab=software', { roles })).status, (await get('?handler=ExportSoftwareCsv', { roles })).status], [status, status], roles);
    assert.ok((await get('')).text.includes('href="/Reports?tab=software"'));
    turn(seed.file, false);
    await nothing('off, with an entry');
});

test('however many entries and devices there are, the list is read with the same number of statements', async (t) => {
    const count = async (entries: number, devices: number): Promise<number> => {
        const seed = reportDb(t);
        seed.add('InventoryItems', reusable('Laptop', { Id: 1, Quantity: devices, Location: 'Shelf' }));
        seed.addAll('ItemUnits', Array.from({ length: devices }, (_, i) => ({ Id: i + 1, InventoryItemId: 1, SerialNumber: `S${i}`, SerialKey: `S${i}` })));
        seed.addAll('SoftwareEntries', Array.from({ length: entries }, (_, i) => ({ Id: i + 1, Name: `App ${i}` })));
        seed.addAll('DeviceSoftware', Array.from({ length: entries * devices }, (_, i) => ({ SoftwareId: 1 + i % entries, UnitId: 1 + Math.floor(i / entries) })));
        let asked = 0;
        const stop = onPrepare(() => { asked++; });
        try {
            assert.equal((await listOf(seed.file)).length, entries * devices);
        } finally {
            stop();
        }
        return asked;
    };
    assert.equal(await count(20, 15), await count(2, 3));
});
