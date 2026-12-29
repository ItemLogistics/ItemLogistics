// Tags, categories and the names kept during an import (src/stock/names.ts, #65 step 10i).
// Runs on both databases: where the next Id comes from is asked in the words of each
import assert from 'node:assert/strict';
import test from 'node:test';
import { addLocation, findLocation } from '../src/stock/item-location.ts';
import { createCategory, findOrCreateTags, insertCategory, Names, nameTaken, setTags } from '../src/stock/names.ts';
import { POSTGRES } from './any-db.ts';
import { items, newItem, rows } from './item-helpers.ts';
import { checkNew, insertNew, type NewItem } from '../src/stock/item-write.ts';
import { NewRows, writeRows } from '../src/stock/new-rows.ts';
import { refusal } from './stock-helpers.ts';
import { addTag } from './stock-read-helpers.ts';

test('tags: trimmed, blank and repeated ones left out, one in another case is the one that is there', async (t) => {
    const s = items(t);
    addTag(s.file, 1, 'Öl');
    addTag(s.file, 2, 'red');
    assert.deepEqual(await s.book((c) => findOrCreateTags(c, [' ÖL ', '', '  ', 'New', 'NEW', 'red', 'öl'])), [1, 3, 2]);
    assert.deepEqual(s.names('Tags'), ['Öl', 'red', 'New'], 'the first spelling');
    assert.deepEqual(await s.book((c) => findOrCreateTags(c, [])), []);
    // Two that differ only in case, from before: the one written so wins, else the first
    addTag(s.file, 4, 'RED');
    assert.deepEqual(await s.book((c) => [findOrCreateTags(c, ['RED']), findOrCreateTags(c, ['Red'])]), [[4], [2]]);
});

test('setTags replaces: what is not wanted goes, what is missing comes, the rest is not touched', async (t) => {
    const s = items(t);
    const drill = s.reusable('Drill', 1), saw = s.reusable('Saw', 1);
    addTag(s.file, 1, 'a', drill, saw);
    addTag(s.file, 2, 'b', drill);
    addTag(s.file, 3, 'c');
    await s.book((c) => setTags(c, drill, [2, 3, 3]));
    assert.deepEqual([s.tagsOf(drill), s.tagsOf(saw)], [['b', 'c'], ['a']]);
    await s.book((c) => setTags(c, drill, []));
    assert.deepEqual([s.tagsOf(drill), s.tagsOf(saw), s.names('Tags')], [[], ['a'], ['a', 'b', 'c']]);
});

test('a name is taken in any case, but not by the row that has it', (t) => {
    const s = items(t);
    const tools = s.category('Tools'), offices = s.category('Ämter');
    addTag(s.file, 1, 'red');
    const taken = (...args: [table: 'Categories' | 'Tags', name: string, except?: number]) => s.access.read((db) => nameTaken(db, ...args));
    assert.deepEqual([taken('Categories', ' TOOLS '), taken('Categories', 'ämter'), taken('Categories', 'Tool'), taken('Categories', 'red')], [true, true, false, false]);
    assert.deepEqual([taken('Categories', 'tools', tools), taken('Categories', 'tools', offices)], [false, true]);
    assert.deepEqual([taken('Tags', 'RED'), taken('Tags', 'Tools')], [true, false]);
});

test('a new category: trimmed, without a log or a message; blank or taken it is refused with the reason', async (t) => {
    const s = items(t);
    assert.deepEqual(await s.book((c) => createCategory(c, ' Tools ', ' #112233 ')), { id: 1, name: 'Tools', color: '#112233' });
    assert.deepEqual(await s.book((c) => createCategory(c, 'Parts', ' ')), { id: 2, name: 'Parts', color: null });
    assert.deepEqual(rows(s.file, 'SELECT * FROM Categories WHERE Id = 1').map((r) => ({ ...r })),
        [{ Id: 1, Name: 'Tools', Color: '#112233', LocationRequired: 0, NumberTemplateId: null, HasSoftware: null }]);
    const before = s.whole();
    for (const name of [null, '', ' \u00a0']) assert.equal(await refusal(s.book((c) => createCategory(c, name, null))), 'Category name is required.');
    assert.equal(await refusal(s.book((c) => createCategory(c, 'New', '#112233;inset:0'))), 'Choose a color from the list.');
    assert.equal(await refusal(s.book((c) => createCategory(c, ' TOOLS', null))), "A category named 'TOOLS' already exists.");
    assert.equal(s.whole(), before);
    assert.deepEqual([s.logs(), s.messages()], [[], []]);
});

test('Names finds what the change has made', async (t) => {
    const s = items(t);
    s.insert('Locations', { Name: 'Lager Ä' });
    s.insert('Locations', { Name: 'LAGER ä' });
    s.category('Tools', true);
    const template = s.template('K-');
    s.client(1, 'c-1', 'Ada', null);
    s.reusable('Drill', 1, 'Dr-1');
    await s.book((c) => {
        const names = new Names(c.db);
        assert.deepEqual([' lager ä', 'LAGER ä', 'New'].map((n) => findLocation(c, n, names)), ['Lager Ä', 'LAGER ä', null]);
        assert.deepEqual([' lager ä', 'LAGER ä', 'New'].map((n) => findLocation(c, n)), ['Lager Ä', 'LAGER ä', null], 'the same without the cache');
        assert.equal(addLocation(c, ' New ', names), 'New');
        assert.deepEqual([findLocation(c, 'new', names), findLocation(c, 'new')], ['New', 'New']);

        assert.deepEqual(names.categoryNamed(' tools'), { id: 1, name: 'Tools', locationRequired: true, templateId: null });
        const id = insertCategory(c, 'Ämter', null, names);
        assert.deepEqual([names.categoryNamed('ämter')?.id, names.category(id)?.name, names.category(99), names.categoryNamed('x')], [id, 'Ämter', null, null]);

        // A number saved before the first look is read, one saved after it is added
        const save = (sku: string | null, templateId: number | null = null) => insertNew(c, checkNew(c, newItem({ sku, templateId }), names), { names });
        save('k-1');
        assert.equal(save(null, template).number, 'K-2');
        save('k-3');
        assert.equal(save(null, template).number, 'K-4');
        assert.deepEqual([...names.numbers()].sort(), ['C-1', 'DR-1', 'K-1', 'K-2', 'K-3', 'K-4']);
    });
    s.sound();
});

test('rows of an import that share new names make each of them once, and all rows together read each table once', async (t) => {
    const s = items(t);
    const tools = s.category('Tools'), template = s.template('K-');
    s.insert('Locations', { Name: 'Lager' });
    addTag(s.file, 1, 'red');
    await s.book((c) => {
        const names = new Names(c.db), rows = new NewRows(4), statements: string[] = [], prepare = c.db.prepare.bind(c.db);
        const save = (more: Partial<NewItem>) => insertNew(c, checkNew(c, newItem({ templateId: template, ...more }), names), { names, rows });
        c.db.prepare = (sql: string) => { statements.push(sql); return prepare(sql); };
        // Where the next Id comes from is asked in the words of each database
        const own = c.db.postgres?.own.bind(c.db.postgres), nextIds = POSTGRES ? 'pg_get_serial_sequence' : 'sqlite_sequence';
        if (own !== undefined) c.db.postgres!.own = (sql: string) => { statements.push(sql); return own(sql); };
        save({ location: 'Shelf Ä', newCategory: 'Neu Ö', tags: ['Rot Ü'] });
        save({ location: ' SHELF ä', newCategory: 'NEU ö ', tags: ['ROT ü', 'rot Ü'] });
        save({ location: 'Regal', newCategory: 'Other', tags: ['new'] });
        save({ location: 'LAGER', categoryId: tools, tags: ['RED', 'NEW'] });
        writeRows(c, rows);
        for (const name of ['prepare', 'own']) Reflect.deleteProperty(c.db, name);
        // The one template that gives the number is read for each row on purpose, and the last Id once for all of them
        assert.equal(statements.filter((q) => q.includes(nextIds)).length, 1);
        const read = statements.filter((q) => !q.endsWith('WHERE "n"."Id" = ?') && !q.includes(nextIds))
            .flatMap((q) => [...q.matchAll(/FROM "(Categories|Clients|InventoryItems|Locations|NumberTemplates|Tags)"/g)].map((m) => m[1]));
        assert.deepEqual(read.sort(), ['Categories', 'Clients', 'InventoryItems', 'Locations', 'NumberTemplates', 'Tags']);
    });
    assert.deepEqual([s.names('Locations'), s.names('Categories'), s.names('Tags')], [['Lager', 'Shelf Ä', 'Regal'], ['Tools', 'Neu Ö', 'Other'], ['red', 'Rot Ü', 'new']]);
    assert.deepEqual(rows(s.file, 'SELECT SKU, Location, CategoryId FROM InventoryItems ORDER BY Id').map((r) => Object.values(r)),
        [['K-1', 'Shelf Ä', tools + 1], ['K-2', 'Shelf Ä', tools + 1], ['K-3', 'Regal', tools + 2], ['K-4', 'Lager', tools]]);
    assert.deepEqual([1, 2, 3, 4].map((id) => s.tagsOf(id)), [['Rot Ü'], ['Rot Ü'], ['new'], ['red', 'new']]);
    s.sound();
});

test('a template gives no number that another row of the import names', async (t) => {
    const s = items(t);
    const template = s.template('K-');
    const numbers = await s.book((c) => {
        const names = new Names(c.db), typed = new Set(['K-2', 'K-3']);
        const save = (sku: string | null) => insertNew(c, checkNew(c, newItem({ sku, templateId: template }), names), { names, alsoInUse: typed }).number;
        return [save(null), save(null), save('k-2'), save('K-3'), save(null)];
    });
    assert.deepEqual([numbers, s.next()], [['K-1', 'K-4', null, null, 'K-5'], [6]]);
    assert.deepEqual(rows(s.file, 'SELECT SKU FROM InventoryItems ORDER BY Id').map((r) => r['SKU']), ['K-1', 'K-4', 'k-2', 'K-3', 'K-5']);
});

test('a template gives no number of an item that still waits to be written, also one saved before the numbers were read', async (t) => {
    const s = items(t);
    const template = s.template('K-');
    await s.book((c) => {
        const names = new Names(c.db), waiting = new NewRows(3);
        const save = (sku: string | null) => insertNew(c, checkNew(c, newItem({ sku, templateId: template }), names), { names, rows: waiting }).number;
        assert.deepEqual([save('k-1'), save(null), waiting.items.length], [null, 'K-2', 2]);
        assert.deepEqual([save('K-3'), save(null)], [null, 'K-4']);
        writeRows(c, waiting);
    });
    assert.deepEqual(rows(s.file, 'SELECT SKU FROM InventoryItems ORDER BY Id').map((r) => r['SKU']), ['k-1', 'K-2', 'K-3', 'K-4']);
});

test('a change that is run again starts with fresh names', async (t) => {
    const s = items(t);
    const template = s.template('K-');
    let runs = 0;
    // The first run fails as a busy database does; what it had cached must not count in the second
    const number = await s.book((c) => {
        const names = new Names(c.db);
        const { number: given } = insertNew(c, checkNew(c, newItem({ templateId: template, tags: ['a'], location: 'Shelf' }), names), { names });
        if (runs++ === 0) throw Object.assign(new Error('busy'), { errcode: 5 });
        return given;
    });
    assert.deepEqual([runs, number, s.next(), s.names('Tags'), s.names('Locations')], [2, 'K-1', [2], ['a'], ['Shelf']]);
});
