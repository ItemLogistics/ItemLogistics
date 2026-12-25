// Where something is, on the pages of the server (#23): a location inside another one is read as "Box 7, on Shelf A" in the
// inventory list, the overview and the reports. Each page is asked for before and after the locations are put into each other
// and must be the same but for that text and what a search or a filter looks in: data-search has the place in full, a row of Take
// Inventory names the places around it in data-within, and its filter also offers a shelf that has only boxes. Everywhere else the
// names stay alone: the other attributes, the values of the filters, labels and files.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { checkoutList } from '../src/modules/reports/data/checkout-list.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { setting } from './notify-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { signinDb, write } from './signin-helpers.ts';
import { add, addItem, addPart, addRecord, addUnit, CONSUMABLE, KIT, REUSABLE } from './stock-read-helpers.ts';

const KEY = 'places-test-'.padEnd(43, 'k'), NOW = Date.UTC(2026, 11, 21, 12), RECENT = '2026-12-20 08:00:00', LONG_AGO = '2026-11-01 08:00:00';
const SHELF = 1, BOX = 2, SMALL = 3, RETURNS = 4;
/** A name, and how it is read once the small box is in the box, and the box and the check place are on the shelf. */
const READ = {
    en: { 'Small <3>': 'Small <3>, on Box <7>, on Shelf A', 'Box <7>': 'Box <7>, on Shelf A', Returns: 'Returns, on Shelf A' },
    de: { 'Small <3>': 'Small <3>, in Box <7>, in Shelf A', 'Box <7>': 'Box <7>, in Shelf A', Returns: 'Returns, in Shelf A' },
} as const;
const escaped = (text: string): string => text.replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** Something of everything a page lists, with its place in the box; the drill has a piece on a shelf of its own, the small box. */
function database(t: TestContext) {
    const file = signinDb(t);
    for (const module of ['kits', 'maintenance']) setting(file, `module.${module}.enabled`, 'true');
    for (const [Id, Name] of [[SHELF, 'Shelf A'], [BOX, 'Box <7>'], [SMALL, 'Small <3>'], [RETURNS, 'Returns']] as const) add(file, 'Locations', { Id, Name });
    add(file, 'CheckPlaces', { LocationId: RETURNS });
    addItem(file, 1, REUSABLE, { Name: 'Drill', Location: 'Box <7>', Quantity: 9, MinimumQuantity: 20, CheckedOutCount: 4, LostCount: 2, OutForMaintenanceCount: 0 });
    addItem(file, 2, CONSUMABLE, { Name: 'Glue', Location: 'Box <7>', Quantity: 1, MinimumQuantity: 5, ExpiryDate: '2026-12-01' });
    addItem(file, 3, CONSUMABLE, { Name: 'Tape', Location: 'Box <7>', Quantity: 5, ExpiryDate: '2026-12-30' });
    addItem(file, 4, KIT, { Name: 'Set', Location: 'Box <7>', Quantity: 0 });
    addPart(file, 4, 2, 8);
    addItem(file, 5, CONSUMABLE, { Name: 'Loose', Location: null });
    addItem(file, 6, CONSUMABLE, { Name: 'Old', Location: '' });
    add(file, 'MaintenanceSchedules', { InventoryItemId: 1, LastMaintainedDate: '2026-01-01', IntervalValue: 1, IntervalUnit: 0, UpdatedAt: RECENT });
    const unit = addUnit(file, 1, 'FXC', { LocationId: SMALL });
    addRecord(file, 1, 1, { CheckedOutAt: LONG_AGO });
    addRecord(file, 2, 1, { CheckedOutBy: 'Eva', CheckedOutAt: RECENT, UnitId: unit });
    for (const [Id, more] of [[3, {}], [4, { IsLost: 1, CheckedInAt: RECENT }], [5, { CheckedInAt: RECENT }]] as const) {
        addRecord(file, Id, 1, { CheckedOutBy: 'In check: Returns', CheckedOutAt: RECENT, ...more });
        add(file, 'CheckRecords', { CheckoutRecordId: Id, LocationId: RETURNS });
    }
    addRecord(file, 6, 1, { CheckedOutBy: 'Ben', CheckedOutAt: RECENT, IsLost: 1, CheckedInAt: RECENT });
    const app = createApp(KEY, texts, () => {}, { assets, db: dbAccess(file), now: () => NOW });
    const ask = async (path: string, lang = 'en'): Promise<string> => {
        const res = await app.request(path, { headers: { [KEY_HEADER]: KEY, [CULTURE_HEADER]: lang, [ROLES_HEADER]: 'Admin',
            [SHELL_HEADER]: encodeShell(shell({ user: { name: 'kim' }, path: path.split('?')[0], returnUrl: '%2F' })) } });
        assert.equal(res.status, 200, path);
        const text = await res.text(), main = text.indexOf('<main');
        return main < 0 ? text : text.slice(main, text.indexOf('</main>'));
    };
    const nest = (): void => { for (const [id, parent] of [[SMALL, BOX], [BOX, SHELF], [RETURNS, SHELF]] as const) write(file, ['UPDATE Locations SET ParentId = ? WHERE Id = ?', parent, id]); };
    return { file, ask, nest };
}

// The page, and how often it reads the small box, the box and the check place in full
const PAGES: Record<string, readonly [small: number, box: number, returns: number]> = {
    // Four rows, each with the place in its column and below the name for a phone
    '/Inventory': [0, 8, 0],
    // Overdue, both that expire, one due for maintenance, the drill and the glue that are low, two that are lost; one other checkout, one in check
    '/': [1, 8, 1],
    '/Reports?tab=stock': [0, 4, 0],
    '/Reports?tab=inventory': [1, 4, 0],
    '/Reports?tab=expiry': [0, 2, 0],
    '/Reports?tab=maintenance': [0, 1, 0],
    '/Reports?tab=kits': [0, 1, 0],
    '/Reports?tab=lost': [0, 2, 0],
    '/Reports?tab=checkout': [1, 2, 1],
    '/Reports?tab=checkout&show=All': [0, 0, 1],
    // The place is printed on the label, where it would be wrong after the next move
    '/Reports?tab=barcodes': [0, 0, 0],
};

for (const lang of ['en', 'de'] as const) test(`a place inside another one is read in full on every page, and nothing else changes (${lang})`, async (t) => {
    const { ask, nest } = database(t), before = new Map<string, string>();
    for (const path of Object.keys(PAGES)) before.set(path, await ask(path, lang));
    nest();
    for (const [path, counts] of Object.entries(PAGES)) {
        const was = before.get(path)!;
        // What the search field and the filter of a list look in has the places too (#23), and that is all of it
        let now = (await ask(path, lang)).replaceAll(/ data-within="[^"]*"/g, '');
        if (path.endsWith('=inventory')) now = now.replace(/\s*<option value="Shelf A">Shelf A<\/option>/, '');
        now = now.replaceAll(/ data-search="[^"]*"/g, (found) => Object.entries(READ[lang]).reduce((text, [name, full]) => text.replaceAll(escaped(full), escaped(name)), found));
        assert.ok(!was.includes(escaped(READ[lang]['Box <7>'])), path);
        // Only what a person reads: no attribute, no choice of a filter
        for (const [tag] of now.matchAll(/<[a-z][^>]*>|<option[^>]*>[^<]*/g)) assert.ok(!/, (?:on|in) (?:Box|Shelf)/.test(tag), `${path}: ${tag}`);
        let back = now.replaceAll(/(il-c-loc|il-inv-short) text-wrap text-break/g, '$1');
        const found = Object.entries(READ[lang]).map(([name, full]) => {
            const parts = back.split(escaped(full));
            back = parts.join(escaped(name));
            return parts.length - 1;
        });
        assert.deepEqual(found, counts, path);
        assert.equal(back, was, path);
    }
});

test('the row of the inventory list wraps a long place in its column and below the name; an item without one keeps its dash or stays empty', async (t) => {
    const { ask, nest } = database(t), cells = async (rule: RegExp) => [...(await ask('/Inventory')).matchAll(rule)].map(([, name, text]) => `${name}: ${text}`);
    const COLUMN = /<td class="(il-c-loc[^"]*)">([^<]*)</g, SHORT = /<small class="(il-inv-short[^"]*)">([^<]*)</g;
    const plain = ': Box &lt;7&gt;', nested = ' text-wrap text-break: Box &lt;7&gt;, on Shelf A';
    const check = async (name: string, rule: RegExp, place: string, none: string[]) => assert.deepEqual(await cells(rule), [name + place, name + place, ...none, name + place, name + place]);
    const both = async (place: string) => {
        await check('il-c-loc', COLUMN, place, ['il-c-loc: -', 'il-c-loc: ']);
        await check('il-inv-short', SHORT, place, ['il-inv-short: ', 'il-inv-short: ']);
    };
    await both(plain);
    nest();
    await both(nested);
});

test('Checked Out: what is in check says where in the language of the page; a check place that is gone says nothing; the files keep the names alone', async (t) => {
    const { file, ask, nest } = database(t), files = ['ExportCsv', 'ExportCheckoutsCsv', 'ExportLostCsv', 'ExportCheckoutsCsv&show=All'].map((name) => `/Reports?handler=${name}`);
    const before = await Promise.all(files.map((path) => ask(path)));
    nest();
    assert.deepEqual(await Promise.all(files.map((path) => ask(path))), before);
    assert.ok(before[0]!.includes(',Box <7>,'));
    assert.ok((await ask('/Reports?tab=checkout')).includes('<td>In check: Returns, on Shelf A</td>'));
    assert.ok((await ask('/Reports?tab=checkout', 'de')).includes('<td>In Prüfung: Returns, in Shelf A</td>'));
    // "Last with" of a lost piece says who had it then
    assert.ok((await ask('/Reports?tab=lost')).includes('<td>In check: Returns</td>'));

    const filter = { show: 'All', clientId: null, text: null, from: null, to: null, onlyOverdue: false, withUsed: false, withInstalled: false } as const;
    const rows = () => dbAccess(file).readPaged((db) => checkoutList(db, filter, { zone: 'UTC', now: NOW, unknown: 'Unknown' }));
    assert.deepEqual((await rows()).filter((r) => r.checkPlace !== null).map((r) => [r.id, r.standing, r.checkPlace, r.checkedOutBy]), [[3, 'In check', 'Returns', 'In check: Returns']]);
    write(file, ['DELETE FROM CheckPlaces'], ['DELETE FROM Locations WHERE Id = ?', RETURNS], ['UPDATE CheckRecords SET LocationId = NULL']);
    assert.deepEqual((await rows()).filter((r) => r.checkPlace !== null), []);
    assert.ok((await ask('/Reports?tab=checkout')).includes('<td>In check</td>'));
});

test('the search of a list and the filter of Take Inventory also find what is in the boxes on a shelf, a piece by its own shelf (#23)', async (t) => {
    const { file, ask, nest } = database(t), attribute = (html: string, name: string): string[] => [...html.matchAll(new RegExp(` data-${name}="([^"]*)"`, 'g'))].map((m) => m[1]!.replaceAll('&quot;', '"'));
    // The saw is in the attic, but one of its pieces in the small box
    addItem(file, 7, REUSABLE, { Name: 'Saw', Location: 'Attic', Quantity: 2 });
    addUnit(file, 7, 'SAW-1', { LocationId: SMALL });
    const options = (html: string): string[] => [...html.matchAll(/<option value="([^"]*)">\1</g)].map((m) => m[1]!).filter((name) => !['Reusable', 'Consumable', 'Kit'].includes(name)), BOTH = ['Box &lt;7&gt;', 'Small &lt;3&gt;'];
    const flat = await ask('/Reports?tab=inventory');
    assert.deepEqual([attribute(flat, 'within'), options(flat)], [[], ['Attic', ...BOTH]]);
    nest();
    const sheet = await ask('/Reports?tab=inventory'), rowOf = (name: string): string => sheet.split('<tr ').find((row) => row.includes(`>${name}</td>`))!;
    assert.deepEqual(options(sheet), ['Attic', BOTH[0], 'Shelf A', BOTH[1]], 'a shelf that has only boxes can be chosen');
    assert.deepEqual(['Drill', 'Glue', 'Saw', 'Loose'].map((name) => attribute(`<tr ${rowOf(name)}`, 'within').map((names) => names.replaceAll('&lt;', '<').replaceAll('&gt;', '>'))),
        [['["Shelf A","Box <7>"]'], ['["Shelf A"]'], ['["Box <7>","Shelf A"]'], []]);
    assert.ok(attribute(`<tr ${rowOf('Saw')}`, 'search')[0]!.endsWith('Attic Small &lt;3&gt;, on Box &lt;7&gt;, on Shelf A'));
    for (const path of ['/Inventory', '/Reports?tab=stock', '/Reports?tab=lost']) {
        const rows = attribute(await ask(path), 'search').filter((text) => /Drill|Glue/.test(text));
        assert.ok(rows.length > 0 && rows.every((text) => text.includes('Box &lt;7&gt;, on Shelf A')), path);
    }
    // In words that only the page has, too: what the field shows stays after Enter
    for (const [q, found] of [['Shelf A', ['Drill', 'Glue', 'Saw', 'Set', 'Tape']], ['7>, on Shelf A', ['Drill', 'Glue', 'Set', 'Tape']]] as const)
        assert.deepEqual([...(await ask(`/Inventory?q=${encodeURIComponent(q)}`)).matchAll(/<b title="([^"]*)"/g)].map((m) => m[1]).sort(), [...found], q);
});

test('the page of Take Inventory lists what is in a box after what lies on its shelf (#23)', async (t) => {
    const { file, ask, nest } = database(t);
    for (const [id, Name, Location] of [[7, 'Cord', 'Attic'], [8, 'Rope', 'Shelf A'], [9, 'Wire', 'Small <3>']] as const) addItem(file, id, CONSUMABLE, { Name, Location });
    const order = async () => [...(await ask('/Reports?tab=inventory')).matchAll(/>(Cord|Rope|Wire|Drill)<\/td>/g)].map((m) => m[1]);
    assert.deepEqual(await order(), ['Cord', 'Drill', 'Rope', 'Wire']);
    nest();
    assert.deepEqual(await order(), ['Cord', 'Rope', 'Drill', 'Wire']);
});

test('Checked Out finds by the places around the item and around the check place; its file has the rows of the page and the names alone', async (t) => {
    const { file, ask, nest } = database(t), people = (html: string): number => html.match(/<tr[ >]/g)?.length ?? 0;
    const page = (text: string) => ask(`/Reports?tab=checkout&q=${encodeURIComponent(text)}`), lines = async (text: string) => (await ask(`/Reports?handler=ExportCheckoutsCsv&q=${encodeURIComponent(text)}`)).trim().split('\n').slice(1);
    const none = [people(await page('shelf a')), (await lines('shelf a')).length];
    nest();
    const some = [people(await page('shelf a')), (await lines('shelf a')).length];
    assert.deepEqual([none[1], some[1], some[0]! - none[0]!], [0, 3, 3 + (none[0] === 0 ? 1 : 0)]);
    assert.ok((await lines('shelf a')).every((line) => !line.includes('Shelf A')));
    // The place of the lamp is not on the shelf, only the check place where it waits
    addItem(file, 7, REUSABLE, { Name: 'Lamp', Location: 'Attic', Quantity: 1, CheckedOutCount: 1 });
    addRecord(file, 7, 7, { CheckedOutBy: 'In check: Returns', CheckedOutAt: RECENT });
    add(file, 'CheckRecords', { CheckoutRecordId: 7, LocationId: RETURNS });
    assert.equal((await lines('shelf a')).filter((line) => line.includes('Lamp')).length, 1);
    assert.ok((await page('shelf a')).includes('Lamp'));
});
