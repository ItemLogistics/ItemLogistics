// The filters and the orders of the Inventory page (#199): every ?state=, ?type= and ?sort= of the address, the numbers on the
// chips, which are the rows behind them, and that the mail, the list and the reports have one rule for what is due.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { inventoryList, inventoryQuery, KINDS, listQuery, rowText, STATES, type InventoryList, type InventoryQuery, type Kind, type State } from '../src/modules/inventory/data.ts';
import { ROW_STATES, SORT_KEYS, sortOf, sortText } from '../src/modules/inventory/sort.ts';
import { inventoryBody } from '../src/modules/inventory/view/page.ts';
import { summaryData } from '../src/notify/mail-summary.ts';
import { join } from '../src/pages/html.ts';
import { expiryDue, maintenanceDue, overdueItems } from '../src/stock/due.ts';
import { accessTo, openDb, type At } from './any-db.ts';
import { allOn, context } from './pages-helpers.ts';
import { ready, set, touch } from './search-helpers.ts';
import { signinDb } from './signin-helpers.ts';
import { add, addItem, addPart, addRecord, addTag, addUnit, CONSUMABLE, KIT, REUSABLE } from './stock-read-helpers.ts';

const TODAY = '2026-12-15', NOW = Date.parse('2026-12-15T12:00:00Z');
/** So long ago is overdue, and the second before not yet: eight whole days. */
const LATE = '2026-12-07 12:00:00', IN_TIME = '2026-12-07 12:00:01';

/** One item for each rule and for each edge of it, named after what it is. */
function database(t: TestContext): At {
    const file = signinDb(t);
    add(file, 'Categories', { Id: 1, Name: 'Tools', LocationRequired: 0 });
    add(file, 'Categories', { Id: 2, Name: 'Cables', LocationRequired: 0 });
    let id = 0;
    const item = (name: string, type: number, row = {}): number => (addItem(file, ++id, type, { Name: name, Quantity: 5, MinimumQuantity: -1, CheckedOutCount: 0, LostCount: 0, OutForMaintenanceCount: 0, ...row }), id);
    const visit = (of: number, returned: string | null): void => add(file, 'MaintenanceVisits', { InventoryItemId: of, Quantity: 1, OutForMaintenanceAt: LATE, ReturnedAt: returned });
    const schedule = (of: number, last: string | null): void => add(file, 'MaintenanceSchedules', { InventoryItemId: of, LastMaintainedDate: last, IntervalValue: 10, IntervalUnit: 0, UpdatedAt: LATE });
    let record = 0;
    const out = (of: number, row = {}): number => (addRecord(file, ++record, of, { CheckedOutAt: IN_TIME, ...row }), record);

    item('low', CONSUMABLE, { Quantity: 2, MinimumQuantity: 2, SKU: 'S-10', Location: 'Shelf 10', CategoryId: 1 });
    item('expired', CONSUMABLE, { ExpiryDate: '2026-12-14', SKU: 'S-9', Location: 'Shelf 9', CategoryId: 2 });
    item('expires on day 30', CONSUMABLE, { ExpiryDate: '2027-01-14', CategoryId: 2 });
    item('expires on day 31', CONSUMABLE, { ExpiryDate: '2027-01-15' });
    item('expired, no stock', CONSUMABLE, { ExpiryDate: '2026-12-01', Quantity: 0 });
    item('expired, reusable', REUSABLE, { ExpiryDate: '2026-12-01' });
    const lostOne = item('lost', REUSABLE, { LostCount: 1, CategoryId: 1 });
    const check = item('check', REUSABLE, { CheckedOutCount: 1 });
    add(file, 'CheckRecords', { CheckoutRecordId: out(check, { CheckedOutAt: LATE }) });
    const both = item('check and late', REUSABLE, { CheckedOutCount: 2, CategoryId: 1 });
    add(file, 'CheckRecords', { CheckoutRecordId: out(both) });
    out(both, { CheckedOutAt: LATE });
    out(item('out', REUSABLE, { CheckedOutCount: 5, Quantity: 5 }));
    out(item('was late', REUSABLE), { CheckedOutAt: LATE, CheckedInAt: '2026-12-14 12:00:00' });
    out(item('late but lost', REUSABLE, { LostCount: 1 }), { CheckedOutAt: LATE, IsLost: 1 });
    const kitLate = item('kit late', KIT, { Quantity: 0, CategoryId: 1 }), kitOut = item('kit out', KIT, { Quantity: 0 }), kitBack = item('kit back', KIT, { Quantity: 0 });
    for (const kit of [kitLate, kitOut]) addPart(file, kit, 1, 1);
    addPart(file, kitBack, 5, 1);
    const kit = (of: number, at: string, row = {}): void =>
        add(file, 'KitCheckouts', { KitItemId: of, CheckedOutBy: 'Sam', Quantity: 1, CheckedOutAt: at, IsLost: 0, NeedsReconciliation: 0, ...row });
    kit(kitLate, LATE);
    kit(kitOut, IN_TIME);
    kit(kitBack, LATE, { CheckedInAt: '2026-12-14 12:00:00' });
    kit(kitBack, LATE, { IsLost: 1 });
    // Ten days after the last one: in 14 days, in 15 days, over; over and away; never done
    schedule(item('maintenance on day 14', REUSABLE), '2026-12-19 00:00:00');
    schedule(item('maintenance on day 15', REUSABLE), '2026-12-20 00:00:00');
    const back = item('maintenance over', REUSABLE, { CategoryId: 2 });
    schedule(back, '2026-01-01 00:00:00');
    visit(back, '2026-12-01 00:00:00');
    const away = item('maintenance away', REUSABLE, { OutForMaintenanceCount: 1 });
    schedule(away, '2026-01-01 00:00:00');
    visit(away, null);
    schedule(item('maintenance never', REUSABLE), null);
    // In a machine, own or a client's, for longer than anything may be out; with a person as well; taken out again; lost in there
    const fan = item('installed', REUSABLE, { CheckedOutCount: 2 }), machine = addUnit(file, fan, 'L-1');
    out(fan, { CheckedOutAt: LATE, Quantity: 2, InstalledInUnitId: machine });
    const mixed = item('installed and out', REUSABLE, { CheckedOutCount: 3, CategoryId: 1 });
    add(file, 'Clients', { Id: 1, FirstName: 'Ada', CreatedAt: LATE, UpdatedAt: LATE });
    add(file, 'ClientMachines', { Id: 1, ClientId: 1, Name: 'PC', Number: 'P-1', NumberKey: 'P-1', CreatedAt: LATE });
    out(mixed, { CheckedOutAt: LATE, Quantity: 2, InstalledInClientMachineId: 1 });
    out(mixed);
    out(item('was installed', REUSABLE), { CheckedOutAt: LATE, CheckedInAt: '2026-12-14 12:00:00', InstalledInUnitId: machine });
    out(item('lost in a machine', REUSABLE, { LostCount: 1 }), { CheckedOutAt: LATE, IsLost: 1, InstalledInUnitId: machine });
    // A piece of each with a condition, one of them lost; not one that was removed, and not one whose condition is gone
    add(file, 'Conditions', { Id: 1, Name: 'Broken' });
    for (const [of, serial, more] of [[mixed, 'C-1', { ConditionId: 1 }], [lostOne, 'C-2', { ConditionId: 1 }], [back, 'C-3', { ConditionId: 1, RetiredAt: LATE }], [away, 'C-4', { ConditionId: 9 }]] as const)
        add(file, 'ItemUnits', { InventoryItemId: of, SerialNumber: serial, SerialKey: serial, CreatedAt: LATE, ...more });
    addTag(file, 1, 'red', 1, 7, 9, 13);
    return file;
}

const MODULES = allOn();
const read = (file: At, address: string, modules = MODULES): Promise<{ query: InventoryQuery; list: InventoryList }> => {
    const query = inventoryQuery(`http://node/Inventory${address}`, modules);
    return accessTo(file).readPaged(async (db) => ({ query, list: await inventoryList(db, query, { modules, canWrite: true, today: TODAY, now: NOW, texts: context().texts, place: context().place }) }));
};
const names = ({ rows }: InventoryList): string[] => rows.map((r) => r.item.name);

const BY_STATE: Record<State, string[]> = {
    low: ['low'],
    exp: ['expired', 'expires on day 30'],
    lost: ['late but lost', 'lost', 'lost in a machine'],
    check: ['check', 'check and late'],
    aside: [], // with prepared orders: orders-readers.test.ts
    inst: ['installed', 'installed and out'],
    out: ['check and late', 'installed and out', 'kit late', 'kit out', 'out'],
    free: [], // below: all but the three with nothing available
    late: ['check and late', 'kit late'],
    maint: ['maintenance on day 14', 'maintenance over'],
    cond: ['installed and out', 'lost'],
};

test('every ?state=: its items and no other', async (t) => {
    const file = database(t);
    const all = names((await read(file, '')).list);
    assert.equal(all.length, 24);
    for (const state of STATES) {
        const wanted = state === 'free' ? all.filter((name) => !['expired, no stock', 'kit back', 'out'].includes(name)) : BY_STATE[state];
        assert.deepEqual(names((await read(file, `?state=${state}`)).list), wanted, state);
    }
});

test('every ?type=, alone and with a state, the search and the category', async (t) => {
    const file = database(t);
    const found = async (address: string) => names((await read(file, address)).list);
    assert.deepEqual(await found('?type=kit'), ['kit back', 'kit late', 'kit out']);
    assert.deepEqual(await found('?type=consumable'), ['expired', 'expired, no stock', 'expires on day 30', 'expires on day 31', 'low']);
    assert.equal((await found('?type=reusable')).length, 16);
    assert.deepEqual(await found('?type=kit&state=out'), ['kit late', 'kit out']);
    assert.deepEqual(await found('?type=kit&state=out&category=1'), ['kit late']);
    assert.deepEqual(await found('?q=red&state=out&category=1&type=reusable'), ['check and late']);
    assert.deepEqual(await found('?type=kit&state=lost'), []);
});

test('the search finds every row the field shows while someone types, and what else the server looks in', async (t) => {
    const file = signinDb(t);
    add(file, 'Categories', { Id: 1, Name: 'Öle', LocationRequired: 0 });
    addItem(file, 1, REUSABLE, { Name: 'Überspannungsschutz', Location: 'Öllager', SKU: 'Ä-1' });
    addItem(file, 2, REUSABLE, { Name: 'Cable', SKU: 'C-12', CategoryId: 1 });
    addItem(file, 3, REUSABLE, { Name: 'Tape', Description: 'Über alles' });
    addTag(file, 1, 'Grün', 2);
    addUnit(file, 1, 'ÖX-7');
    // Without the full-text search nothing but the text as a whole is found; with it the same rows, and more
    const db = accessTo(file);
    await set(db, 'module.search.enabled', false);
    const all = (await read(file, '')).list.rows.map((r) => [r.item.name, rowText(r.item, r.item.location ?? '', r.tags, r.serials).toLowerCase()] as const);
    for (const [typed, wanted] of [
        ['über', ['Überspannungsschutz']], ['ÜBER', ['Überspannungsschutz']], ['öllager', ['Überspannungsschutz']], ['ä-1', ['Überspannungsschutz']], ['öx-7', ['Überspannungsschutz']],
        ['cable c-12', ['Cable']], ['öle', ['Cable']], ['grün', ['Cable']], [' cable ', ['Cable']], ['cable tape', []],
    ] as const) {
        const q = `?${new URLSearchParams({ q: typed })}`;
        assert.deepEqual(all.filter(([, text]) => text.includes(typed.toLowerCase().trim())).map(([name]) => name), [...wanted], `typed: ${typed}`);
        for (const more of ['', '&sort=-name', '&type=reusable']) assert.deepEqual(names((await read(file, q + more)).list), [...wanted], q + more);
        await set(db, 'module.search.enabled', true);
        await ready(file);
        const found = names((await read(file, q)).list);
        for (const name of wanted) assert.ok(found.includes(name), `the full-text search on, ${typed}: ${name}`);
        await set(db, 'module.search.enabled', false);
    }
    assert.deepEqual(names((await read(file, '?q=alles')).list), ['Tape'], 'the description, which the row does not have');
});

test('beside what the full-text search finds stand the rows that hold the text; similar ones only when there is neither', async (t) => {
    const file = signinDb(t);
    addItem(file, 1, REUSABLE, { Name: 'Coax cable', SKU: 'C-1' });
    addItem(file, 2, REUSABLE, { Name: 'Tester', Description: 'for coax' });
    addItem(file, 3, REUSABLE, { Name: 'Drill', SKU: 'D-3' });
    addUnit(file, 3, 'COAL-7');
    const db = accessTo(file);
    await touch(db);
    await ready(file);
    const seen = async (q: string): Promise<[string[], boolean]> => { const { list } = await read(file, `?q=${encodeURIComponent(q)}`); return [names(list), list.similar]; };
    assert.deepEqual([await seen('coax'), await seen('coax tester'), await seen('cable coax')], [[['Coax cable', 'Tester'], false], [['Tester'], false], [['Coax cable'], false]]);
    assert.deepEqual(await seen('coaxx'), [['Coax cable', 'Tester'], true]);
    // The number of a piece is not searched, but its row holds it: that is what the text finds, and nothing similar
    await set(db, 'module.search.serials', false);
    assert.deepEqual([await seen('coal'), await seen('xylophon')], [[['Drill'], false], [[], false]]);
    // So does the row for either form of a product code
    addUnit(file, 3, '036000291452');
    await touch(db);
    await ready(file);
    for (const code of ['036000291452', '0036000291452']) assert.deepEqual(await seen(code), [['Drill'], false], code);
});

test('an unknown value counts as none, and so does the state of a module that is off', async (t) => {
    const none = { state: null, type: null, sort: '' };
    for (const address of ['', '?state=&type=&sort=', '?state=LOW&type=Kit&sort=Name', '?state=toString&type=toString&sort=toString', '?state=low%20&type=0&sort=--qty', '?sort=name', '?sort=-', '?state=x&state=low'])
        assert.partialDeepStrictEqual(inventoryQuery(`http://node/Inventory${address}`, MODULES), none, address);
    assert.equal(inventoryQuery('http://node/Inventory?state=maint', allOn('maintenance')).state, null);
    assert.equal((await read(database(t), '?state=maint', allOn('maintenance'))).list.rows.length, 24);
    assert.partialDeepStrictEqual(inventoryQuery('http://node/Inventory?sort=-name', MODULES), { sort: '-name' });
    for (const key of SORT_KEYS) for (const down of [false, true]) assert.deepEqual(sortOf(sortText({ key, down })), { key, down });
});

test('the number on every chip is the number of rows it leads to', async (t) => {
    const file = database(t);
    const kinds = Object.keys(KINDS) as Kind[];
    for (const base of ['', '?q=red', '?category=1', '?q=red&category=1', '?type=kit', '?state=out', '?state=inst', '?state=late&type=reusable', '?state=maint', '?q=red&state=free&type=consumable']) {
        const { query, list } = await read(file, base);
        const rows = async (change: Parameters<typeof listQuery>[1]) => (await read(file, listQuery(query, change))).list.rows.length;
        for (const state of [null, ...STATES]) {
            // Read only while it is chosen, and shown only then
            if ((state === 'late' || state === 'maint') && query.state !== state) continue;
            assert.equal(list.states.get(state), await rows({ state }), `${base} state ${state}`);
        }
        for (const type of kinds) assert.equal(list.kinds.get(type), await rows({ type }), `${base} type ${type}`);
    }
});

test('the chips: the chosen one is marked and leads back, three show only while they are chosen, the kits only with some or with the module, installed only with some, a condition too', async (t) => {
    const file = database(t);
    const chips = async (address: string, modules = MODULES) => {
        const { query, list } = await read(file, address, modules);
        const page = join([...inventoryBody(context({ user: {}, modules }), { query, list, canWrite: true })]).toString();
        return [...page.matchAll(/<a class="il-chip" href="([^"]*)" data-keep-search( aria-current="true")?>(?:<i[^>]*><\/i>)?([^<]*)<\/a>/g)]
            .map(([, href, on, words]) => `${words}${on === undefined ? '' : ' *'} ${href!.replaceAll('&amp;', '&')}`);
    };
    assert.deepEqual(await chips(''), [
        'All 24 * /Inventory', 'Low Stock 1 /Inventory?state=low', 'Expired or expiring soon 2 /Inventory?state=exp', 'Lost 3 /Inventory?state=lost',
        'In check 2 /Inventory?state=check', 'Installed 2 /Inventory?state=inst', 'With a condition 2 /Inventory?state=cond', 'Checked Out 5 /Inventory?state=out',
        'Reusable 16 /Inventory?type=reusable', 'Consumable 5 /Inventory?type=consumable', 'Kit 3 /Inventory?type=kit',
    ]);
    const some = await chips('?q=red&category=1&state=late&type=reusable&sort=-qty');
    assert.ok(some.includes('Overdue 1 * /Inventory?q=red&category=1&type=reusable&sort=-qty'), some.join('\n'));
    assert.ok(some.includes('Reusable 1 * /Inventory?q=red&category=1&state=late&sort=-qty') && some.includes('Kit 1 /Inventory?q=red&category=1&state=late&type=kit&sort=-qty'));
    assert.ok(some.includes('All 2 /Inventory?q=red&category=1&type=reusable&sort=-qty'));
    for (const [state, word] of [['free', 'Available'], ['late', 'Overdue'], ['maint', 'Maintenance due']] as const) {
        assert.ok((await chips(`?state=${state}`)).some((chip) => chip.startsWith(`${word} `) && chip.includes(' * ')), state);
        assert.ok(!(await chips('?state=low')).some((chip) => chip.startsWith(word)), state);
    }
    assert.ok((await chips('', allOn('kits'))).some((chip) => chip.startsWith('Kit ')), 'kits there are');
    const plain = signinDb(t);
    addItem(plain, 1, REUSABLE);
    const { query, list } = await read(plain, '');
    for (const [modules, there] of [[MODULES, true], [allOn('kits'), false]] as const)
        assert.equal(join([...inventoryBody(context({ user: {}, modules }), { query, list, canWrite: true })]).toString().includes('type=kit'), there);
    // Nothing is in a machine: no chip, unless the address asks for it. The view of an item on the same page has the word for its figure
    const page = async (address: string) => { const found = await read(plain, address); return join([...inventoryBody(context({ user: {} }), { ...found, canWrite: true })]).toString(); };
    const none = await page('');
    assert.match(none, /<a class="il-chip" href="\/Inventory\?state=out"/);
    assert.doesNotMatch(none, />Installed \d|state=inst|condition|state=cond/);
    // Nor with a condition that no piece has
    add(plain, 'Conditions', { Id: 1, Name: 'Broken' });
    assert.equal(await page(''), none);
    assert.match(await page('?state=inst'), /<a class="il-chip" href="\/Inventory" data-keep-search aria-current="true">Installed 0<\/a>/);
    assert.match(await page('?state=cond'), /<a class="il-chip" href="\/Inventory" data-keep-search aria-current="true">With a condition 0<\/a>/);
});

test('every ?sort=, both ways: numbers by value, nothing at the end, the same by name', async (t) => {
    const file = signinDb(t);
    add(file, 'Categories', { Id: 1, Name: 'Tools', LocationRequired: 0 });
    add(file, 'Categories', { Id: 2, Name: 'Cables', LocationRequired: 0 });
    const counts = { CheckedOutCount: 0, LostCount: 0, OutForMaintenanceCount: 0 };
    addItem(file, 1, CONSUMABLE, { ...counts, Name: 'b 10', SKU: 'x10', Location: 'Shelf 10', CategoryId: 1, Quantity: 10, MinimumQuantity: 3, ExpiryDate: '2027-06-01' });
    addItem(file, 2, REUSABLE, { ...counts, Name: 'b 9', SKU: 'x9', Location: 'shelf 9', CategoryId: 2, Quantity: 20, LostCount: 15, MinimumQuantity: 2, ExpiryDate: '2026-12-01' });
    addItem(file, 3, KIT, { ...counts, Name: 'Äpfel', SKU: ' ', Quantity: 0 });
    addItem(file, 4, CONSUMABLE, { ...counts, Name: 'c', Location: '', Quantity: 9, MinimumQuantity: 9 });
    addPart(file, 3, 4, 9);
    const wanted: Record<string, [string[], string[]]> = {
        name: [['Äpfel', 'b 9', 'b 10', 'c'], ['c', 'b 10', 'b 9', 'Äpfel']],
        type: [['b 10', 'c', 'Äpfel', 'b 9'], ['b 9', 'Äpfel', 'b 10', 'c']],
        cat: [['b 9', 'b 10', 'Äpfel', 'c'], ['b 10', 'b 9', 'Äpfel', 'c']],
        sku: [['b 9', 'b 10', 'Äpfel', 'c'], ['b 10', 'b 9', 'Äpfel', 'c']],
        loc: [['b 9', 'b 10', 'Äpfel', 'c'], ['b 10', 'b 9', 'Äpfel', 'c']],
        qty: [['Äpfel', 'c', 'b 10', 'b 9'], ['b 9', 'b 10', 'c', 'Äpfel']],
        av: [['Äpfel', 'b 9', 'c', 'b 10'], ['b 10', 'c', 'b 9', 'Äpfel']],
        min: [['Äpfel', 'b 9', 'b 10', 'c'], ['c', 'b 10', 'b 9', 'Äpfel']],
        exp: [['b 9', 'b 10', 'Äpfel', 'c'], ['b 10', 'b 9', 'Äpfel', 'c']],
        st: [['b 9', 'c', 'Äpfel', 'b 10'], ['c', 'b 9', 'Äpfel', 'b 10']],
    };
    assert.deepEqual(Object.keys(wanted).sort(), [...SORT_KEYS].sort());
    for (const [key, [up, down]] of Object.entries(wanted)) {
        assert.deepEqual(names((await read(file, `?sort=${key}`)).list), up, key);
        assert.deepEqual(names((await read(file, `?sort=-${key}`)).list), down, `-${key}`);
    }
    const { query, list } = await read(file, '?q=b&sort=-qty');
    const page = join([...inventoryBody(context({ user: {} }), { query, list, canWrite: true })]).toString();
    assert.deepEqual([...page.matchAll(/<th scope="col" class="sortable il-c-(\w+)"( aria-sort="\w+")?><a href="([^"]*)"/g)].map((m) => [m[1], m[2] ?? '', m[3]!.replaceAll('&amp;', '&')]),
        SORT_KEYS.map((key) => [key, key === 'qty' ? ' aria-sort="descending"' : '', `/Inventory?q=b${key === 'name' ? '' : `&sort=${key}`}`]));
    assert.match(page, /<option value="-qty" selected="selected">Qty<\/option>/);
    assert.match(page, /href="\/Inventory\?q=b&amp;sort=qty" data-keep-search\s+title="Reverse order"/);
});

test('a row shows the two most urgent states and the number of the others, all of them in its title', async (t) => {
    const file = signinDb(t);
    addItem(file, 1, REUSABLE, { Name: 'all', Quantity: 9, MinimumQuantity: 9, ExpiryDate: '2026-12-01', LostCount: 1, CheckedOutCount: 4, OutForMaintenanceCount: 1 });
    addRecord(file, 1, 1);
    addRecord(file, 2, 1, { Quantity: 2, InstalledInUnitId: addUnit(file, 1, 'A-1') });
    add(file, 'CheckRecords', { CheckoutRecordId: 1 });
    addItem(file, 2, KIT, { Name: 'empty kit', Quantity: 0, MinimumQuantity: 1 });
    addItem(file, 3, CONSUMABLE, { Name: 'fine', Quantity: 9, MinimumQuantity: 1 });
    const { query, list } = await read(file, '');
    assert.deepEqual(list.rows.map((r) => r.states), [['expired', 'low', 'lost', 'check', 'inst', 'maintenance', 'out'], ['low', 'incomplete'], []]);
    assert.deepEqual(ROW_STATES.slice(0, 2), ['expired', 'low']);
    const page = join([...inventoryBody(context({ user: {} }), { query, list, canWrite: true })]).toString();
    const cells = [...page.matchAll(/<td class="il-c-st"(?: title="([^"]*)")?>(.*?)<\/td>/gs)].map((m) => [m[1] ?? '', m[2]!.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()]);
    assert.deepEqual(cells, [['Expired, Low Stock, Lost, In check, Installed, Out for maintenance, Checked Out', 'Expired Low Stock +5'], ['Low Stock, Incomplete', 'Low Stock Incomplete'], ['', '']]);
    // Never by its colour alone
    for (const [state] of page.matchAll(/<span class="il-st [^>]*>.*?<\/span>/g)) assert.match(state, /<i class="bi bi-[\w-]+" aria-hidden="true"><\/i><span>[A-Z]/);
});

test('the mail and the list have the same items due; only the mail names one that is out for maintenance', async (t) => {
    const file = database(t);
    const db = openDb(file, { readOnly: true });
    t.after(() => { db.close(); });
    const mail = await summaryData(db, TODAY, true, true);
    assert.deepEqual(expiryDue(db, TODAY).map((i) => i.name), [...mail.expired, ...mail.expiring].map((i) => i.name));
    assert.deepEqual(names((await read(file, '?state=exp&sort=exp')).list), [...mail.expired, ...mail.expiring].map((i) => i.name));
    assert.deepEqual(names((await read(file, '?state=low')).list), mail.low.map((i) => i.name));
    const due = maintenanceDue(db, TODAY);
    assert.deepEqual(mail.maintenance.map((i) => i.name), due.map((i) => i.name));
    assert.deepEqual(due.map((i) => [i.name, i.date, i.away]), [['maintenance away', '2026-01-11', true], ['maintenance over', '2026-01-11', false], ['maintenance on day 14', '2026-12-29', false]]);
    assert.deepEqual(names((await read(file, '?state=maint')).list).sort(), due.filter((i) => !i.away).map((i) => i.name).sort());
    // Exactly at the turn from the seventh to the eighth whole day
    assert.equal((await overdueItems(db, NOW)).size, 2);
    assert.equal((await overdueItems(db, NOW - 1000)).size, 0);
    assert.equal((await overdueItems(db, NOW + 1000)).size, 5);
});
