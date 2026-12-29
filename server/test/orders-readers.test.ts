// What is set aside in a prepared order (#454) for everything that reads the stock: the answers about an item, its pieces and a location, the label, the dashboard, the
// Inventory page, what expires, the valuation, the reports with their files, the log and the search. Each says in which order it is, and nobody has it, nothing is
// in check and nothing is overdue because of it. Once the order is over every one of them is as it was before. orders-lists.test.ts has the names and the lists with many.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { dashboardSummary } from '../src/modules/dashboard/summary.ts';
import { findItems } from '../src/modules/search/find.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { expiryDue, overdueItems } from '../src/stock/due.ts';
import { itemForm } from '../src/stock/item-form.ts';
import { scanned } from '../src/stock/list.ts';
import { itemStatus } from '../src/stock/status.ts';
import { itemUnits } from '../src/stock/unit-status.ts';
import { machines, type Machines } from './machine-helpers.ts';
import { REVIEW, withOrdersOf } from './order-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { ready, touch } from './search-helpers.ts';
import { NOW } from './signin-helpers.ts';
import { rows, sql } from './stock-helpers.ts';
import { justSent } from './step7-helpers.ts';

const DAY = 86_400_000, KEY = 'orders-readers-'.padEnd(43, 'k'), LATER = NOW + 20 * DAY;
type Json = Record<string, unknown>;
const plain = <T>(value: unknown): T => JSON.parse(JSON.stringify(value, (_, v: unknown) => (typeof v === 'bigint' ? Number(v) : v))) as T;

/**
 * Eight drills on Shelf A, D1 and D2 with a number, a server with RAM in it, and 12 of glue, which expires. Kim has one drill, one is in check. The order for Miller
 * stands at Table 4 and holds D1, two drills without a number, the server and 5 of glue; the one for Roth is at no location and holds 2 of glue.
 */
async function story(t: TestContext) {
    const m: Machines = machines(t), s = { ...m, ...withOrdersOf(m) };
    for (const name of ['reports', 'jobs', 'cost', 'machines', 'asset-number', 'audit', 'search', 'search.closed'])
        sql(s.file, 'DELETE FROM AppSettings WHERE "Key" = ?', `module.${name}${name.includes('.') ? '' : '.enabled'}`),
        sql(s.file, 'INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, ?)', `module.${name}${name.includes('.') ? '' : '.enabled'}`, 'true', '2026-01-01 00:00:00');
    const table = s.shelf('Table 4'), drill = s.drill('Drill', 8), [d1, d2] = ['D1', 'D2'].map((serial) => s.add(drill, serial)) as [number, number];
    const box = s.machine('Server', 'S7'), ram = s.drill('RAM', 4), glue = s.consumable('Glue', 12);
    s.install(ram, box.ref, { quantity: 2 });
    sql(s.file, 'UPDATE InventoryItems SET ExpiryDate = ? WHERE Id = ?', new Date(NOW + 5 * DAY).toISOString().slice(0, 10), glue);
    sql(s.file, `INSERT INTO ItemCosts (InventoryItemId, UnitCost, UpdatedAt) VALUES (?, 2, '2026-01-01 00:00:00')`, glue);
    await s.out(drill, null, { by: 'Kim' });
    await s.check(drill, 1, 0);
    const miller = await s.make({ locationId: table }), roth = await s.make({ forName: 'Roth', reviewOn: '2027-01-10' });
    const fill = async (): Promise<void> => {
        await s.aside(miller, drill, 1, d1);
        await s.aside(miller, drill, 2);
        await s.aside(miller, box.item, 1, box.unit);
        await s.aside(miller, glue, 5);
        await s.aside(roth, glue, 2);
    };
    const app = (now: number) => createApp(KEY, texts, () => undefined, { assets, db: s.access, now: () => now });
    /** The answer to a request of a role: a page with its markup, a file or JSON as it is. */
    const get = async (path: string, { lang = 'en', role = 'Admin', now = LATER } = {}): Promise<string> => {
        const headers = { [KEY_HEADER]: KEY, [CULTURE_HEADER]: lang, [ROLES_HEADER]: role, ...justSent(), [SHELL_HEADER]: encodeShell(shell({ user: {}, path: path.split('?')[0]!, returnUrl: '%2F' })) };
        const res = await app(now).request(path, { headers });
        assert.equal(res.status, 200, path);
        const text = Buffer.from(await res.arrayBuffer()).toString('utf8').replace(/^\ufeff/, '');
        return (text.includes('<main') ? text.slice(text.indexOf('<main')) : text).replaceAll('&#xFC;', 'ü').replace(/(?<=")[\w-]{60,}(?=")/g, '');
    };
    return {
        ...s, get, fill, table, drill, d1, d2, box, ram, glue, miller, roth,
        order: { id: miller, name: 'Miller', location: 'Table 4' }, other: { id: roth, name: 'Roth', location: null },
        status: (item: number, unit: number | null = null): Json => plain(s.read((db) => itemStatus(db, item, 'number', unit))),
        said: async (path: string, options = {}): Promise<string> => textOf(await get(path, options)),
        done: (): void => { s.fits(); s.sound(); },
    };
}
type Story = Awaited<ReturnType<typeof story>>;
const textOf = (markup: string): string => markup.replace(/<script[\s\S]*?<\/script>|<[^>]+>/g, ' ').replaceAll('&quot;', '"').replaceAll('&amp;', '&').replaceAll('&#x27;', "'").replace(/\s+/g, ' ');
/** A page without the links of the frame to the prepared orders. */
const withoutLink = (page: string): string => page.replace(/<a href="\/Orders"[^>]*>.*?<\/a>/gs, '');
const told = (name: string, body: (s: Story) => Promise<void>): Promise<void> => test(name, async (t) => { const s = await story(t); await body(s); s.done(); });
const records = (status: Json, name = 'activeCheckouts'): Json[] => status[name] as Json[];
/** The cells of a table body, as text. */
const cells = (page: string, body: string): string[][] => [...(page.split(`<tbody id="${body}">`)[1] ?? '').split('</tbody>')[0]!.matchAll(/<tr[^>]*>(.*?)<\/tr>/gs)]
    .map((tr) => [...tr[1]!.matchAll(/<t[dh][^>]*>(.*?)<\/t[dh]>/gs)].map((td) => textOf(td[1]!).trim()));

told('the answers about an item: each record says its order, prepared counts them and inCheck does not; a consumable has a list', async (s) => {
    const before = { drill: s.status(s.drill), glue: s.status(s.glue), form: s.read((db) => itemForm(db, 'en', s.drill)) };
    for (const answer of [before.drill, before.glue, plain<{ item: Json }>(before.form).item]) assert.deepEqual(['prepared' in answer, 'setAside' in answer], [false, false]);
    await s.fill();
    const drill = s.status(s.drill), mark = { id: null, name: null, order: s.order };
    assert.deepEqual([drill['prepared'], drill['inCheck'], drill['checkedOutCount'], drill['availableQuantity'], 'setAside' in drill], [3, 1, 5, 3, false]);
    assert.deepEqual(records(drill).map((r) => [r['checkedOutBy'], r['quantity'], r['check'] ?? null, r['clientId'], r['jobNumber']]).toSorted((a, b) => (String(a) < String(b) ? -1 : 1)), [
        ['In check: Returns', 1, { id: s.returns, name: 'Returns' }, null, null], ['Kim', 1, null, null, null],
        [`Prepared order ${s.miller}`, 1, mark, null, null], [`Prepared order ${s.miller}`, 2, mark, null, null]]);
    assert.deepEqual(plain<{ item: Json }>(s.read((db) => itemForm(db, 'en', s.drill))).item['prepared'], 3);
    // Glue: 12 were there, and 7 of them are not in any other number
    const glue = s.status(s.glue), held = [{ order: s.order, quantity: 5 }, { order: s.other, quantity: 2 }];
    assert.deepEqual([glue['quantity'], glue['setAside'], 'prepared' in glue], [5, held, false]);
    assert.deepEqual(plain<{ item: Json }>(s.read((db) => itemForm(db, 'en', s.glue))).item['setAside'], held);
    // One piece, in the answer about it and in the list of all
    const unit = s.status(s.drill, s.d1)['unit'] as { state: string; record: Json }, listed = plain<{ pieces: { id: number; state: string; record: Json | null }[] }>(s.read((db) => itemUnits(db, s.drill)));
    assert.deepEqual([unit.state, unit.record['check']], ['check', mark]);
    assert.deepEqual(listed.pieces.map((p) => [p.id, p.state, p.record === null ? null : p.record['check']]), [[s.d1, 'check', mark], [s.d2, 'free', null]]);
    // Over: as before, but the piece knows that it was in one
    for (const order of [s.miller, s.roth]) await s.cancel(order);
    assert.deepEqual([s.status(s.drill), s.status(s.glue)], [before.drill, before.glue]);
    const past = (s.status(s.drill, s.d1)['unit'] as { history: Json[] }).history;
    assert.deepEqual(past.map((r) => [r['checkedOutBy'], r['check']]), [[`Prepared order ${s.miller}`, { id: null, name: null }]]);
});

told('a part in a machine that is set aside says so, wherever it is asked', async (s) => {
    await s.fill();
    const [part] = records(s.status(s.ram)), at = part!['installed'] as Json;
    assert.deepEqual([at['state'], at['order'], at['location'] ?? null], ['check', s.order, null]);
    const list = await s.said('/Reports?tab=checkout&show=Installed'), german = await s.said('/Reports?tab=checkout&show=Installed', { lang: 'de' });
    assert.ok(list.includes(`In prepared order ${s.miller}`), list);
    assert.ok(german.includes(`In Bereitstellung ${s.miller}`), german);
});

told('the label of a location names the open orders that stand there, by their review day, also of an empty one and of a check place', async (s) => {
    const label = (location: number): Json => (plain<{ location: Json }>(s.read((db) => scanned(db, `LOC${String(location).padStart(5, '0')}`, true)))).location;
    const empty = s.shelf('Table 5'), returns = label(s.returns);
    const [second, first] = [await s.make({ forName: 'Late', locationId: empty, reviewOn: '2027-02-01' }), await s.make({ forName: 'Early', locationId: empty })];
    await s.fill();
    await s.aside(second, s.glue, 3);
    await s.aside(second, s.drill, 1);
    assert.deepEqual([label(s.table)['orders'], label(s.table)['contents']], [[{ id: s.miller, name: 'Miller', pieces: 9, reviewOn: REVIEW }], []]);
    assert.deepEqual([label(empty)['orders'], label(empty)['contents']], [[{ id: first, name: 'Early', pieces: 0, reviewOn: REVIEW }, { id: second, name: 'Late', pieces: 4, reviewOn: '2027-02-01' }], []]);
    // A check place has what is in check there, and nothing of an order that stands there is
    assert.equal('orders' in returns, false);
    await s.change(first, { forName: 'Early', locationId: s.returns });
    const now = label(s.returns), [there] = now['contents'] as Json[];
    assert.deepEqual([there!['name'], there!['inCheck']], ['Drill', 1]);
    assert.deepEqual(now, { ...returns, contents: now['contents'], orders: [{ id: first, name: 'Early', pieces: 0, reviewOn: REVIEW }] });
    await s.cancel(second);
    assert.equal('orders' in label(empty), false);
});

told('what expires: also when all of it is set aside, with what is set aside in its number, on the dashboard, the Inventory page and in the report', async (s) => {
    const day = new Date(NOW).toISOString().slice(0, 10), names = (): string[] => s.read((db) => expiryDue(db, day)).map((i) => i.name);
    const summary = async () => (await dashboardSummary(s.access, { now: NOW, zone: 'UTC', hosted: false, maintenance: false, unknown: 'Unknown' })).expiring.rows.map((r) => [r.itemName, r.quantity]);
    await s.fill();
    assert.deepEqual([names(), await summary()], [['Glue'], [['Glue', 12]]]);
    await s.aside(s.miller, s.glue, 5);
    assert.deepEqual([s.status(s.glue)['quantity'], names(), await summary()], [0, ['Glue'], [['Glue', 12]]]);
    assert.ok((await s.said('/Inventory?state=exp', { now: NOW })).includes('Glue'));
    assert.ok((await s.said('/Reports?tab=expiry', { now: NOW })).includes('0 Set aside: 12'));
    assert.ok((await s.said('/Reports?tab=expiry', { now: NOW, lang: 'de' })).includes('0 Bereitgelegt: 12'));
    // Handed over it is used up, and nothing of it can expire any more
    await s.hand(s.miller);
    assert.deepEqual([names(), await summary()], [['Glue'], [['Glue', 2]]]);
    // What a cancelled order held went back, and its row only says so: once that is used up, too, nothing is left
    await s.cancel(s.roth);
    assert.deepEqual([names(), await summary()], [['Glue'], [['Glue', 2]]]);
    const last = await s.make();
    await s.aside(last, s.glue, 2);
    await s.hand(last);
    assert.deepEqual([s.status(s.glue)['quantity'], rows(s.file, 'SELECT Quantity FROM PreparedConsumables WHERE OrderId = ?', s.roth).map((r) => Number(r['Quantity'])), names(), await summary()], [0, [2], [], []]);
});

told('the dashboard and what is overdue: neither with somebody nor in check', async (s) => {
    const summary = async () => { const d = await dashboardSummary(s.access, { now: LATER, zone: 'UTC', hosted: false, maintenance: false, unknown: 'Unknown' }); return plain<Json>(d); };
    const of = (d: Json) => [d['checkedOutCount'], d['overdue'], d['otherOut'], d['inCheck'], d['inCheckCount'], d['settledCount'], d['installedCount'], d['lost'], (d['items'] as Json)['out']];
    const before = of(await summary()), late = async (): Promise<number[]> => [...await s.access.readPaged((db) => overdueItems(db, LATER))].toSorted((a, b) => a - b), were = await late();
    assert.deepEqual([before[0], before[4], before[5], before[6]], [1, 1, 0, 2], 'Kim has one, one is in check, and the RAM is in the server');
    await s.fill();
    assert.deepEqual([of(await summary()), await late()], [before, were]);
});

told('the Inventory page: a state and a choice of its own while something is set aside, and only then', async (s) => {
    // The frame links to the orders while their module is on
    const page = withoutLink(await s.get('/Inventory'));
    assert.ok(!page.includes('state=aside') && !page.includes('bi-bag-check'), 'nothing of it without an order');
    await s.fill();
    const now = await s.said('/Inventory?state=aside'), german = await s.said('/Inventory?state=aside', { lang: 'de' });
    for (const name of ['Drill', 'Server', 'Glue']) assert.ok(now.includes(name), name);
    assert.ok(!now.includes('RAM') && now.includes('Prepared') && german.includes('Bereitgelegt'), now);
    // Of the server nothing else is out: it is not with somebody
    const listed = async (state: string): Promise<string[]> => [...(await s.get(`/Inventory?state=${state}`)).split('id="inv-tbody"')[1]!.matchAll(/>(Drill|Server|Glue|RAM)</g)].map((m) => m[1]!);
    assert.deepEqual([await listed('aside'), await listed('out'), await listed('check')], [['Drill', 'Glue', 'Server'], ['Drill'], ['Drill']]);
    for (const order of [s.miller, s.roth]) await s.cancel(order);
    assert.equal(await s.get('/Inventory'), page);
});

told('the valuation counts what is set aside of a consumable, until it is handed over', async (s) => {
    const value = async (): Promise<unknown> => (JSON.parse(await s.get('/api/cost/valuation')) as { byItem?: Json[]; items?: Json[] });
    const before = await value();
    assert.ok(JSON.stringify(before).includes('24'), JSON.stringify(before));
    await s.fill();
    assert.deepEqual(await value(), before);
    await s.hand(s.miller);
    assert.ok(JSON.stringify(await value()).includes('14'));
});

told('the report of what is out: a standing and a list of its own while there is one, and nothing of it once it came back', async (s) => {
    const all = ['/Reports?tab=checkout', '/Reports?tab=checkout&show=Returned', '/Reports?tab=checkout&show=InCheck', '/Reports?tab=pieces', '/Reports?tab=stock', '/Reports?tab=inventory', '/Reports?tab=expiry',
        '/Reports?handler=ExportCsv', '/Reports?handler=ExportCheckoutsCsv&show=Returned'];
    const before = await Promise.all(all.map((path) => s.get(path)));
    assert.ok(!withoutLink(before.join('')).includes('Prepared') && !before.join('').includes('Set aside'), 'nothing of it without an order');
    await s.fill();
    const open = await s.said('/Reports?tab=checkout'), own = await s.said('/Reports?tab=checkout&show=Prepared'), german = await s.said('/Reports?tab=checkout&show=Prepared', { lang: 'de' });
    // One piece is with Kim; the four of the order are said below it
    assert.ok(open.includes('1 piece currently checked out') && open.includes('Set aside: 4') && open.includes('In check: 1'), open);
    assert.ok(own.includes(`Prepared order ${s.miller}`) && own.includes('Set aside: 4') && !own.includes('Kim') && !own.includes('Returns'), own);
    assert.ok(german.includes(`Bereitstellung ${s.miller}`) && german.includes('Bereitgelegt: 4'), german);
    assert.ok(!(await s.said('/Reports?tab=checkout&show=InCheck')).includes(`order ${s.miller}`) && !(await s.said('/Reports?tab=checkout&show=People')).includes(`order ${s.miller}`));
    // Twenty days later it is not overdue, and the place of a check is empty
    assert.ok(!(await s.said('/Reports?tab=checkout&overdue=true')).includes(`order ${s.miller}`));
    const [heads, ...lines] = (await s.get('/Reports?handler=ExportCheckoutsCsv&show=Prepared', { lang: 'de' })).trimEnd().split('\n').map((l) => l.trim().split(';'));
    assert.deepEqual([lines.length, ...new Set(lines.map((l) => [l[heads!.indexOf('Person')], l[heads!.indexOf('CheckPlace')], l[heads!.indexOf('Status')]].join('|')))], [3, `Prepared order ${s.miller}||Prepared`], heads!.join());
    // Below the number of what is available, in both lists
    for (const [tab, body] of [['stock', 'stock-tbody'], ['inventory', 'rinv-tbody']] as const) {
        const page = await s.get(`/Reports?tab=${tab}`), of = (name: string): string[] => cells(page, body).find((row) => row[0] === name)!.slice(4, 8);
        // Of eight drills three are there and one is with Kim: what is set aside is not checked out, neither is the server
        assert.deepEqual([of('Drill'), of('Server'), of('Glue')], [['8', '3 Set aside: 3 In check: 1', '1', '-'], ['1', '0 Set aside: 1', '-', '-'], ['5', '5 Set aside: 7', '-', '-']], tab);
    }
    // Nobody has it, so there are no days it is out; those of Kim are counted
    const days = async (show: string): Promise<string[]> => cells(await s.get(`/Reports?tab=checkout&show=${show}`), 'rco-tbody').map((row) => row.at(-1)!);
    assert.deepEqual([await days('Prepared'), (await days('People')).map((text) => /\d+$/.exec(text)?.[0])], [['-', '-', '-'], ['20']]);
    for (const order of [s.miller, s.roth]) await s.cancel(order);
    // The frame links to the orders as long as one is open
    assert.deepEqual((await Promise.all(all.map((path) => s.get(path)))).map(withoutLink), before.map(withoutLink));
});

told('the report of the serial numbers names the order and where that stands; its file has it for the person', async (s) => {
    await s.fill();
    const row = (page: string, serial: string): string => cells(page, 'rpc-tbody').find((r) => r.includes(serial))!.join('|');
    const page = await s.get('/Reports?tab=pieces'), german = await s.get('/Reports?tab=pieces', { lang: 'de' });
    assert.ok(row(page, 'D1').includes(`In prepared order ${s.miller}|Table 4`), row(page, 'D1'));
    assert.ok(row(german, 'D1').includes(`In Bereitstellung ${s.miller}|Table 4`), row(german, 'D1'));
    // Found by the order and by its location
    for (const q of [`Prepared order ${s.miller}`, 'table 4']) assert.deepEqual(cells(await s.get(`/Reports?tab=pieces&q=${encodeURIComponent(q)}`), 'rpc-tbody').length, 2, q);
    const file = (await s.get('/Reports?handler=ExportPiecesCsv')).trimEnd().split('\n').find((l) => l.includes(',D1,'))!;
    assert.ok(file.includes(`,Prepared,Prepared order ${s.miller},,`) && !file.includes('Table 4'), file);
});

told('the log and the history say it in the language of the page; no client has anything of it', async (s) => {
    await s.fill();
    const day = new Date(NOW).toISOString().slice(0, 10), log = `/Reports?tab=activity&from=${day}&to=${day}`;
    assert.ok((await s.said(log)).includes(`Prepared order ${s.miller}`));
    const german = await s.said(log, { lang: 'de' });
    assert.ok(german.includes(`Bereitstellung ${s.miller}`) && !german.includes('Prepared order'), german);
    assert.equal(rows(s.file, 'SELECT Id FROM CheckoutRecords WHERE ClientId IS NOT NULL').length, 0);
    assert.ok(!(await s.get('/Reports?handler=ExportJobsCsv&show=All')).includes('Prepared order'));
    // The search takes no words from an order, as from a check: the item is found by its own, and what went back is nobody's checkout that ended
    for (const order of [s.miller, s.roth]) await s.cancel(order);
    await touch(s.access);
    await ready(s.file, ['items', 'checkouts']);
    const found = async (word: string): Promise<number> => (JSON.parse(await s.get(`/api/search/past?q=${word}`)) as { checkouts: Json[] }).checkouts.length + (s.read((db) => findItems(db, word))?.ids.length ?? NaN);
    assert.deepEqual([await found('prepared'), await found('roth'), await found('drill')], [0, 0, 1]);
});
