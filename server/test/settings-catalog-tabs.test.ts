// The tabs "Categories" and "Tags" of the Settings page (modules/settings/{categories,tags,item-list}, #65 step 11): each as the
// .NET app wrote it (the records of tests/contract, on the rows of its seed), that a text of the database is only text there,
// the lists of the windows and the answers of the handlers in both languages. The rules: stock-catalog.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { tagColor } from '../src/modules/settings/tags.ts';
import { execute, openDb } from './any-db.ts';
import { recorded } from './contract-records.ts';
import { fingerprintLib } from './pages-helpers.ts';
import { settingsApp, type Ask, type SettingsOptions } from './settings-helpers.ts';
import { rows, sql } from './stock-helpers.ts';
import { add, addItem, addTag } from './stock-read-helpers.ts';
import { sentAgo, setting } from './step7-helpers.ts';

const HOSTILE = `<img src=x onerror=alert(1)>"'&`;
const ESCAPED = '&lt;img src=x onerror=alert(1)&gt;&quot;&#39;&amp;';

function app(t: TestContext, o: SettingsOptions = {}) {
    const s = settingsApp(t, o);
    for (const table of ['InventoryItemTags', 'InventoryItems', 'Tags', 'Categories', 'NumberTemplates']) sql(s.file, `DELETE FROM ${table}`);
    return {
        ...s,
        text: async (query: string, a: Ask = {}) => (await s.ask(query, a)).text(),
        json: async (query: string, a: Ask = {}) => {
            const res = await s.ask(query, a);
            return [res.status, await res.json()] as [number, unknown];
        },
        /** Posts a form: the status, and the tab and message of the redirect */
        post: async (handler: string, form: Record<string, string> | URLSearchParams, lang = 'en'): Promise<string[]> => {
            const res = await s.ask(`?handler=${handler}`, { form, lang });
            const to = new URL(res.headers.get('location') ?? '/none', 'http://node').searchParams;
            return [String(res.status), ...to.entries().map(([key, value]) => `${key}=${value}`)];
        },
        all: (table: string) => rows(s.file, `SELECT * FROM ${table} ORDER BY Id`).map((r) => ({ ...r })),
    };
}
type App = ReturnType<typeof app>;
/** How often a piece of text is in the page */
const count = (page: string, part: string): number => page.split(part).length - 1;
/** The Ids of the rows of a list, from the top */
const listed = (page: string): string[] => [...new Set([...page.matchAll(/data-id="(\d+)"/g)].map((m) => m[1]!))];

/** The rows of the contract's seed that the two tabs show (seed-contract.mjs) */
function contractRows(s: App): void {
    add(s.file, 'Categories', { Id: 1, Name: 'Cables', Color: '#20c997', LocationRequired: 0 });
    add(s.file, 'Categories', { Id: 2, Name: 'Tools', Color: '#dc3545', LocationRequired: 0 });
    for (const [Id, Kind, Prefix] of [[1, 1, 'IT-'], [2, 0, 'C-']] as const) add(s.file, 'NumberTemplates', { Id, Kind, Prefix, NextNumber: 1, Digits: 4 });
    addTag(s.file, 1, 'fragile');
}

test('both tabs are the recorded ones, for each role and language', async (t) => {
    // Off in the seed of the contract test, too (#459)
    const s = app(t, { off: ['software'] });
    contractRows(s);
    for (const tab of ['categories', 'tags']) for (const [identity, roles] of [['admin', 'Admin'], ['manager', 'Manager']] as const) for (const lang of ['en', 'de']) {
        const { record } = fingerprintLib.fingerprint(await s.text(`?tab=${tab}`, { roles, lang }));
        assert.equal(record.body, recorded('fingerprints', `settings-${tab}|${identity}|${lang}`).fingerprint!.body, `${tab} ${identity} ${lang}`);
    }
});

test('categories: colour, template and location switch of each, texts that stay texts, and a token in every form', async (t) => {
    const s = app(t);
    assert.match(await s.text('?tab=categories'), /No categories yet\. Add one to start organizing your inventory\./);
    add(s.file, 'NumberTemplates', { Id: 3, Kind: 1, Prefix: 'H-', NextNumber: 1, Digits: 3 });
    addItem(s.file, 1, 0, { SKU: 'h-001' });
    add(s.file, 'Categories', { Id: 7, Name: HOSTILE, Color: '"><script>x', LocationRequired: 1, NumberTemplateId: 3 });
    add(s.file, 'Categories', { Id: 8, Name: 'Plain', Color: null, LocationRequired: 0 });
    add(s.file, 'Categories', { Id: 6, Name: 'able', Color: null, LocationRequired: 0 });
    const page = await s.text('?tab=categories');
    assert.deepEqual(listed(page), ['7', '8', '6'], "SQLite's order of the names");
    assert.ok(!page.includes('<img src=x') && !page.includes('"><script>x'));
    assert.equal(count(page, `data-name="${ESCAPED}"`), 3);
    assert.match(page, /data-template="3"\s+data-location-required="true"/);
    assert.match(page, /data-id="8" data-name="Plain" data-color="" data-template=""\s+data-location-required="false"/);
    assert.match(page, /<\/i> H-002<\/span>/);
    assert.equal(count(page, '<option value="3">H-002</option>'), 2);
    assert.ok(page.includes(`confirm(t('Delete category \\'{0}\\'? Items`));
    assert.match(page, /settings-catalog\.js\?v=/);
    const posts = count(page, '<form method="post"');
    assert.ok(posts >= 4 && count(page, 'name="__RequestVerificationToken"') >= posts);
    // Without the module neither the template of a category nor the choice of one
    const off = app(t, { off: ['numbers'] });
    contractRows(off);
    sql(off.file, 'UPDATE Categories SET NumberTemplateId = 1');
    const without = await off.text('?tab=categories');
    assert.ok(!without.includes('numberTemplateId') && !without.includes('bi-123"></i> IT-'));
    assert.ok(!(await s.text('?tab=categories', { roles: 'Viewer' })).includes('cats-tbody'));
});

test('tags: the colour of each comes from its name as in the browser, and texts stay texts', async (t) => {
    const s = app(t);
    assert.match(await s.text('?tab=tags'), /No tags yet\. Add one, or create tags inline while editing an item\./);
    for (const [id, name] of [[4, HOSTILE], [5, 'able'], [6, 'Zoo']] as const) addTag(s.file, id, name);
    const page = await s.text('?tab=tags');
    assert.deepEqual(listed(page), ['4', '6', '5'], "SQLite's order of the names");
    assert.match(page, /settings-catalog\.js\?v=/);
    assert.ok(!page.includes('<img src=x'));
    assert.equal(count(page, `data-name="${ESCAPED}"`), 3);
    assert.ok(!(await s.text('?tab=tags', { roles: 'Viewer' })).includes('tags-tbody'));
    // The sum by itself, in whole numbers of any size, cut to 32 bits with a sign at the end
    const PALETTE = ['#0d6efd', '#198754', '#dc3545', '#ffc107', '#fd7e14', '#6f42c1', '#d63384', '#0dcaf0', '#20c997', '#6c757d', '#212529'];
    for (const name of ['', 'a', 'Fragile', 'FRAGILE', 'Öl', 'a much longer name of a tag 12345', '😀 tag']) {
        const sum = [...Array(name.length).keys()].reduce((n, i) => n * 31n + BigInt(name.toLowerCase().charCodeAt(i)), 0n);
        const cut = Number(BigInt.asIntN(32, sum));
        const color = PALETTE[Math.abs(cut) % 11]!;
        assert.deepEqual(tagColor(name), { color, darkText: ['#ffc107', '#0dcaf0', '#20c997'].includes(color) }, name);
    }
});

test('the window of a category: what is in it, the others in the order of the language, and an item moved', async (t) => {
    const s = app(t);
    contractRows(s);
    for (const [id, name, sku, category] of [[1, 'able', null, 1], [2, 'Zoo', 'S-1', 1], [3, 'Zange', null, null], [4, 'äpfel', null, 2], [5, 'Birne', 'S-5', null]] as const)
        addItem(s.file, id, 1, { Name: name, SKU: sku, CategoryId: category, CheckedOutCount: 0, LostCount: 0, OutForMaintenanceCount: 0 });
    const entry = (id: number, name: string, sku: string | null = null) => ({ id, name, sku });
    assert.deepEqual(await s.json('?handler=CategoryItemsJson&categoryId=1', { lang: 'de' }), [200, {
        inCategory: [entry(2, 'Zoo', 'S-1'), entry(1, 'able')],
        others: [{ ...entry(4, 'äpfel'), category: 'Tools' }, { ...entry(5, 'Birne', 'S-5'), category: '' }, { ...entry(3, 'Zange'), category: '' }],
    }]);
    for (const query of ['', '&categoryId=', '&categoryId=x', '&categoryId=99'])
        assert.deepEqual((await s.json(`?handler=CategoryItemsJson${query}`))[1] as { inCategory: unknown[] }, { ...(await s.json('?handler=CategoryItemsJson'))[1] as object, inCategory: [] }, query);
    const set = (form: Record<string, string>, lang = 'en') => s.json('?handler=SetItemCategory', { form, lang });
    assert.deepEqual(await set({ itemId: '3', newCategoryId: '2' }), [200, { success: true }]);
    assert.deepEqual(await set({ itemId: '1', newCategoryId: '0' }), [200, { success: true }]);
    assert.deepEqual(await set({ itemId: '2' }), [200, { success: true }]);
    assert.deepEqual(s.all('InventoryItems').map((r) => r['CategoryId']), [null, null, 2, 2, null]);
    assert.deepEqual(await set({ itemId: '3', newCategoryId: '99' }, 'de'), [200, { success: false, error: 'Diese Kategorie gibt es nicht mehr. Eine andere wählen.' }]);
    assert.deepEqual(await set({}, 'de'), [200, { success: false, error: 'Artikel 0 nicht gefunden.' }]);
});

test('the window of a tag: the items with it and those without, given and taken away', async (t) => {
    const s = app(t);
    addItem(s.file, 1, 0, { Name: 'zebra', SKU: 'S-1' });
    addItem(s.file, 2, 0, { Name: 'Able' });
    addTag(s.file, 1, 'red', 1);
    addTag(s.file, 2, 'blue', 1, 2);
    const zebra = { id: 1, name: 'zebra', sku: 'S-1' }, able = { id: 2, name: 'Able', sku: null };
    assert.deepEqual(await s.json('?handler=TagItemsJson&tagId=1'), [200, { tagged: [zebra], others: [able] }]);
    const set = (itemId: string, tagId: string, assigned: string) => s.json('?handler=SetItemTag', { form: { itemId, tagId, assigned } });
    assert.deepEqual(await set('2', '1', 'true'), [200, { success: true }]);
    assert.deepEqual(await set('1', '1', 'false'), [200, { success: true }]);
    assert.deepEqual(await s.json('?handler=TagItemsJson&tagId=1'), [200, { tagged: [able], others: [zebra] }]);
    assert.deepEqual(await s.json('?handler=TagItemsJson&tagId=2'), [200, { tagged: [able, zebra], others: [] }]);
    assert.deepEqual(await s.json('?handler=TagItemsJson'), [200, { tagged: [], others: [able, zebra] }]);
    assert.deepEqual(await set('99', '1', 'true'), [200, { success: false, error: 'Item 99 not found.' }]);
    assert.deepEqual(s.all('ActivityLogs').slice(-2).map((r) => [r['Action'], r['Username'], r['Details']]),
        [['TagAdded', 'alex', "'Able' tag 'red' added"], ['TagRemoved', 'alex', "'zebra' tag 'red' removed"]]);
    // Without the field "assigned" the tag is taken away
    assert.deepEqual(await s.json('?handler=SetItemTag', { form: { itemId: '2', tagId: '1' } }), [200, { success: true }]);
    assert.deepEqual(await s.json('?handler=TagItemsJson&tagId=1'), [200, { tagged: [], others: [able, zebra] }]);
});

test('categories: whether their devices can have software (#459) is asked only while the module is on, and a form without the question leaves it', async (t) => {
    const s = app(t);
    contractRows(s);
    const tick = (): unknown[] => s.all('Categories').map((r) => r['HasSoftware'] === null ? null : Number(r['HasSoftware']));
    // As the browser sends the form: the box if it is ticked, then the hidden field
    const save = async (handler: string, isTicked: boolean | null, more: Record<string, string>): Promise<string> => {
        const form = new URLSearchParams(more);
        for (const value of [...(isTicked === true ? ['true'] : []), ...(isTicked === null ? [] : ['false'])]) form.append('hasSoftware', value);
        return (await s.post(handler, form))[2]!;
    };
    const edit = (isTicked: boolean | null): Promise<string> => save('EditCategory', isTicked, { categoryId: '1', name: 'Cables', color: '#20c997' });
    setting(s.file, 'module.software.enabled', 'true');
    const page = await s.text('?tab=categories');
    assert.deepEqual([count(page, 'name="hasSoftware" value="true"'), count(page, 'name="hasSoftware" value="false"'), count(page, 'data-has-software="false"')], [2, 2, 2]);
    for (const [isTicked, stored] of [[true, 1], [null, 1], [false, null], [null, null], [true, 1]] as const) {
        assert.equal(await edit(isTicked), 'success=Category updated.');
        assert.equal(tick()[0], stored);
    }
    assert.equal(count(await s.text('?tab=categories'), 'data-has-software="true"'), 1);
    for (const [name, isTicked] of [['A', true], ['B', false], ['C', null]] as const) await save('AddCategory', isTicked, { name });
    assert.deepEqual(tick(), [1, null, 1, null, null]);
    setting(s.file, 'module.software.enabled', 'false');
    assert.doesNotMatch(await s.text('?tab=categories'), /[hH]as-?[sS]oftware|can have software/);
    await edit(false);
    assert.equal(tick()[0], 1, 'a page from before the module was switched off');
});

test('categories: the answers of the forms, and what a form without a field leaves as it is', async (t) => {
    const s = app(t);
    contractRows(s);
    const say = (kind: string, text: string) => ['302', 'tab=categories', `${kind}=${text}`];
    assert.deepEqual(await s.post('AddCategory', { name: ' New ', color: '#112233', locationRequired: 'true', numberTemplateId: '1' }), say('success', "Category 'New' created."));
    assert.deepEqual(s.all('Categories')[2], { Id: 3, Name: 'New', Color: '#112233', LocationRequired: 1, NumberTemplateId: 1, HasSoftware: null });
    assert.deepEqual(await s.post('EditCategory', { categoryId: '3', name: 'Newer', color: '' }, 'de'), say('success', 'Kategorie geändert.'));
    assert.deepEqual(s.all('Categories')[2], { Id: 3, Name: 'Newer', Color: null, LocationRequired: 1, NumberTemplateId: 1, HasSoftware: null });
    // The form's box ticked, then its hidden field; the empty choice of a template
    addItem(s.file, 1, 0, { CategoryId: 3 });
    addItem(s.file, 2, 0, { CategoryId: 3 });
    const form = new URLSearchParams({ categoryId: '3', name: 'Newer', color: '', numberTemplateId: '' });
    form.append('locationRequired', 'true');
    form.append('locationRequired', 'false');
    assert.deepEqual(await s.post('EditCategory', form), say('success', 'Category updated. 2 of its items have no location yet.'));
    sql(s.file, "UPDATE InventoryItems SET Location = 'Shelf A' WHERE Id = 2");
    assert.deepEqual(await s.post('EditCategory', form), say('success', 'Category updated. 1 of its items has no location yet.'));
    assert.deepEqual(await s.post('EditCategory', { categoryId: '3', name: 'Newer', locationRequired: 'false' }), say('success', 'Category updated.'));
    assert.deepEqual(s.all('Categories')[2], { Id: 3, Name: 'Newer', Color: null, LocationRequired: 0, NumberTemplateId: null, HasSoftware: null });
    const before = s.all('Categories');
    assert.deepEqual(await s.post('AddCategory', { name: 'TOOLS' }), say('error', "A category named 'TOOLS' already exists."));
    assert.deepEqual(await s.post('AddCategory', { name: 'Other', numberTemplateId: '2' }, 'de'), say('error', 'Diese Nummernvorlage gibt es nicht mehr.'));
    assert.deepEqual(await s.post('EditCategory', { categoryId: '9', name: 'x' }), say('error', 'Category 9 not found.'));
    assert.deepEqual(await s.post('DeleteCategory', {}), say('error', 'Category 0 not found.'));
    assert.deepEqual(s.all('Categories'), before);
    assert.deepEqual(await s.post('DeleteCategory', { categoryId: '3' }), say('success', 'Category deleted.'));
    assert.deepEqual(s.all('InventoryItems').map((r) => r['CategoryId']), [null, null]);
});

test('tags: the answers of the forms', async (t) => {
    const s = app(t);
    const say = (kind: string, text: string) => ['302', 'tab=tags', `${kind}=${text}`];
    assert.deepEqual(await s.post('AddTag', { name: ' red ' }), say('success', "Tag 'red' created."));
    assert.deepEqual(await s.post('AddTag', { name: 'RED' }, 'de'), say('error', 'Das Schlagwort „RED“ gibt es bereits.'));
    assert.deepEqual(await s.post('AddTag', {}), say('error', 'Tag name is required.'));
    const tagId = String(s.all('Tags')[0]!['Id']);
    assert.deepEqual(await s.post('EditTag', { tagId, name: 'Red' }), say('success', 'Tag updated.'));
    assert.deepEqual(await s.post('EditTag', { name: 'Red' }), say('error', 'Tag 0 not found.'));
    assert.deepEqual(s.all('Tags').map((r) => r['Name']), ['Red']);
    assert.deepEqual(await s.post('DeleteTag', { tagId }), say('success', 'Tag deleted.'));
    assert.deepEqual(await s.post('DeleteTag', { tagId }, 'de'), say('error', `Schlagwort ${tagId} nicht gefunden.`));
});

test('while another program writes: 503, and nothing is changed', async (t) => {
    const s = app(t);
    contractRows(s);
    addItem(s.file, 1, 0);
    const state = () => JSON.stringify(['Categories', 'Tags', 'InventoryItems', 'ActivityLogs'].map(s.all));
    const before = state(), busy = openDb(s.file);
    execute(busy, 'BEGIN IMMEDIATE');
    try {
        for (const [handler, form] of [['AddCategory', { name: 'New' }], ['DeleteTag', { tagId: '1' }], ['SetItemCategory', { itemId: '1', newCategoryId: '1' }],
            ['SetItemTag', { itemId: '1', tagId: '1', assigned: 'true' }]] as const)
            assert.equal((await s.ask(`?handler=${handler}`, { form: { ...form }, headers: sentAgo(11_500) })).status, 503, handler);
    } finally {
        execute(busy, 'ROLLBACK');
        busy.close();
    }
    assert.equal(state(), before);
});

test('a request sent on 12 s ago: 503, and nothing is changed though the database is free', async (t) => {
    const s = app(t);
    contractRows(s);
    addItem(s.file, 1, 0);
    const state = () => JSON.stringify(['Categories', 'Tags', 'InventoryItems', 'InventoryItemTags', 'ActivityLogs']
        .map((table) => rows(s.file, `SELECT * FROM ${table} ORDER BY 1, 2`)));
    const before = state();
    const forms: Record<string, Record<string, string>> = {
        AddCategory: { name: 'New' }, EditCategory: { categoryId: '1', name: 'Newer' }, DeleteCategory: { categoryId: '1' },
        AddTag: { name: 'new' }, EditTag: { tagId: '1', name: 'newer' }, SetItemCategory: { itemId: '1', newCategoryId: '2' },
        SetItemTag: { itemId: '1', tagId: '1', assigned: 'true' }, DeleteTag: { tagId: '1' },
    };
    for (const [handler, form] of Object.entries(forms)) {
        assert.equal((await s.ask(`?handler=${handler}`, { form, headers: sentAgo(12_000) })).status, 503, handler);
        assert.equal(state(), before, handler);
    }
    // The same forms are saved for a request that is still there
    for (const [handler, form] of Object.entries(forms)) {
        const last = state();
        assert.notEqual((await s.ask(`?handler=${handler}`, { form })).status, 503, handler);
        assert.notEqual(state(), last, handler);
    }
});
