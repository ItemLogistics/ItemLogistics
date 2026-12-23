// The number templates (src/modules/numbers/number-templates.ts, #65 step 11): what the typed next number means, one prefix for one template,
// and that a deleted one leaves no category behind that names it. The numbers they give: stock-numbers.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { openDb } from '../src/db/sqlite.ts';
import { addTemplate, deleteTemplate, editTemplate, parseTemplate } from '../src/modules/numbers/number-templates.ts';
import { CLIENT_NUMBER, ITEM_NUMBER } from '../src/stock/numbers.ts';
import { english, refusal, rows, sql, stock } from './stock-helpers.ts';

const AT_THE_END = 'A template ends with its next number, for example K-0001.';

test('the digits at the end are the number, with their leading zeros; the rest is the prefix', () => {
    for (const [text, prefix, next, digits] of [
        ['X-1', 'X-', 1, 1], [' ABC-12 ', 'ABC-', 12, 2], ['K-0099', 'K-', 99, 4], ['H20', 'H', 20, 2], ['2024-001', '2024-', 1, 3], ['007', '', 7, 3],
        ['X-999999999999999', 'X-', 999_999_999_999_999, 15], ['x'.repeat(39) + '1', 'x'.repeat(39), 1, 1],
    ] as const) assert.deepEqual(parseTemplate(english, text), { prefix, next, digits }, text);
    for (const [text, message] of [
        [null, 'Enter the next number, for example K-0001.'], ['', 'Enter the next number, for example K-0001.'], ['  ', 'Enter the next number, for example K-0001.'],
        ['ABC-', AT_THE_END], ['K-1 a', AT_THE_END], ['K-\u0661', AT_THE_END],
        ['X-1234567890123456', 'The number at the end can have at most 15 digits.'],
        ['x'.repeat(40) + '1', 'A template can be at most 40 characters long.'],
    ] as const) assert.throws(() => parseTemplate(english, text), { message }, String(text));
});

function templates(t: TestContext) {
    const s = stock(t);
    sql(s.file, 'DELETE FROM NumberTemplates');
    return {
        ...s,
        add: (kind: number, next: string | null) => s.book((c) => addTemplate(c, kind, next)),
        edit: (id: number, next: string | null) => s.book((c) => editTemplate(c, id, next)),
        remove: (id: number) => s.book((c) => deleteTemplate(c, id)),
        list: () => rows(s.file, 'SELECT Kind, Prefix, NextNumber, Digits FROM NumberTemplates ORDER BY Id').map((r) => Object.values(r)),
        id: (prefix: string) => Number(rows(s.file, 'SELECT Id FROM NumberTemplates WHERE Prefix = ?', prefix)[0]!['Id']),
    };
}

test('one prefix belongs to one template, for clients and items together and in any case', async (t) => {
    const s = templates(t);
    assert.equal(await s.add(CLIENT_NUMBER, 'K-0001'), 'K-0001');
    assert.equal(await s.add(ITEM_NUMBER, ' H20-1 '), 'H20-1');
    const item = s.id('H20-'), used = 'The template K-0001 already gives numbers that start like this.';
    assert.equal(await refusal(s.add(ITEM_NUMBER, 'k-50')), used);
    assert.equal(await refusal(s.edit(item, 'K-7')), used);
    assert.deepEqual(s.list(), [[0, 'K-', 1, 4], [1, 'H20-', 1, 1]]);
    // Its own prefix is no other one
    await s.edit(item, 'h20-050');
    assert.deepEqual(s.list(), [[0, 'K-', 1, 4], [1, 'h20-', 50, 3]]);
    assert.equal(s.logs().length, 0);
});

test('a template that is gone is refused before its new text', async (t) => {
    const s = templates(t);
    for (const change of [s.edit(9, ''), s.remove(9)]) assert.equal(await refusal(change), 'This number template no longer exists.');
});

test('a deleted template: its categories have none, the others keep theirs, and no key points into nothing', async (t) => {
    const s = templates(t);
    await s.add(ITEM_NUMBER, 'H20-1');
    await s.add(ITEM_NUMBER, 'B-1');
    const gone = s.id('H20-'), kept = s.id('B-');
    sql(s.file, `INSERT INTO Categories (Id, Name, LocationRequired, NumberTemplateId) VALUES (90, 'Drinks', 0, ${gone}), (91, 'Books', 0, ${kept})`);
    const item = s.reusable('Water', 1, 'H20-1');
    await s.remove(gone);
    assert.deepEqual(rows(s.file, 'SELECT Name, NumberTemplateId FROM Categories WHERE Id >= 90 ORDER BY Id').map((r) => ({ ...r })),
        [{ Name: 'Drinks', NumberTemplateId: null }, { Name: 'Books', NumberTemplateId: kept }]);
    assert.equal(s.item(item)['SKU'], 'H20-1');
    const db = openDb(s.file, { readOnly: true });
    assert.deepEqual(db.prepare("SELECT * FROM pragma_foreign_key_check WHERE parent = 'NumberTemplates'").all(), []);
    db.close();
});
