// The tabs "Number Templates", "Public View" and "Locations" of the Settings page (modules/numbers/tab.ts, modules/settings/{public-view,locations},
// #65 step 11): what each shows, that a text of the database is only text there, and the answers of their handlers in both
// languages. The pages as the .NET app wrote them: tests/contract. The rules: stock-locations, stock-number-templates.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { execute, openDb } from './any-db.ts';
import { setting } from './notify-helpers.ts';
import { shell } from './pages-helpers.ts';
import { rows, sql } from './stock-helpers.ts';
import { settingsApp, type Ask, type SettingsOptions } from './settings-helpers.ts';
import { addItem, sentAgo } from './step7-helpers.ts';
import { addUnit } from './stock-read-helpers.ts';

const HOSTILE = `<img src=x onerror=alert(1)>"'&`;
const ESCAPED = '&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;';

function app(t: TestContext, o: SettingsOptions = {}) {
    const s = settingsApp(t, o);
    for (const table of ['InventoryItems', 'Locations', 'Categories', 'NumberTemplates']) sql(s.file, `DELETE FROM ${table}`);
    return {
        ...s,
        text: async (query: string, a: Ask = {}) => (await s.ask(query, a)).text(),
        json: async (query: string, a: Ask = {}) => {
            const res = await s.ask(query, a);
            return [res.status, await res.json()] as [number, unknown];
        },
        /** Posts a form: the status, and the tab and message of the redirect */
        post: async (handler: string, form: Record<string, string>, lang = 'en'): Promise<string[]> => {
            const res = await s.ask(`?handler=${handler}`, { form, lang });
            const to = new URL(res.headers.get('location') ?? '/none', 'http://node').searchParams;
            return [String(res.status), ...to.entries().map(([key, value]) => `${key}=${value}`)];
        },
        all: (table: string) => rows(s.file, `SELECT * FROM ${table} ORDER BY Id`).map((r) => ({ ...r })),
    };
}
/** How often a piece of text is in the page */
const count = (page: string, part: string): number => page.split(part).length - 1;
/** Every form of the page that posts has the token, those of these handlers among them */
function tokens(page: string, ...handlers: string[]): void {
    const forms = [...page.matchAll(/<form method="post"[^]*?<\/form>/g)].map((m) => m[0]);
    for (const handler of handlers) assert.ok(forms.some((form) => form.includes(`action="/Settings?handler=${handler}"`)), handler);
    for (const form of forms) assert.match(form, /<input name="__RequestVerificationToken" type="hidden" value="[^"]+"/, form);
}

test('locations: the list with its counts, the label only with the reports and the labels, and texts that stay texts', async (t) => {
    const s = app(t);
    assert.match(await s.text('?tab=locations'), /There are no locations yet\./);
    sql(s.file, 'INSERT INTO Locations (Id, Name) VALUES (7, ?), (8, ?)', HOSTILE, 'Shelf A');
    addItem(s.file, 'Drill', { quantity: 1, type: 1 });
    sql(s.file, "UPDATE InventoryItems SET Location = 'Shelf A'");
    const page = await s.text('?tab=locations');
    assert.ok(!page.includes('<img src=x'));
    assert.equal(count(page, `data-name="${ESCAPED}"`), 5);
    assert.match(page, /data-id="8" data-name="Shelf A" onclick="openRenameLocationModal\(this\.dataset\)"/);
    assert.match(page, /data-name="Shelf A" data-count="1"/);
    assert.match(page, /href="\/Reports\?tab=barcodes&amp;show=locations&amp;pick=8"/);
    assert.match(page, /settings-catalog\.js\?v=[^"]+"[^]*settings-locations\.js\?v=/);
    tokens(page, 'DeleteLocation', 'CreateLocation', 'RenameLocation', 'PutLocation');
    for (const module of ['reports', 'labels']) {
        const off = app(t, { off: [module] });
        sql(off.file, "INSERT INTO Locations (Name) VALUES ('Shelf A')");
        const without = await off.text('?tab=locations');
        assert.ok(without.includes('data-name="Shelf A"') && !without.includes('/Reports?tab=barcodes') && !without.includes('bi-printer'), module);
    }
    // A viewer has no such tab
    assert.ok(!(await s.text('?tab=locations', { roles: 'Viewer' })).includes('locs-tbody'));
});

test('locations: the answers of the forms, and the numbers of the form that does not fit', async (t) => {
    const s = app(t);
    assert.deepEqual(await s.post('CreateLocation', { name: ' Shelf A ' }), ['302', 'tab=locations', "success=Location 'Shelf A' created."]);
    assert.deepEqual(await s.post('CreateLocation', { name: 'shelf a' }, 'de'), ['302', 'tab=locations', 'error=Der Lagerort „Shelf A“ ist schon vorhanden.']);
    assert.deepEqual(await s.post('CreateLocation', {}), ['302', 'tab=locations', 'error=Enter a name for the location.']);
    await s.post('CreateLocation', { name: 'Shelf B' });
    const [a, b] = s.all('Locations').map((r) => String(r['Id'])) as [string, string];
    assert.deepEqual(await s.post('RenameLocation', { id: b, name: ' Rack ' }), ['302', 'tab=locations', "success=Location renamed to 'Rack'."]);
    assert.deepEqual(await s.post('RenameLocation', { id: b, name: 'Shelf A', mergeInto: a }), ['302', 'tab=locations', 'success=Locations merged.']);
    assert.deepEqual(await s.post('DeleteLocation', { id: a, items: '1' }),
        ['302', 'tab=locations', "error=Location 'Shelf A' was not removed. The number of its items has changed in the meantime."]);
    assert.deepEqual(await s.post('DeleteLocation', { id: a, items: '0' }), ['302', 'tab=locations', 'success=Location deleted.']);
    assert.deepEqual(await s.post('DeleteLocation', {}), ['302', 'tab=locations', 'error=This location no longer exists.']);
    assert.deepEqual(s.all('ActivityLogs').slice(-5).map((r) => r['Action']),
        ['LocationCreated', 'LocationCreated', 'LocationRenamed', 'LocationMerged', 'LocationDeleted']);
});

test('locations: the switch of a check place, and the items that need another place first', async (t) => {
    const s = app(t);
    sql(s.file, "INSERT INTO Locations (Id, Name) VALUES (7, 'Returns'), (8, 'Shelf A')");
    const drill = addItem(s.file, 'Drill', { quantity: 1, type: 1 });
    sql(s.file, "UPDATE InventoryItems SET Location = 'Returns' WHERE Id = ?", drill);
    const set = (form: Record<string, string>, more: object = {}) => s.json('?handler=SetCheckPlace', { form, ...more });
    const why = { success: false, error: "These items have their usual place at 'Returns'. Choose a new place for them.", items: [{ id: drill, name: 'Drill' }], more: 0 };
    assert.deepEqual(await set({ id: '7', on: 'true' }), [200, why]);
    assert.deepEqual(await set({ id: '7', on: 'true', moveTo: '8' }, { lang: 'de' }), [200, { success: true, message: '„Returns“ ist jetzt ein Prüfplatz.' }]);
    const page = await s.text('?tab=locations');
    assert.match(page, /data-check-place="7"[^>]* checked/);
    assert.doesNotMatch(page, /data-check-place="8"[^>]* checked/);
    assert.match(page, /data-name="Shelf A" data-count="1"/);
    assert.deepEqual(await s.json('?handler=LocationsJson'), [200, ['Shelf A']], 'no choice for an item');
    assert.deepEqual(await s.json('?handler=SetItemLocation', { form: { itemId: String(drill), newLocation: 'Returns' } }),
        [200, { success: false, error: "'Returns' is a check place. It cannot be the usual place of an item." }]);
    assert.deepEqual(await set({ id: '7', on: 'false' }), [200, { success: true, message: "'Returns' is no longer a check place." }]);
    assert.deepEqual(await set({}), [200, { success: false, error: 'This location no longer exists.' }]);
    assert.equal((await set({ id: '8', on: 'true' }, { roles: 'Viewer' }))[0], 403);
    assert.deepEqual(rows(s.file, 'SELECT * FROM CheckPlaces'), []);
});

test('locations: the window of a place, and an item that is put there', async (t) => {
    const s = app(t);
    sql(s.file, "INSERT INTO Locations (Name) VALUES ('Shelf A')");
    const [zebra, able, none] = ['zebra', 'Able', 'None'].map((name) => addItem(s.file, name, { quantity: 1, type: 1 })) as [number, number, number];
    assert.deepEqual(await s.json('?handler=SetItemLocation', { form: { itemId: String(zebra), newLocation: 'shelf a' } }), [200, { success: true }]);
    assert.deepEqual(await s.json('?handler=SetItemLocation', { form: { itemId: String(able), newLocation: 'Shelf A' } }), [200, { success: true }]);
    assert.deepEqual(await s.json('?handler=SetItemLocation', { form: { itemId: '999', newLocation: 'Shelf A' }, lang: 'de' }),
        [200, { success: false, error: 'Artikel 999 nicht gefunden.' }]);
    sql(s.file, "UPDATE InventoryItems SET SKU = 'S-1' WHERE Id = ?", able);
    sql(s.file, 'UPDATE InventoryItems SET SKU = NULL WHERE Id <> ?', able);
    const entry = (id: number, name: string, sku: string | null = null) => ({ id, name, sku });
    assert.deepEqual(await s.json('?handler=LocationItemsJson&location=Shelf%20A'),
        [200, { atLocation: [entry(able, 'Able', 'S-1'), entry(zebra, 'zebra')], others: [{ ...entry(none, 'None'), location: '' }] }]);
    // Without a name: those that have no place
    assert.deepEqual(await s.json('?handler=LocationItemsJson'), [200, {
        atLocation: [entry(none, 'None')], others: [{ ...entry(able, 'Able', 'S-1'), location: 'Shelf A' }, { ...entry(zebra, 'zebra'), location: 'Shelf A' }],
    }]);
    assert.deepEqual(await s.json('?handler=LocationsJson', { roles: 'Viewer' }), [200, ['Shelf A']]);
});

test('locations: pieces with their own shelf, in the list, the window and the answer of the form; nothing of them without', async (t) => {
    const s = app(t);
    sql(s.file, "INSERT INTO Locations (Id, Name) VALUES (7, 'Shelf A'), (8, 'Shelf B')");
    const drill = addItem(s.file, 'Drill', { quantity: 3, type: 1 });
    const plain = await s.text('?tab=locations');
    assert.ok(!plain.includes('data-pieces') && !plain.includes('name="pieces"') && !/pieces? with a serial number/.test(plain));
    assert.ok(!('pieces' in ((await s.json('?handler=LocationItemsJson&location=Shelf%20A'))[1] as object)));
    addUnit(s.file, drill, HOSTILE, { LocationId: 7 });
    const page = await s.text('?tab=locations');
    assert.match(page, /<td class="text-end"><span class="il-num">0<\/span>\s*<small>1 piece with a serial number<\/small><\/td>/);
    assert.match(page, /data-name="Shelf A" data-count="0" data-pieces="1"/);
    assert.equal(count(page, 'data-pieces='), 1);
    assert.equal(count(page, '<input type="hidden" name="pieces" value="1">'), 1);
    addUnit(s.file, drill, 'B', { LocationId: 7 });
    assert.match(await s.text('?tab=locations', { lang: 'de' }), /<small>2 Stück mit Seriennummer<\/small>/);
    assert.deepEqual(((await s.json('?handler=LocationItemsJson&location=Shelf%20A'))[1] as { pieces: unknown }).pieces,
        [{ itemId: drill, name: 'Drill', serialNumber: HOSTILE }, { itemId: drill, name: 'Drill', serialNumber: 'B' }]);
    for (const query of ['&location=Shelf%20B', '&location=shelf%20a', '&location=gone', ''])
        assert.ok(!('pieces' in ((await s.json(`?handler=LocationItemsJson${query}`))[1] as object)), query);
    for (const pieces of ['', '1'])
        assert.deepEqual(await s.post('DeleteLocation', { id: '7', items: '0', pieces }), ['302', 'tab=locations', "error=Location 'Shelf A' was not removed. The number of its items has changed in the meantime."]);
    assert.deepEqual(await s.post('DeleteLocation', { id: '7', items: '0', pieces: '2' }), ['302', 'tab=locations', 'success=Location deleted.']);
    assert.deepEqual(s.all('ItemUnits').map((r) => r['LocationId']), [null, null]);
});

test('locations: the open prepared orders that stand there, for the question before one is deleted; nothing of it without', async (t) => {
    const s = app(t);
    sql(s.file, "INSERT INTO Locations (Id, Name) VALUES (7, 'Rack'), (8, 'Shelf A')");
    const order = (id: number, place: number, ended: string | null): void => sql(s.file, `INSERT INTO PreparedOrders (Id, ForName, LocationId, ReviewOn, CreatedAt, CreatedBy, EndedAt, Outcome)
        VALUES (?, 'Miller', ?, '2027-01-20', '2026-12-15 12:00:00', 'alex', ?, ?)`, id, place, ended, ended === null ? null : 'Cancelled');
    order(1, 8, '2026-12-15 13:00:00');
    assert.ok(!/prepared|orders/i.test((await s.text('?tab=locations')).replace(/^[^]*id="locs-tbody"|<\/tbody>[^]*$/g, '')), 'an ended one is no reason to ask');
    order(2, 7, null);
    order(3, 7, null);
    const page = await s.text('?tab=locations');
    assert.match(page, /data-name="Rack" data-count="0" data-orders="2"/);
    assert.deepEqual([count(page, 'data-orders='), count(page, '<input type="hidden" name="orders" value="2">')], [1, 1]);
    for (const orders of [undefined, '1']) assert.deepEqual(await s.post('DeleteLocation', { id: '7', items: '0', ...(orders === undefined ? {} : { orders }) }),
        ['302', 'tab=locations', "error=Location 'Rack' was not removed. The prepared orders there have changed in the meantime."]);
    assert.deepEqual(await s.post('DeleteLocation', { id: '7', items: '0', orders: '2' }), ['302', 'tab=locations', 'success=Location deleted.']);
    assert.deepEqual(s.all('PreparedOrders').map((r) => r['LocationId']), [8, null, null]);
});

test('locations: one in another one, in the list, the forms and their refusals; nothing of it without', async (t) => {
    const s = app(t);
    sql(s.file, "INSERT INTO Locations (Id, Name) VALUES (6, 'Workshop'), (7, 'Shelf A'), (8, 'Box 7'), (9, 'Returns')");
    sql(s.file, 'INSERT INTO CheckPlaces (LocationId) VALUES (9)');
    const drill = addItem(s.file, 'Drill', { quantity: 1, type: 1 });
    sql(s.file, "UPDATE InventoryItems SET Location = 'Box 7' WHERE Id = ?", drill);
    const plain = await s.text('?tab=locations');
    assert.equal(count(plain, 'data-above=""'), 4);
    assert.ok(!plain.includes('data-boxes') && !plain.includes('name="boxes"') && !plain.includes('locations here') && !plain.includes('<small>'));
    const put = (form: Record<string, string>, lang?: string) => s.post('PutLocation', form, lang), to = (message: string) => ['302', 'tab=locations', message];
    assert.deepEqual(await put({ id: '8', parent: '7' }), to('success=Box 7 moved to Shelf A.'));
    assert.deepEqual(await put({ id: '7', parent: ' 6 ' }, 'de'), to('success=Shelf A umgelagert nach Workshop.'));
    // Saved as it was: nothing is said to have moved, and there is no line in the log
    const moved = [s.all('Locations'), s.all('ActivityLogs')];
    assert.deepEqual(await put({ id: '8', parent: '7' }), to('success=Nothing was changed.'));
    assert.deepEqual(await put({ id: '6', parent: '' }, 'de'), to('success=Es wurde nichts geändert.'));
    assert.deepEqual([s.all('Locations'), s.all('ActivityLogs')], moved);
    const page = await s.text('?tab=locations'), german = await s.text('?tab=locations', { lang: 'de' });
    assert.match(page, /<td class="fw-semibold">Box 7\s*<small>on Shelf A, on Workshop<\/small><\/td>/);
    assert.match(german, /<td class="fw-semibold">Box 7\s*<small>in Shelf A, in Workshop<\/small><\/td>/);
    assert.match(page, /<span class="il-num">0<\/span>\s*<small>1 other location here<\/small><\/td>/);
    assert.match(page, /data-id="8" data-name="Box 7" data-above="7 6" onclick="openPutLocationModal\(this\.dataset\)"/);
    assert.match(page, /data-name="Shelf A" data-count="0" data-boxes="1"/);
    assert.equal(count(page, '<input type="hidden" name="boxes" value="1">'), 2);

    const rowsBefore = [s.all('Locations'), s.all('ActivityLogs')];
    for (const [form, error] of [
        [{ id: '7', parent: '8' }, "'Shelf A' cannot be put into 'Box 7', because 'Box 7' is inside 'Shelf A'."],
        [{ id: '7', parent: '7' }, "'Shelf A' cannot be put into itself."],
        [{ id: '8', parent: '9' }, "'Returns' is a check place. No other location can be put there."],
        [{ id: '99', parent: '' }, 'This location no longer exists.'],
        [{ id: '8', parent: '99' }, 'This location no longer exists.'],
        // Only an empty parent takes a location out, not one that is no number or is left out
        [{ id: '8', parent: 'x' }, 'This location no longer exists.'],
        [{ id: '8' }, 'This location no longer exists.'],
        [{}, 'This location no longer exists.'],
    ] as const) assert.deepEqual(await put(form), to(`error=${error}`), JSON.stringify(form));
    assert.equal((await s.ask('?handler=PutLocation', { form: { id: '8', parent: '' }, roles: 'Viewer' })).headers.get('location'), '/Auth/Login');
    assert.deepEqual([s.all('Locations'), s.all('ActivityLogs')], rowsBefore);

    // The form of a page opened before Box 7 was put there
    for (const boxes of [undefined, '2']) assert.deepEqual(await s.post('DeleteLocation', { id: '7', items: '0', ...(boxes === undefined ? {} : { boxes }) }),
        to("error=Location 'Shelf A' was not removed. The number of locations in it has changed in the meantime."));
    assert.deepEqual(await s.post('DeleteLocation', { id: '7', items: '0', boxes: '1' }), to('success=Location deleted.'));
    const box = () => s.all('Locations').find((r) => r['Id'] === 8)!['ParentId'];
    assert.equal(box(), null);
    assert.equal(s.all('InventoryItems')[0]!['Location'], 'Box 7');
    await put({ id: '8', parent: '6' });
    assert.equal(box(), 6);
    assert.deepEqual(await put({ id: '8', parent: '' }, 'de'), to('success=„Box 7“ liegt in keinem anderen Lagerort mehr.'));
    assert.equal(box(), null);
});

test('the lists are in the order of the language, only what is at a location in that of the database', async (t) => {
    const s = app(t);
    const stored = ['Zange', 'akkubohrer', 'Ösen', 'Bohrer'], read = ['akkubohrer', 'Bohrer', 'Ösen', 'Zange'];
    for (const name of stored) {
        sql(s.file, 'INSERT INTO Locations (Name) VALUES (?)', name);
        addItem(s.file, name);
    }
    setting(s.file, 'public.view.enabled', 'true');
    const names = (list: unknown): string[] => (list as { name: string }[]).map((i) => i.name);
    for (const lang of ['en', 'de']) {
        const window = async (query: string) => (await s.json(`?handler=LocationItemsJson${query}`, { lang }))[1] as { atLocation: unknown; others: unknown };
        assert.deepEqual(names((await window('&location=Shelf')).others), read, lang);
        assert.deepEqual(names((await window('')).atLocation), ['Bohrer', 'Zange', 'akkubohrer', 'Ösen'], lang);
        assert.deepEqual(await s.json('?handler=LocationsJson', { lang }), [200, read], lang);
        for (const tab of ['locations', 'publicview'])
            assert.deepEqual([...(await s.text(`?tab=${tab}`, { lang })).matchAll(/<td class="fw-semibold">(.*?)</g)].map((m) => m[1]), read, `${tab} ${lang}`);
    }
});

test('numbers: the list with the next free number and the categories, and texts that stay texts', async (t) => {
    const s = app(t);
    assert.match(await s.text('?tab=numbers'), /There are no templates yet\./);
    sql(s.file, `INSERT INTO NumberTemplates (Id, Kind, Prefix, NextNumber, Digits) VALUES (3, 1, 'H-', 1, 3), (4, 0, ?, 5, 1)`, HOSTILE);
    sql(s.file, "INSERT INTO Categories (Id, Name, LocationRequired, NumberTemplateId) VALUES (1, 'Water', 0, 3), (2, ?, 0, 3)", HOSTILE);
    addItem(s.file, 'Water', { quantity: 1, type: 2 });
    sql(s.file, "UPDATE InventoryItems SET SKU = 'h-001'");
    const page = await s.text('?tab=numbers');
    assert.ok(!page.includes('<img src=x'));
    assert.match(page, /data-id="3" data-next="H-002"/);
    assert.ok(page.includes(`>${ESCAPED}, Water</td>`));
    assert.ok(page.includes(`data-id="4" data-next="${ESCAPED}5"`));
    tokens(page, 'DeleteNumberTemplate', 'AddNumberTemplate', 'EditNumberTemplate');
    // Clients first
    assert.ok(page.indexOf('data-id="4"') < page.indexOf('data-id="3"'));
});

test('numbers: the answers of the forms; 404 for all of them while the module is off', async (t) => {
    const s = app(t);
    assert.deepEqual(await s.post('AddNumberTemplate', { kind: 'Item', next: ' H-001 ' }), ['302', 'tab=numbers', 'success=The template H-001 was added.']);
    assert.deepEqual(await s.post('AddNumberTemplate', { next: 'K-1' }, 'de'), ['302', 'tab=numbers', 'success=Die Vorlage K-1 wurde hinzugefügt.']);
    assert.deepEqual(await s.post('AddNumberTemplate', { kind: '1', next: 'h-1' }),
        ['302', 'tab=numbers', 'error=The template H-001 already gives numbers that start like this.']);
    assert.deepEqual(await s.post('AddNumberTemplate', { kind: 'Tool', next: 'T-1' }), ['302', 'tab=numbers', 'error=Choose clients or items.']);
    assert.deepEqual(s.all('NumberTemplates').map((r) => [r['Kind'], r['Prefix']]), [[1, 'H-'], [0, 'K-']]);
    const id = String(s.all('NumberTemplates')[0]!['Id']);
    assert.deepEqual(await s.post('EditNumberTemplate', { id, next: '' }), ['302', 'tab=numbers', 'error=Enter the next number, for example K-0001.']);
    assert.deepEqual(await s.post('EditNumberTemplate', { id, next: 'I-1' }), ['302', 'tab=numbers', 'success=Template saved.']);
    assert.deepEqual(await s.post('DeleteNumberTemplate', { id }), ['302', 'tab=numbers', 'success=Template deleted. The numbers already given stay.']);
    assert.deepEqual(await s.post('DeleteNumberTemplate', { id }), ['302', 'tab=numbers', 'error=This number template no longer exists.']);
    const off = app(t, { off: ['numbers'] });
    for (const handler of ['AddNumberTemplate', 'EditNumberTemplate', 'DeleteNumberTemplate']) {
        const res = await off.ask(`?handler=${handler}`, { form: { kind: 'Item', next: 'H-1' } });
        assert.deepEqual([res.status, await res.text()], [404, ''], handler);
    }
    assert.equal(off.all('NumberTemplates').length, 0);
});

test('public view: the switch, then the code with the address of the site and the items, whose texts stay texts', async (t) => {
    const s = app(t);
    sql(s.file, 'INSERT INTO Categories (Id, Name, Color, LocationRequired) VALUES (1, ?, ?, 0)', HOSTILE, '"><script>x');
    const item = addItem(s.file, HOSTILE, { quantity: 4, type: 1 });
    addItem(s.file, 'Tape', { quantity: 9, type: 2 });
    sql(s.file, 'UPDATE InventoryItems SET CategoryId = 1, IsPublic = 1 WHERE Id = ?', item);
    assert.ok(!(await s.text('?tab=publicview')).includes('embed-code'));
    assert.deepEqual(await s.post('SavePublicViewSetting', { enabled: 'true' }), ['302', 'tab=publicview', 'success=Public view enabled.']);
    const page = await s.text('?tab=publicview');
    assert.ok(page.includes('value="&lt;iframe src=&quot;http://localhost/public&quot; width='));
    assert.ok(page.includes('<a href="http://localhost/public" target="_blank">http://localhost/public</a>'));
    tokens(page, 'SavePublicViewSetting');
    // Reached over HTTPS, by the name the visitor used
    const secure = await s.text('?tab=publicview', {
        headers: { [SHELL_HEADER]: encodeShell({ ...shell({ user: {}, path: '/Settings' }), https: true, host: 'stock.example.com' }) },
    });
    assert.ok(secure.includes('value="&lt;iframe src=&quot;https://stock.example.com/public&quot; width='));
    assert.ok(secure.includes('<a href="https://stock.example.com/public" target="_blank">https://stock.example.com/public</a>'));
    assert.ok(!page.includes('<img src=x') && !page.includes('"><script>x'));
    assert.match(page, new RegExp(`data-item-id="${item}" checked`));
    assert.match(page, /1 of 2 shown/);
    assert.ok(!(await s.text('?tab=publicview', { roles: 'Manager' })).includes('publicViewEnabled'));
    assert.deepEqual(await s.post('SavePublicViewSetting', {}, 'de'), ['302', 'tab=publicview', 'success=Öffentliche Ansicht deaktiviert.']);
    assert.deepEqual(rows(s.file, "SELECT Value FROM AppSettings WHERE Key = 'public.view.enabled'").map((r) => r['Value'] ?? null), [null]);
});

test('public view: an item shown or not, without a row in the log; one that is gone is refused', async (t) => {
    const s = app(t);
    const item = addItem(s.file, 'Tape', { quantity: 9, type: 2 }), logs = s.all('ActivityLogs').length;
    const shown = (): unknown => s.all('InventoryItems')[0]!['IsPublic'];
    for (const [isPublic, want] of [['true', 1], ['false', 0]] as const) {
        assert.deepEqual(await s.json('?handler=TogglePublicItem', { form: { itemId: String(item), isPublic } }), [200, { success: true }]);
        assert.equal(shown(), want);
    }
    for (const [form, id] of [[{ itemId: '999', isPublic: 'true' }, 999], [{}, 0]] as const)
        assert.deepEqual(await s.json('?handler=TogglePublicItem', { form }), [200, { success: false, error: `Item ${id} not found.` }]);
    assert.equal(s.all('ActivityLogs').length, logs);
});

test('while another program writes: 503, and nothing is changed', async (t) => {
    const s = app(t);
    const busy = openDb(s.file);
    execute(busy, 'BEGIN IMMEDIATE');
    try {
        for (const [handler, form] of [['CreateLocation', { name: 'Shelf A' }], ['AddNumberTemplate', { next: 'K-1' }], ['TogglePublicItem', { itemId: '1' }]] as const)
            assert.equal((await s.ask(`?handler=${handler}`, { form: { ...form }, headers: sentAgo(8_000) })).status, 503, handler);
    } finally {
        execute(busy, 'ROLLBACK');
        busy.close();
    }
    assert.equal(s.all('Locations').length + s.all('NumberTemplates').length, 0);
});
