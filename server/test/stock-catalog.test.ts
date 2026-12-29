// Categories and tags (src/stock/{categories,tags}.ts) and the fields of an item the Settings page writes
// (src/stock/item-fields.ts), #65 step 11: the rules, that a refused change writes nothing, and that no row of any table points
// at a category or tag that was deleted, found by the links and the columns of the tables themselves.
import assert from 'node:assert/strict';
import test from 'node:test';
import { columnsOf } from '../src/db/db.ts';
import { linksOf } from '../src/db/start/tables.ts';
import { addCategory, deleteCategory, editCategory, type CategoryInput } from '../src/stock/categories.ts';
import { consume } from '../src/stock/consume.ts';
import { setItemCategory, setItemPublic, setItemTag } from '../src/stock/item-fields.ts';
import { setItemLocation } from '../src/stock/item-location.ts';
import { KIT } from '../src/stock/items.ts';
import { CLIENT_NUMBER } from '../src/stock/numbers.ts';
import { checkOut } from '../src/stock/records.ts';
import { addTag, deleteTag, editTag } from '../src/stock/tags.ts';
import { openDb, tablesOf } from './any-db.ts';
import { items, rows } from './item-helpers.ts';
import { NOW_TEXT, refusal, sql } from './stock-helpers.ts';
import { addItem, addTag as tagRow } from './stock-read-helpers.ts';
import { setting } from './step7-helpers.ts';

type Items = ReturnType<typeof items>;
const input = (more: Partial<CategoryInput> = {}): CategoryInput => ({ name: 'Tools', color: null, locationRequired: null, ...more });
const all = (s: Items, table: string) => rows(s.file, `SELECT * FROM ${table} ORDER BY Id`).map((r) => ({ ...r }));
const logs = (s: Items): unknown[] => s.logs().map((l) => [l['Username'], l['Action'], l['EntityType'], l['EntityId'], l['Details']]);

/** What refers to a category or tag: a row that does. A new table that names one needs a recipe here, and its line in the delete. */
const REFERRING: Record<'Categories' | 'Tags', Record<string, (s: Items, id: number) => void>> = {
    Categories: { InventoryItems: (s, id) => sql(s.file, 'UPDATE InventoryItems SET CategoryId = ? WHERE Id = ?', id, s.reusable(`Item ${id}`, 1)) },
    Tags: { InventoryItemTags: (s, id) => sql(s.file, 'INSERT INTO InventoryItemTags (InventoryItemId, TagId) VALUES (?, ?)', s.reusable(`Item ${id}`, 1), id) },
};
const COLUMN = { Categories: /^CategoryId$/, Tags: /^TagId$/ };

for (const [table, remove] of [['Categories', deleteCategory], ['Tags', deleteTag]] as const) {
    test(`${table}: nothing refers to a deleted one, in any table of the database, and the others keep theirs`, async (t) => {
        const s = items(t), recipes = REFERRING[table];
        const db = openDb(s.file, { readOnly: true });
        t.after(() => db.close());
        const found = tablesOf(db).filter((name) => linksOf().some((link) => link.table === name && link.to === table) || columnsOf(db, name).some((column) => COLUMN[table].test(column)));
        assert.deepEqual(found.sort(), Object.keys(recipes).sort(), 'a table without a recipe, or a recipe without its table');
        for (const id of [1, 2]) {
            sql(s.file, table === 'Tags' ? 'INSERT INTO Tags (Id, Name) VALUES (?, ?)' : 'INSERT INTO Categories (Id, Name, LocationRequired) VALUES (?, ?, 0)', id, `n${id}`);
            for (const recipe of Object.values(recipes)) recipe(s, id);
        }
        const counts = () => found.map((name) => {
            const key = table === 'Tags' ? 'TagId' : 'CategoryId';
            return [1, 2].map((id) => Number(rows(s.file, `SELECT count(*) AS n FROM "${name}" WHERE "${key}" = ?`, id)[0]!['n']));
        });
        assert.ok(counts().every(([one, two]) => one === 1 && two === 1));
        const before = s.item(1);
        await s.book((c) => remove(c, 1));
        assert.ok(counts().every(([one, two]) => one === 0 && two === 1));
        assert.deepEqual(s.names(table), ['n2']);
        assert.equal(all(s, 'InventoryItems').length, 2, 'the items stay');
        assert.deepEqual({ ...s.item(1) }, { ...before, CategoryId: null }, 'and are not changed otherwise');
        assert.deepEqual([s.logs(), s.messages()], [[], []]);
        s.sound();
        const whole = s.whole();
        assert.match(await refusal(s.book((c) => remove(c, 1))), /^(Category|Tag) 1 not found\.$/);
        assert.equal(s.whole(), whole);
    });
}

/** It would stand in the style of a page: anything but #rrggbb is refused. */
const NO_COLORS = ['red', '#fff', '#12345g', '#1122334', '112233', '#112233;position:fixed;inset:0', 'url(//example.org/x)', '#112233\n;'];

test('a new category: its name and colour trimmed, a blank colour none, and what is refused writes nothing', async (t) => {
    const s = items(t);
    assert.equal(await s.book((c) => addCategory(c, input({ name: ' Tools ', color: ' #112233 ', locationRequired: true }))), 1);
    assert.equal(await s.book((c) => addCategory(c, input({ name: 'Öl', color: ' ' }))), 2);
    assert.deepEqual(all(s, 'Categories'), [
        { Id: 1, Name: 'Tools', Color: '#112233', LocationRequired: 1, NumberTemplateId: null, HasSoftware: null },
        { Id: 2, Name: 'Öl', Color: null, LocationRequired: 0, NumberTemplateId: null, HasSoftware: null },
    ]);
    const before = s.whole();
    for (const [name, message] of [[null, 'Category name is required.'], [' \u00a0', 'Category name is required.'], ['TOOLS', "A category named 'TOOLS' already exists."],
        [' öl ', "A category named 'öl' already exists."]] as const)
        assert.equal(await refusal(s.book((c) => addCategory(c, input({ name })))), message);
    for (const color of NO_COLORS) {
        assert.equal(await refusal(s.book((c) => addCategory(c, input({ name: 'New', color })))), 'Choose a color from the list.', color);
        assert.equal(await refusal(s.book((c) => editCategory(c, 1, input({ name: 'Tools', color })))), 'Choose a color from the list.', color);
    }
    assert.equal(s.whole(), before);
});

test('a category changed: what the form does not hold stays, its own name in another case is free, another one is not', async (t) => {
    const s = items(t), template = s.template('A-');
    const id = await s.book((c) => addCategory(c, input({ name: 'Öl', color: '#112233', locationRequired: true, template })));
    s.category('Tools');
    assert.deepEqual(await s.book((c) => editCategory(c, id, input({ name: ' öl ' }))), { withoutLocation: 0 });
    assert.deepEqual(all(s, 'Categories')[0], { Id: id, Name: 'öl', Color: null, LocationRequired: 1, NumberTemplateId: template, HasSoftware: null });
    await s.book((c) => editCategory(c, id, input({ name: 'Fluids', color: '#445566', locationRequired: false, template: null })));
    assert.deepEqual(all(s, 'Categories')[0], { Id: id, Name: 'Fluids', Color: '#445566', LocationRequired: 0, NumberTemplateId: null, HasSoftware: null });
    const before = s.whole();
    for (const [at, name, message] of [[id, '', 'Category name is required.'], [999, '', 'Category name is required.'], [999, 'Tools', 'Category 999 not found.'],
        [id, 'tools', "A category named 'tools' already exists."]] as const)
        assert.equal(await refusal(s.book((c) => editCategory(c, at, input({ name })))), message);
    assert.equal(s.whole(), before);
});

test('two names that differ only in the case of an accented letter: each row can be saved as it is, and no third one is made', async (t) => {
    const s = items(t), names = ['ÄRZTE', 'Ärzte'];
    for (const [i, name] of names.entries()) {
        sql(s.file, 'INSERT INTO Categories (Id, Name, LocationRequired) VALUES (?, ?, 0)', i + 1, name);
        sql(s.file, 'INSERT INTO Tags (Id, Name) VALUES (?, ?)', i + 1, name);
    }
    for (const [i, name] of names.entries()) {
        await s.book((c) => editCategory(c, i + 1, input({ name, color: '#112233', locationRequired: true })));
        await s.book((c) => editTag(c, i + 1, name));
    }
    assert.deepEqual(all(s, 'Categories'), names.map((Name, i) => ({ Id: i + 1, Name, Color: '#112233', LocationRequired: 1, NumberTemplateId: null, HasSoftware: null })));
    assert.deepEqual(s.names('Tags').sort(), [...names].sort());
    const before = s.whole();
    assert.equal(await refusal(s.book((c) => editCategory(c, 1, input({ name: 'ärzte' })))), "A category named 'ärzte' already exists.");
    assert.equal(await refusal(s.book((c) => editTag(c, 1, 'ärzte'))), "A tag named 'ärzte' already exists.");
    assert.equal(s.whole(), before);
});

test('the number template of a category: one for items, only while the module is on; a wrong one saves nothing', async (t) => {
    const s = items(t), forItems = s.template('A-'), forClients = s.template('K-', 1, 1, CLIENT_NUMBER);
    const id = await s.book((c) => addCategory(c, input({ template: forItems })));
    const templateOf = () => all(s, 'Categories')[0]!['NumberTemplateId'];
    assert.equal(templateOf(), forItems);
    const before = s.whole();
    for (const template of [forClients, 999]) {
        assert.equal(await refusal(s.book((c) => addCategory(c, input({ name: 'Other', template })))), 'This number template no longer exists.');
        assert.equal(await refusal(s.book((c) => editCategory(c, id, input({ name: 'Other', template })))), 'This number template no longer exists.');
    }
    assert.equal(s.whole(), before);
    setting(s.file, 'module.numbers.enabled', 'false');
    await s.book((c) => editCategory(c, id, input({ template: null })));
    assert.equal(templateOf(), forItems, 'kept while the module is off');
    const off = await s.book((c) => addCategory(c, input({ name: 'Off', template: 999 })));
    assert.equal(all(s, 'Categories').find((r) => r['Id'] === off)!['NumberTemplateId'], null);
});

test('a category that needs a location now: how many of its items have none; a kit needs none', async (t) => {
    const s = items(t), id = s.category('Tools'), other = s.category('Other');
    const ids = [null, '', ' \u00a0', 'Shelf A'].map((place, i) => {
        const item = s.reusable(`Item ${i}`, 1);
        sql(s.file, 'UPDATE InventoryItems SET CategoryId = ?, Location = ? WHERE Id = ?', id, place, item);
        return item;
    });
    sql(s.file, 'UPDATE InventoryItems SET CategoryId = ? WHERE Id = ?', other, s.reusable('Elsewhere', 1));
    addItem(s.file, 90, KIT);
    sql(s.file, 'UPDATE InventoryItems SET CategoryId = ?, Location = NULL WHERE Id = 90', id);
    assert.equal(ids.length, 4);
    assert.deepEqual(await s.book((c) => editCategory(c, id, input({ locationRequired: true }))), { withoutLocation: 3 });
    // Only a form that says so asks for the count
    assert.deepEqual(await s.book((c) => editCategory(c, id, input())), { withoutLocation: 0 });
});

test('tags: added and renamed trimmed; blank, taken in any case or gone is refused', async (t) => {
    const s = items(t);
    assert.equal(await s.book((c) => addTag(c, ' Öl ')), 'Öl');
    assert.equal(await s.book((c) => addTag(c, 'red')), 'red');
    await s.book((c) => editTag(c, 2, ' RED '));
    assert.deepEqual(s.names('Tags'), ['Öl', 'RED']);
    const before = s.whole();
    assert.equal(await refusal(s.book((c) => addTag(c, ' '))), 'Tag name is required.');
    assert.equal(await refusal(s.book((c) => addTag(c, 'öl'))), "A tag named 'öl' already exists.");
    for (const [id, name, message] of [[2, null, 'Tag name is required.'], [999, 'x', 'Tag 999 not found.'], [2, 'ÖL', "A tag named 'ÖL' already exists."]] as const)
        assert.equal(await refusal(s.book((c) => editTag(c, id, name))), message);
    assert.equal(s.whole(), before);
    assert.deepEqual([s.logs(), s.messages()], [[], []]);
});

test('the category of an item: the log names both, and nothing else of the item changes', async (t) => {
    const s = items(t), tools = s.category('Tools'), strict = s.category('Strict', true);
    const drill = s.reusable('Drill', 5);
    sql(s.file, 'UPDATE InventoryItems SET CheckedOutCount = 2, Location = NULL WHERE Id = ?', drill);
    const before = s.item(drill);
    await s.book((c) => setItemCategory(c, drill, tools));
    assert.deepEqual({ ...s.item(drill) }, { ...before, CategoryId: tools, UpdatedAt: NOW_TEXT });
    const changed = s.whole();
    assert.equal(await refusal(s.book((c) => setItemCategory(c, drill, strict))), "Location is required for items in category 'Strict'.");
    assert.equal(await refusal(s.book((c) => setItemCategory(c, drill, 999))), 'This category no longer exists. Choose another one.');
    assert.equal(await refusal(s.book((c) => setItemCategory(c, 999, tools))), 'Item 999 not found.');
    assert.equal(s.whole(), changed);
    sql(s.file, "UPDATE InventoryItems SET Location = 'Shelf A' WHERE Id = ?", drill);
    await s.book((c) => setItemCategory(c, drill, strict));
    await s.book((c) => setItemCategory(c, drill, null));
    assert.equal(s.item(drill)['CategoryId'], null);
    assert.deepEqual(logs(s), [['none', 'Tools'], ['Tools', 'Strict'], ['Strict', 'none']]
        .map(([from, to]) => ['alex', 'CategoryChanged', 'InventoryItem', drill, `'Drill' category changed from '${from}' to '${to}'`]));
    assert.deepEqual(s.messages(), []);
});

test('an item without a location can leave a category that needs one', async (t) => {
    const s = items(t), strict = s.category('Strict', true), drill = s.reusable('Drill', 5);
    sql(s.file, 'UPDATE InventoryItems SET CategoryId = ?, Location = NULL WHERE Id = ?', strict, drill);
    await s.book((c) => setItemCategory(c, drill, null));
    assert.deepEqual([s.item(drill)['CategoryId'], s.item(drill)['Location']], [null, null]);
});

test('single fields set while the item is booked: no booking is undone', async (t) => {
    const s = items(t), tools = s.category('Tools'), drill = s.reusable('Drill', 100), screws = s.consumable('Screws', 100);
    await Promise.all(Array.from({ length: 15 }, (_, i) => [
        s.book((c) => checkOut(c, { itemId: drill, checkedOutBy: 'Sam', quantity: 1, notes: null })),
        s.book((c) => setItemLocation(c, drill, `Shelf ${i}`)),
        s.book((c) => setItemCategory(c, drill, i % 2 === 0 ? tools : null)),
        s.book((c) => consume(c, { itemId: screws, quantity: 2, notes: null })),
        s.book((c) => setItemPublic(c, screws, i % 2 === 0)),
    ]).flat());
    assert.deepEqual([s.counters(drill).checkedOut, s.counters(screws).quantity, s.differences()], [15, 70, []]);
});

test('a tag of an item: given once and taken away, the others stay; one that is gone changes nothing', async (t) => {
    const s = items(t), drill = s.reusable('Drill', 1), before = s.item(drill);
    tagRow(s.file, 1, 'a', drill);
    tagRow(s.file, 2, 'b');
    for (const [tag, assigned, want] of [[2, true, ['a', 'b']], [2, true, ['a', 'b']], [1, false, ['b']], [1, false, ['b']], [999, true, ['b']]] as const) {
        await s.book((c) => setItemTag(c, drill, tag, assigned));
        assert.deepEqual(s.tagsOf(drill), want);
    }
    assert.deepEqual({ ...s.item(drill) }, { ...before });
    assert.deepEqual(s.logs().map((l) => [l['Action'], l['EntityId'], l['Details']]), [
        ...[1, 2].map(() => ['TagAdded', drill, "'Drill' tag 'b' added"]), ...[1, 2].map(() => ['TagRemoved', drill, "'Drill' tag 'a' removed"]),
        ['TagAdded', drill, "'Drill' tag '999' added"],
    ]);
    const whole = s.whole();
    assert.equal(await refusal(s.book((c) => setItemTag(c, 999, 1, true))), 'Item 999 not found.');
    assert.equal(s.whole(), whole);
    s.sound();
});

test('whether the public page shows an item: without a row in the log; one that is gone is refused', async (t) => {
    const s = items(t), drill = s.reusable('Drill', 1), before = s.item(drill);
    await s.book((c) => setItemPublic(c, drill, true));
    assert.deepEqual({ ...s.item(drill) }, { ...before, IsPublic: 1, UpdatedAt: NOW_TEXT });
    await s.book((c) => setItemPublic(c, drill, false));
    assert.deepEqual({ ...s.item(drill) }, { ...before, IsPublic: 0, UpdatedAt: NOW_TEXT });
    assert.equal(await refusal(s.book((c) => setItemPublic(c, 999, true))), 'Item 999 not found.');
    assert.deepEqual(s.logs(), []);
});
