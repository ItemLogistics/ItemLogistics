// What was written off without being lost (#455, src/stock/write-off.ts) for everything that reads the checkouts: only the list of what was written off, its
// file, the log and the card of the removed piece know of it. They say where it was, never that it was lost or that somebody had it. Every list of people, clients
// and jobs is as it was before, and what was in check there is not any more.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { SERVER } from '../src/audit/who.ts';
import { dashboardSummary } from '../src/modules/dashboard/summary.ts';
import { jobHistory } from '../src/modules/jobs/job-history.ts';
import { checkoutsCsv, lostCsv } from '../src/modules/reports/csv.ts';
import { checkoutList, type CheckoutFilter } from '../src/modules/reports/data/checkout-list.ts';
import { jobReport, NO_JOB_FILTER } from '../src/modules/reports/data/jobs.ts';
import { lostReport, writtenOffReport } from '../src/modules/reports/data/lost.ts';
import { pieceList } from '../src/modules/reports/data/pieces.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { overdueItems } from '../src/stock/due.ts';
import { deleteItem } from '../src/stock/item-delete.ts';
import { deleteLocation, setCheckPlace } from '../src/stock/locations.ts';
import { checkOut } from '../src/stock/records.ts';
import { itemStatus } from '../src/stock/status.ts';
import { writeOffFromShelf, writeOffInCheck } from '../src/stock/write-off.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { list, row } from './scan-helpers.ts';
import { NOW } from './signin-helpers.ts';
import { rows, sql } from './stock-helpers.ts';
import { addClient } from './stock-read-helpers.ts';
import { pieces } from './unit-helpers.ts';

const HOUR = 3_600_000, LATE = { now: NOW + 2 * HOUR }, END = NOW + 40 * 24 * HOUR, GERMAN = (place: string | null): string => `In Prüfung: ${place ?? ''}`;
const ALL: CheckoutFilter = { show: 'All', clientId: null, text: null, from: null, to: null, onlyOverdue: false, withUsed: true, withInstalled: true };
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_, v: unknown) => (typeof v === 'bigint' ? String(v) : v)));

/** Five drills, A, B and C with a number. Sam had A for the client Acme and a job and brought it back, Kim has one. B and two without a number are in check. */
async function story(t: TestContext) {
    const s = pieces(t);
    for (const name of ['jobs', 'reports', 'search', 'search.closed', 'search.log']) sql(s.file, 'INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, ?)', `module.${name}${name.includes('.') ? '' : '.enabled'}`, 'true', '2026-01-01 00:00:00');
    addClient(s.file, 7, 'Acme', null);
    const drill = s.drill('Drill', 6), [a, b, c] = ['A', 'B', 'C'].map((serial) => s.add(drill, serial)) as [number, number, number];
    const { record: { id: first } } = await s.book((change) => checkOut(change, { itemId: drill, checkedOutBy: 'Acme', quantity: 1, notes: 'for the roof', clientId: 7, jobNumber: 'J-9', unitId: a }));
    await s.back(first);
    await s.move(list([row(drill, 1, { unitId: b })], { locationId: s.returns }));
    const numbered = Number(s.recordsOf(drill).at(-1)!['Id']);
    await s.check(drill, 2);
    const without = Number(s.recordsOf(drill).at(-1)!['Id']);
    await s.book((change) => checkOut(change, { itemId: drill, checkedOutBy: 'Kim', quantity: 1, notes: null, jobNumber: 'J-9' }));
    const inCheck = (recordId: number, quantity: number, there: number, unitId: number | null = null) =>
        s.book((change) => writeOffInCheck(change, { recordId, quantity, notes: 'cracked', unitId, placeId: s.returns, inCheck: there }), LATE);
    return { ...s, drill, a, b, c, writeOffAll: async (): Promise<void> => {
        await s.book((change) => writeOffFromShelf(change, { unitId: a, recordId: null, notes: 'motor burnt out' }), LATE);
        await inCheck(numbered, 1, 1);
        await inCheck(without, 1, 2, 0);
    } };
}
type Story = Awaited<ReturnType<typeof story>>;

const lists = (s: Story, filter: Partial<CheckoutFilter>) => s.access.readPaged((db) => checkoutList(db, { ...ALL, ...filter }, { zone: 'UTC', now: END, unknown: 'Unknown', holder: GERMAN }));

/** What the lists of people, clients and jobs say. */
async function people(s: Story): Promise<unknown> {
    const shows = ['People', 'Returned', 'Lost', 'WrittenOff', 'Installed'] as const;
    const summary = await dashboardSummary(s.access, { now: END, zone: 'UTC', hosted: false, maintenance: true, unknown: 'Unknown' });
    const jobs = (client: string | null) => s.access.readPaged((db) => jobReport(db, { ...NO_JOB_FILTER, client, show: 'All' }, { lang: 'en', now: END, deleted: '' }));
    return plain({
        shows: await Promise.all(shows.map((show) => lists(s, { show }))), all: (await lists(s, {})).filter((r) => r.standing !== 'In check'), client: await lists(s, { clientId: 7 }), byText: await lists(s, { text: 'acme' }),
        jobs: [await jobs(null), await jobs('acme')], history: s.read((db) => jobHistory(db, s.drill)),
        lost: await s.access.readPaged((db) => lostReport(db, { unknown: 'Unknown' })), overdue: [...await s.access.readPaged((db) => overdueItems(db, END))],
        dashboard: [summary.checkedOutCount, summary.overdue, summary.otherOut, summary.lost],
    });
}

/** The answer to a request of a role, as text; of a page its main part, without markup. */
async function get(s: Story, path: string, lang = 'en', role = 'Admin'): Promise<string> {
    const key = 'direct-test-'.padEnd(43, 'k');
    const res = await createApp(key, texts, () => {}, { assets, db: s.access, now: () => END }).request(path, { headers: {
        [KEY_HEADER]: key, [CULTURE_HEADER]: lang, [ROLES_HEADER]: role, [SHELL_HEADER]: encodeShell(shell({ user: {}, path: '/', returnUrl: '%2F' })),
    } });
    assert.equal(res.status, 200, path);
    const text = await res.text();
    return !text.includes('<main') ? text : text.slice(text.indexOf('<main')).replace(/<script[\s\S]*?<\/script>|<[^>]+>/g, ' ').replaceAll('&#xFC;', 'ü').replace(/\s+/g, ' ');
}

test('the lists of people, clients, jobs, lost pieces and the dashboard are as before; what is in check is one place less', async (t) => {
    const s = await story(t), before = await people(s), checks = async (): Promise<number[]> => (await lists(s, { show: 'InCheck' })).map((r) => r.quantity).sort();
    const client = await get(s, '/api/clients/7/history'), files = async (): Promise<string[]> => Promise.all([get(s, '/api/clients/7/history.csv'), get(s, '/Reports?handler=ExportJobsCsv&show=All')]);
    const written = await files();
    assert.deepEqual(await checks(), [1, 2]);
    await s.writeOffAll();
    s.sound();
    assert.deepEqual(await people(s), before);
    assert.equal(await get(s, '/api/clients/7/history'), client);
    assert.deepEqual(await files(), written);
    assert.deepEqual([await checks(), s.counters(s.drill)], [[1], { quantity: 3, checkedOut: 2, lost: 0 }]);
    const { activeCheckouts, lostCheckouts } = plain(s.read((db) => itemStatus(db, s.drill))) as Record<string, { checkedOutBy: string; quantity: number }[]>;
    assert.deepEqual([activeCheckouts!.map((r) => [r.checkedOutBy, r.quantity]).sort(), lostCheckouts], [[['In check: Returns', 1], ['Kim', 1]], []]);
    // Whoever is not in the list of the pieces any more has nobody and no place there
    assert.deepEqual((await s.access.readPaged((db) => pieceList(db, { text: null, onlyNumbered: false, condition: null }, 'en'))).map((r) => r.serial), ['C']);
});

test('the report of what was written off says where it was, in both languages, and no day it was lost', async (t) => {
    const s = await story(t);
    await s.writeOffAll();
    const said = async (holder?: typeof GERMAN) => (await s.access.readPaged((db) => writtenOffReport(db, { from: null, to: null }, 'UTC', { unknown: 'Unknown', ...(holder && { holder }) }))).rows;
    const told = (await said(GERMAN)).map((r) => [r.serial ?? '-', r.lastCheckedOutBy, r.quantity, r.clientName, r.jobNumber, r.direct, r.writtenOffBy, r.notes]);
    assert.deepEqual(told.toSorted((x, y) => String(x[0]).localeCompare(String(y[0]))), [['-', 'In Prüfung: Returns', 1, null, null, true, 'alex', 'cracked'], ['A', '', 1, null, null, true, 'alex', 'motor burnt out'],
        ['B', 'In Prüfung: Returns', 1, null, null, true, 'alex', 'cracked']]);
    const lines = (await lostCsv(await said(), 'en')).join('').trimEnd().split('\n');
    assert.deepEqual(lines[0], 'Item,SKU,Location,Quantity,LastWith,Client,Job,Lost (UTC),WrittenOff (UTC),WrittenOffBy,Notes,SerialNumber,Machine');
    assert.deepEqual(lines.slice(1).toSorted(), ['Drill,,Shelf A,1,In check: Returns,,,,2026-12-15 14:00,alex,cracked,,', 'Drill,,Shelf A,1,In check: Returns,,,,2026-12-15 14:00,alex,cracked,B,',
        'Drill,,Shelf A,1,On the shelf,,,,2026-12-15 14:00,alex,motor burnt out,A,']);
    const page = (lang: string): Promise<string> => get(s, '/Reports?tab=lost&show=writtenoff&from=2026-12-15&to=2026-12-15', lang);
    const english = await page('en'), german = await page('de');
    for (const text of ['On the shelf', 'In check: Returns', 'S/N A', 'S/N B', 'motor burnt out']) assert.ok(english.includes(text), `${text}: ${english}`);
    assert.ok(german.includes('Auf Lager') && german.includes('In Prüfung: Returns') && !german.includes('On the shelf'), german);
    // The files are not translated
    assert.match(await get(s, '/Reports?handler=ExportLostCsv&show=writtenoff&from=2026-12-15&to=2026-12-15', 'de'), /;On the shelf;;;;/);
    // Only in the period of its day
    assert.ok(!(await get(s, '/Reports?tab=lost&show=writtenoff&from=2026-12-16&to=2026-12-31')).includes('S/N A'));
});

test('the log and the search say that it was written off, and no search finds it as somebody\'s checkout', async (t) => {
    const s = await story(t);
    await s.writeOffAll();
    assert.deepEqual(s.details().slice(-3), ["1x 'Drill (S/N A)' written off from the shelf, quantity is now 5", "1x 'Drill (S/N B)' written off from check at 'Returns', quantity is now 4",
        "1x 'Drill' written off from check at 'Returns', quantity is now 3"]);
    assert.ok((await get(s, '/Reports?tab=activity&from=2026-12-15&to=2026-12-16', 'de')).includes('1x „Drill (S/N A)“ vom Lager abgeschrieben, die Menge ist jetzt 5'));
    const until = Date.now() + 60_000;
    interface Past { on: boolean; checkouts: { id: number; checkedOutBy: string }[] | null }
    const past = async (q: string): Promise<Past> => JSON.parse(await get(s, `/api/search/past?q=${q}`)) as Past;
    await s.access.write(SERVER, () => undefined);
    while (!(await past('acme')).on || !((await past('acme')).checkouts ?? []).length) {
        assert.ok(Date.now() < until, 'the index is not ready after a minute');
        await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.deepEqual((await past('acme')).checkouts!.map((r) => r.checkedOutBy), ['Acme']);
    for (const q of ['cracked', 'burnt', 'returns']) assert.deepEqual((await past(q)).checkouts, [], q);
});

test('the card of the removed piece: its history says that it was written off, and names nobody for it', async (t) => {
    const s = await story(t);
    await s.writeOffAll();
    const history = (unit: number) => (plain(s.read((db) => itemStatus(db, s.drill, 'number', unit))) as { unit: { state: string; history: { checkedOutBy: string; direct?: true; check?: { name: string } }[] } }).unit;
    assert.deepEqual([history(s.a).state, history(s.a).history.map((r) => [r.checkedOutBy, r.direct])], ['removed', [['', true], ['Acme', undefined]]]);
    assert.deepEqual(history(s.b).history.map((r) => [r.checkedOutBy, r.direct, r.check?.name]), [['In check: Returns', true, 'Returns']]);
});

test('its check place can be switched off or deleted, and its item too, as nothing is held by what is gone', async (t) => {
    const s = await story(t);
    await s.writeOffAll();
    const open = Number(s.recordsOf(s.drill).find((r) => r['CheckedInAt'] === null && String(r['CheckedOutBy']).startsWith('In check'))!['Id']);
    await s.back(open);
    await s.book((c) => setCheckPlace(c, s.returns, false, null));
    await s.book((c) => deleteLocation(c, s.returns, 0));
    s.sound();
    // The one that Kim has comes back, then the item can go with all of its records
    await s.back(Number(s.recordsOf(s.drill).find((r) => r['CheckedOutBy'] === 'Kim')!['Id']));
    await s.book((c) => deleteItem(c, s.drill));
    assert.deepEqual([rows(s.file, 'SELECT * FROM CheckoutRecords'), rows(s.file, 'SELECT * FROM ItemUnits')], [[], []]);
    s.sound();
});

test('the file of the checkouts ends with the check place, only for what is in check, whatever its name', async (t) => {
    const s = await story(t), odd = s.shelf('=1+1; "x", <b>');
    sql(s.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (?)', odd);
    await s.move(list([row(s.drill, 1, { unitId: s.c })], { locationId: odd }));
    const [header, ...lines] = (await checkoutsCsv(await lists(s, {}), 'en')).join('').trimEnd().split('\n');
    assert.ok(header!.endsWith(',SerialNumber,Machine,CheckPlace'));
    assert.deepEqual(lines.map((line) => [line.split(',')[5], line.replace(/^(?:[^,]*,){13}/, '')]).toSorted((a, b) => String(a).localeCompare(String(b))),
        [['Checked out', ''], ['In check', '"\'=1+1; ""x"", <b>"'], ['In check', 'Returns'], ['In check', 'Returns'], ['Returned', '']].toSorted((a, b) => String(a).localeCompare(String(b))));
});
