// The rows of an item import (src/modules/inventory/import.ts, #65 step 10i): what each cell means, which rows and which whole
// files are refused, that everything is saved or nothing, the numbers, the length of the answer, and that the exported
// inventory comes back as it was. The route: item-import-route.test.ts; the quotation marks one by one: item-csv.test.ts. The
// serial numbers: item-import-serials.test.ts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { fileText } from '../src/lib/csv-read.ts';
import { bookImport, MAX_ROWS, MAX_TAGS, readImport, resultText } from '../src/modules/inventory/import.ts';
import { inventoryCsv } from '../src/modules/reports/csv.ts';
import { createItem } from '../src/stock/item-write.ts';
import { itemTags, reportItems } from '../src/stock/items.ts';
import { CLIENT_NUMBER } from '../src/stock/numbers.ts';
import { serialNumbers } from '../src/stock/units.ts';
import { failing, openDb } from './any-db.ts';
import { CONSUMABLE, items, newItem, REUSABLE, rows } from './item-helpers.ts';
import { addItem, addTag, addUnit } from './stock-read-helpers.ts';
import { ALEX, english, refusal, sql } from './stock-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

const HEADER = 'Type,Name,Quantity,MinimumQuantity,SKU,Location,Category,ExpiryDate,Description,ScanWarning,Tags\n';
const BAD_QUOTE = (line: number): string => `Row ${line}: A quotation mark is missing or in the wrong place. Nothing was imported.`;
const plural = (count: number, one: string, many: string, ...values: (string | number)[]): string => english(count === 1 ? one : many, count, ...values);

function fixture(t: TestContext) {
    const s = items(t);
    const load = async (csv: string | Uint8Array, giveNumbers = false): Promise<string> => {
        const file = await readImport(fileText(typeof csv === 'string' ? Buffer.from(csv) : csv), english);
        const { imported, errors } = await s.book((change) => bookImport(change, file, giveNumbers));
        return resultText(imported, [...file.errors, ...errors], file.columns, english, plural);
    };
    const all = (columns: string, order = 'ORDER BY Id'): unknown[][] => rows(s.file, `SELECT ${columns} FROM InventoryItems ${order}`).map((r) => Object.values(r));
    return { ...s, load, all, skus: () => all('SKU').flat() };
}
/** A row of a file for an item, with what else is in it by column. */
const line = (name: string, { type = 'Consumable', quantity = '1', sku = '', place = '', category = '', tags = '' } = {}): string =>
    `${type},${name},${quantity},,${sku},${place},${category},,,,${tags}\n`;

test('every column, the two types in any case, and what an empty or a missing cell means', async (t) => {
    const f = fixture(t);
    const tools = f.category('Tools');
    assert.equal(await f.load(HEADER + ' reusable , Drill ,5,2, DR-1 , Shelf A ,TOOLS,31.12.2026,"two\r\nlines",Sharp,"a; b,,A"\n\n  \nCONSUMABLE,Bolt\n'
        + 'Consumable,Nut,,\nConsumable,Nail,3,many,,,Metal,,,,\n'), 'warn:3 imported, 1 failed. Row 7: Quantity must be a non-negative integer.');
    assert.deepEqual(f.all('Name, Quantity, MinimumQuantity, ItemType, SKU, Location, CategoryId, ExpiryDate, Description, ScanWarning, LocationRequired, CreatedByUserId'), [
        ['Drill', 5, 2, REUSABLE, 'DR-1', 'Shelf A', tools, '2026-12-31', 'two\r\nlines', 'Sharp', 0, ALEX.id],
        ['Bolt', 0, 0, CONSUMABLE, null, null, null, null, null, null, 0, ALEX.id],
        ['Nail', 3, 0, CONSUMABLE, null, null, tools + 1, null, null, null, 0, ALEX.id],
    ]);
    assert.deepEqual([f.tagsOf(1), f.names('Categories'), f.names('Locations')], [['a', 'b'], ['Tools', 'Metal'], ['Shelf A']]);
    assert.deepEqual(f.logs().map((l) => [l['Action'], l['EntityId']]), [['Created', 1], ['Created', 2], ['Created', 3]]);
    assert.deepEqual(f.messages().map((m) => m[1]), ['item.created', 'item.created', 'item.created']);
    f.sound();
});

test('the German names of the two types, in any case and beside the English ones', async (t) => {
    const f = fixture(t);
    assert.equal(await f.load('Art;Name;Menge\nMehrweg;Bohrer;2\nverbrauch;Schraube;50\n MEHRWEG ;Leiter;1\nReusable;Drill;3\nKit;Koffer;1\nMehrwegartikel;Kiste;1\n'),
        "warn:4 imported, 2 failed. Row 6: Kits can't be imported from CSV; build them in the app. | Row 7: Type must be 'Reusable' or 'Consumable' (got 'Mehrwegartikel').");
    assert.deepEqual(f.all('Name, ItemType, Quantity'), [['Bohrer', REUSABLE, 2], ['Schraube', CONSUMABLE, 50], ['Leiter', REUSABLE, 1], ['Drill', REUSABLE, 3]]);
    // A mark that was left out is found by them too
    const before = f.whole();
    assert.equal(await refusal(f.load('Art;Name;Menge\nVerbrauch;"Schraube;1\nMehrweg;Leiter;1\nVerbrauch;Mutter";2\n')), BAD_QUOTE(2));
    assert.equal(f.whole(), before);
});

test('each check of a row, in its order, with the line of the file', async (t) => {
    const f = fixture(t);
    const place = f.category('Needs a place', true);
    const cases: [string, string][] = [
        ['Consumable', 'too few columns.'],
        ['Table,', 'too few columns.'],
        ['Table, ,-1', 'Name is required.'],
        ['kit,Case,-1', "Kits can't be imported from CSV; build them in the app."],
        ['Table,Case,-1', "Type must be 'Reusable' or 'Consumable' (got 'Table')."],
        ['Consumable,Case,-1,,,,,never', 'Quantity must be a non-negative integer.'],
        ['Consumable,Case,1.5', 'Quantity must be a non-negative integer.'],
        ['Consumable,Case,2147483648', 'Quantity must be a non-negative integer.'],
        ['Consumable,Case,1,,,,Needs a place,31/12/2026', "ExpiryDate must look like 2026-12-31 (got '31/12/2026')."],
        ['Consumable,Case,1,,,,needs A PLACE', "Location is required for items in category 'Needs a place'."],
    ];
    const before = f.whole();
    for (const [row, error] of cases) assert.equal(await f.load(`${HEADER}\n${row}\n`), `warn:0 imported, 1 failed. Row 3: ${error}`);
    assert.equal(f.whole(), before);
    assert.equal(await f.load(`${HEADER}Consumable,Case,1,,,Shelf,NEEDS a place\n`), 'ok:1 item imported successfully.');
    assert.deepEqual(f.all('CategoryId, Location'), [[place, 'Shelf']]);
    for (const text of ['', HEADER, `${HEADER}\n \n`]) assert.equal(await f.load(text), 'ok:0 items imported successfully.');
});

test('a mark that is missing or in the wrong place refuses the file, also when a mark further down closes the cell', async () => {
    const read = (csv: string): Promise<string> => refusal(readImport(HEADER + csv, english));
    assert.equal(await read('Consumable,Bolt,1\nConsumable,"Nut" M4,1\nConsumable,Nail,1\n'), BAD_QUOTE(3));
    assert.equal(await read('Consumable,Bolt,1\nConsumable,"Nut,1\nConsumable,Nail,1\n'), BAD_QUOTE(3));
    for (const type of ['Consumable', '  Consumable ', '\tREUSABLE\t', 'kit', '"Consumable"', ' " Reusable " '])
        for (const end of ['\n', '\r', '\r\n'])
            assert.equal(await read(`Consumable,"Bolt,1${end}${type.replaceAll('"', '""')},Nut,1${end}Consumable,Nail,1${end}Consumable,Monitor 27",1${end}`), BAD_QUOTE(2), JSON.stringify([type, end]));
    // Good files: marks inside a cell, a description with lines, one with a type but no comma
    const good = await readImport(`${HEADER}Consumable,Monitor 27",1\nReusable,"Say ""hi""",1,,,,,,"First, then\nConsumable\nmore, much more"\n`, english);
    assert.deepEqual(good.rows.map((r) => [r.line, r.item.name, r.item.description]),
        [[2, 'Monitor 27"', null], [3, 'Say "hi"', 'First, then\nConsumable\nmore, much more']]);
});

test('a file with the byte order mark of UTF-8 or UTF-16 is read', async (t) => {
    const f = fixture(t);
    const text = `\uFEFF${HEADER}Consumable,Säge,1\n`;
    const big = Buffer.from(text, 'utf16le').swap16();
    for (const bytes of [Buffer.from(text), Buffer.from(text, 'utf16le'), big]) assert.equal(await f.load(bytes), 'ok:1 item imported successfully.');
    assert.deepEqual(f.all('Name'), [['Säge'], ['Säge'], ['Säge']]);
});

test('a file without a mark that is no UTF-8 is read as Windows-1252; one that is no text at all imports nothing', async (t) => {
    const f = fixture(t);
    const excel = Buffer.from(`${HEADER.replaceAll(',', ';')}Consumable;S\xe4ge, gro\xdf \x80 5;1;;;Regal \xd6\r\n`, 'latin1');
    assert.equal(await f.load(excel), 'ok:1 item imported successfully.');
    assert.equal(await f.load(`${HEADER}Consumable,Säge € ł,1\n`), 'ok:1 item imported successfully.');
    assert.deepEqual(f.all('Name, Location'), [['Säge, groß € 5', 'Regal Ö'], ['Säge € ł', null]]);
    const before = f.whole();
    // UTF-16 without its mark, and the start of a workbook
    const nul = Buffer.from(`${HEADER}Consumable,Säge,1\nReusable,Nut,1\n`, 'utf16le');
    const zip = Buffer.concat([Buffer.from('PK\x03\x04\x14\0\x06\0\n\x08\0,\0!\0\xe4\n', 'latin1'), Buffer.alloc(300, '\0\xff,\n\x01', 'latin1')]);
    for (const bytes of [nul, nul.swap16(), zip]) assert.match(await f.load(bytes), /^warn:0 imported, [1-9]\d* failed\. (?:\d columns? w[^|]*\. )?Row 2: /);
    assert.equal(f.whole(), before);
});

// As Excel with German settings saves it: byte order mark, CRLF, cells filled up to the last column, a line feed inside a cell
const german = (...lines: string[]): string => ['\uFEFF' + HEADER.trim().replaceAll(',', ';'), ...lines, ''].join('\r\n');

test('a file with semicolons is read as one with commas, with the same messages and lines', async (t) => {
    const f = fixture(t);
    const lines = ['Reusable;Säge, groß;5;2;S-1;Regal 1, links;Werkzeug;31.12.2027;"Zeile 1\nZeile 2; ""gut""";Vorsicht, scharf;"rot;blau, grün"',
        "Consumable;'-5 °C, kalt;3;;;;;;;;frost, eis", 'Consumable;Kabel;5,0;;;;;;;;', 'Consumable;Kiste;1.000;;;;;;;;', 'Kit;Koffer;1;;;;;;;;'];
    const errors = (first: number): string => `warn:2 imported, 3 failed. Row ${first}: Quantity must be a non-negative integer. | `
        + `Row ${first + 1}: Quantity must be a non-negative integer. | Row ${first + 2}: Kits can't be imported from CSV; build them in the app.`;
    assert.equal(await f.load(german(...lines)), errors(5));
    assert.equal(await f.load(german(...lines).replace('\uFEFF', '\uFEFFsep=;\r\n')), errors(6));
    const saw = ['Säge, groß', 5, 2, 'S-1', 'Regal 1, links', '2027-12-31', 'Zeile 1\nZeile 2; "gut"', 'Vorsicht, scharf'];
    const cold = ['-5 °C, kalt', 3, 0, null, null, null, null, null];
    assert.deepEqual(f.all('Name, Quantity, MinimumQuantity, SKU, Location, ExpiryDate, Description, ScanWarning'), [saw, cold, saw, cold]);
    assert.deepEqual([f.names('Categories'), f.tagsOf(1).sort(), f.tagsOf(2).sort()], [['Werkzeug'], ['blau', 'grün', 'rot'], ['eis', 'frost']]);
    f.sound();
});

test('with semicolons too a missing mark refuses the file, also when a mark further down closes the cell', async () => {
    const bad = 'Consumable;"Bolt;1', swallowing = [bad, ' Reusable ;Nut;1', 'Consumable;Monitor 27";1'];
    for (const lines of [[bad], swallowing]) assert.equal(await refusal(readImport(german(...lines).slice(1), english)), BAD_QUOTE(2));
    // The other sign makes no row of a line in a description
    const text = async (csv: string): Promise<(string | null)[]> => (await readImport(csv, english)).rows.map((r) => r.item.description);
    assert.deepEqual(await text(german('Consumable;Bolt;1;;;;;;"See\nConsumable, small"').slice(1)), ['See\nConsumable, small']);
    assert.deepEqual(await text(`${HEADER}Consumable,Bolt,1,,,,,,"See\nConsumable; small"\n`), ['See\nConsumable; small']);
});

test('a missing mark in the header refuses the file with either separator, though it hides the separators', async () => {
    for (const [own, other] of [',;', ';,']) {
        const csv = (...lines: string[]): string => lines.join('\r\n').replaceAll('|', own!).replaceAll('~', other!);
        const rows = ['Consumable|Bolt|1', 'Consumable|Monitor 27"'];
        for (const header of ['"Type|Name|Quantity', '"Type|Name~ long|Quantity', '"Type', '"Type|"Name"|Quantity'])
            for (const rest of [[], ['Consumable|Nut|1', '']])
                assert.equal(await refusal(readImport(csv(header, ...rows, ...rest), english)), BAD_QUOTE(1), csv(header, ...rest));
        // More of the other sign behind the closing mark, a single row, and the line of the header behind sep=
        assert.equal(await refusal(readImport(csv('"Type|Name', 'Kit|Monitor 27"~x~1', 'Consumable|X|1'), english)), BAD_QUOTE(1));
        assert.equal(await refusal(readImport(csv('sep=|', '"Type|Name', ...rows), english)), BAD_QUOTE(2));
        // The closing mark right behind the type of a row
        for (const row of ['Consumable"|Bolt|1', ' kit "|Bolt|1', 'Consumable"'])
            assert.equal(await refusal(readImport(csv('"Type|Name|Quantity', row, 'Consumable|Nut|2', ''), english)), BAD_QUOTE(1), row);
        // A good header that looks the same is refused too, with either sign in its first line
        for (const sign of ['|', '~'])
            assert.equal(await refusal(readImport(csv(`"Type${sign} one of`, `Consumable${sign} Reusable"|Name|Quantity`, 'Consumable|Nut|1'), english)), BAD_QUOTE(1));
        // A header that names the types on lines of its own hides nothing
        for (const types of ['Consumable~ Reusable', 'Reusable or\r\nConsumable']) {
            const { rows: read, errors } = await readImport(csv('"Type', `${types}"|Name|Quantity`, 'Consumable|Nut|1'), english);
            assert.deepEqual([read.map((row) => row.item.name), errors], [['Nut'], []]);
        }
    }
});

test('one apostrophe is taken off before a sign the export guards, and before more of them', async (t) => {
    const f = fixture(t);
    await f.load(`${HEADER}Consumable,'-20 °C freezer,1,0,'@1,,,,"'=1+1, ""x"""\nConsumable,'＝x,1,0,-5,,,,'t Hooft\nConsumable,''=x,1,0,'＠3,,,,'\n`
        + "Consumable,'+5V supply,1,0,'＋1,,,,'－2\n");
    assert.deepEqual(f.all('Name, SKU, Description'), [['-20 °C freezer', '@1', '=1+1, "x"'], ['＝x', '-5', "'t Hooft"], ["'=x", '＠3', "'"], ['+5V supply', '＋1', '－2']]);
});

test('a refused row leaves no category, location or tag behind, and the errors come in the order of the file', async (t) => {
    const f = fixture(t);
    f.category('Strict', true);
    assert.equal(await f.load(HEADER + line('A', { category: 'Strict', tags: 'gone' }) + line('B', { category: 'New', quantity: 'x', place: 'Gone' })
        + line('C', { category: 'Strict' }) + line('D') + line('', { category: 'Never' })),
    "warn:1 imported, 4 failed. Row 2: Location is required for items in category 'Strict'. | Row 3: Quantity must be a non-negative integer."
        + " | Row 4: Location is required for items in category 'Strict'. | Row 6: Name is required.");
    assert.deepEqual([f.names('InventoryItems'), f.names('Categories'), f.names('Tags'), f.names('Locations')], [['D'], ['Strict'], [], []]);
    f.sound();
});

test('an error nobody expected in the last row leaves nothing of the others', async (t) => {
    const f = fixture(t);
    f.template('N-');
    const mended = failing(f.file, 'BEFORE INSERT', 'InventoryItems', 'broken', `NEW."Name" = 'Last'`);
    const before = f.whole();
    const csv = HEADER + line('First', { category: 'New', place: 'Shelf', tags: 'a;b' }) + line('Last');
    await assert.rejects(f.load(csv), /broken/);
    assert.equal(f.whole(), before);
    mended();
    assert.equal(await f.load(csv), 'ok:2 items imported successfully.');
    f.sound();
});

test('numbers are only given when asked for, by the category of the row, and never twice', async (t) => {
    const f = fixture(t);
    // Two templates that make the same numbers, and prefixes beyond A to Z
    const first = f.template('GERÄT-', 1, 3), second = f.template('gerät-', 1, 3);
    for (const [name, id] of [['One', first], ['Two', second]] as const) f.insert('Categories', { Name: name, LocationRequired: 0, NumberTemplateId: id });
    f.reusable('Old', 1, 'gerät-002');
    const csv = HEADER + line('a', { category: 'One' }) + line('b', { category: 'Two' }) + line('c', { category: 'One', sku: 'Gerät-005' }) + line('d', { category: 'two' })
        + line('e', { category: 'One' }) + line('f', { category: 'New' }) + line('g') + line('h', { category: 'Two', sku: 'GERÄT-007', quantity: 'x' }) + line('i', { category: 'Two' });
    assert.match(await f.load(csv, true), /^warn:8 imported, 1 failed\. Row 9:/);
    const given = f.skus().slice(1) as (string | null)[];
    assert.deepEqual(given, ['GERÄT-001', 'gerät-003', 'Gerät-005', 'gerät-004', 'GERÄT-006', null, null, 'gerät-008']);
    const taken = f.skus().filter((sku) => sku !== null).map((sku) => String(sku).toUpperCase());
    assert.equal(new Set(taken).size, taken.length);
    assert.deepEqual(f.next(), [7, 9]);

    await f.load(HEADER + line('j', { category: 'One' }));
    assert.equal(f.skus().at(-1), null, 'not asked for');
    f.sound();
});

test('a number template that is gone, or gives client numbers, refuses the row; a typed SKU needs none', async (t) => {
    const f = fixture(t);
    for (const [Name, id] of [['Gone', 99], ['Of clients', f.template('C-', 1, 1, CLIENT_NUMBER)]] as const)
        f.insert('Categories', { Name, LocationRequired: 0, NumberTemplateId: id });
    const csv = HEADER + line('a', { category: 'gone', place: 'Never', tags: 'never' }) + line('b', { category: 'Of clients' }) + line('c', { category: 'Gone', sku: 'S-1' });
    const gone = 'This number template no longer exists. Choose another one or type a number.';
    assert.equal(await f.load(csv, true), `warn:1 imported, 2 failed. Row 2: ${gone} | Row 3: ${gone}`);
    assert.deepEqual([f.all('Name, SKU'), f.names('Locations'), f.names('Tags'), f.next()], [[['c', 'S-1']], [], [], [1]]);
    assert.equal(await f.load(csv), 'ok:3 items imported successfully.', 'without numbers no template is asked');
});

test('five rows with cells of 5,000 characters fit into the address the answer becomes', async (t) => {
    const f = fixture(t);
    for (const cell of ['ä'.repeat(5_000), '😀'.repeat(5_000), `"${'x\r\n,'.repeat(1_250)}"`]) {
        const result = await f.load(HEADER + `${cell},Bolt,1\n`.repeat(4) + `Consumable,Bolt,1,,,,,${cell}\nConsumable,Nut,1\n`);
        assert.match(result, /^warn:1 imported, 5 failed\. Row 2: Type must be/);
        assert.ok(encodeURIComponent(result).length < 4_000, String(result.length));
        assert.ok(result.isWellFormed() && !/[\r\n]/.test(result) && result.includes('…'));
    }
    const long = f.category('😀'.repeat(300), true);
    assert.ok(long > 0);
    const result = await f.load(HEADER + line('x', { category: '😀'.repeat(300) }).repeat(5));
    assert.ok(encodeURIComponent(result).length < 4_000 && result.isWellFormed() && result.includes('Row 2:'));
    // Each error is cut to 200 characters, so a long name does not push the other rows out
    const name = 'x'.repeat(1_500);
    f.category(name, true);
    const start = `: Location is required for items in category '${name}`;
    assert.equal(await f.load(HEADER + line('x', { category: name }).repeat(6)),
        `warn:0 imported, 6 failed. ${[2, 3, 4, 5, 6].map((n) => `${`Row ${n}${start}`.slice(0, 200)}…`).join(' | ')}`);
});

test('a file at the row limit is read, one more row refuses it; blank lines and the header do not count', async () => {
    const full = `${HEADER}\n\n${line('x').repeat(MAX_ROWS)}\n`;
    assert.equal((await readImport(full, english)).rows.length, 5_000);
    assert.equal(await refusal(readImport(`${full}x\n`, english)), 'The file has more than 5000 rows. Split it into several files.');
});

test('a file with the most tags is read, one more refuses it; those of a refused row do not count', async () => {
    const tags = (n: number): string => Array.from({ length: n }, (_, i) => i.toString(36)).join(';');
    const full = `${HEADER}${line('x', { tags: tags(10) }).repeat(MAX_TAGS / 10)}${line('y', { quantity: 'x', tags: 'a;b' })}`;
    assert.deepEqual([(await readImport(full, english)).rows.length, MAX_TAGS], [1_500, 15_000]);
    assert.equal(await refusal(readImport(`${full}${line('z', { tags: 'a' })}`, english)),
        'The rows of the file have more than 15000 tags in total. Split it into several files.');
});

test('the event loop is free again and again while a long file is read', async () => {
    let turns = 0, reading = true;
    const count = (): void => { if (reading) { turns++; setImmediate(count); } };
    setImmediate(count);
    await readImport(HEADER + line('x').repeat(MAX_ROWS), english);
    reading = false;
    assert.ok(turns >= 10, `${turns} turns`);
});

test('the exported inventory comes back as it was', async (t) => {
    const f = fixture(t), other = fixture(t);
    const names = ['=1+1', "'=1", "''-5", '-1', "'a", "''a", "'", 'Monitor 27"', '"quoted"', 'a, b; c', '＝x', "'＠x", '+49 30', '@home'];
    const tools = f.category("'=Tools");
    for (const [i, Name] of names.entries()) addItem(f.file, i + 1, i % 2 === 0 ? CONSUMABLE : REUSABLE, {
        Name, Quantity: i, MinimumQuantity: 2, SKU: i % 3 === 0 ? null : `'-${i}`, Location: i % 4 === 0 ? null : `'=Shelf ${i % 2}`,
        CategoryId: i % 5 === 0 ? null : tools, ExpiryDate: i % 2 === 0 ? null : '2027-02-28', Description: i % 3 === 0 ? 'First\nsecond, "third"\r\n=fourth' : null, ScanWarning: i % 4 === 1 ? '-careful' : null,
    });
    for (const [i, name] of ['=red', "'+blue", 'plain'].entries()) addTag(f.file, i + 1, name, i + 1, 5);
    // By item, in the order they were entered: a comma in a number, signs the export guards, marks, a product code
    for (const [item, serial] of [[14, '=A,1'], [4, 'Z"7'], [14, 'B-2'], [2, "'=Ö"], [4, '4042448563446'], [4, '-a']] as const) addUnit(f.file, item, serial);
    const exported = async (from: typeof f): Promise<string> => {
        const db = openDb(from.file, { readOnly: true });
        try {
            return (await inventoryCsv((await reportItems(db)).items, await itemTags(db), await serialNumbers(db))).join('');
        } finally {
            db.close();
        }
    };
    const csv = await exported(f);
    assert.ok(csv.includes(`,"'=A,1; B-2"\n`));
    assert.equal(await other.load(csv), `ok:${names.length} items imported successfully.`);
    const pieces = (from: typeof f): unknown[][] => rows(from.file, `SELECT i.Name, u.SerialNumber, u.SerialKey, u.LocationId, u.RetiredAt, u.LeftStock
        FROM ItemUnits u JOIN InventoryItems i ON i.Id = u.InventoryItemId ORDER BY i.Name, u.Id`).map((r) => Object.values(r));
    assert.equal(pieces(other).length, 6);
    assert.deepEqual(pieces(other), pieces(f));
    const sorted = (from: typeof f): string[] => from.all('Id, Name, ItemType, Quantity, MinimumQuantity, SKU, Location, ExpiryDate, Description, ScanWarning')
        .map(([id, ...cells]) => JSON.stringify([...cells, from.tagsOf(Number(id)).sort()])).sort();
    assert.deepEqual(sorted(other), sorted(f));
    assert.deepEqual([other.names('Categories'), other.names('Tags').sort()], [f.names('Categories'), f.names('Tags').sort()]);
    // The tags of an item come in the order they were made in; everything else of a second file is the same
    const untagged = (text: string): string => text.replace(/[^,\n]*,((?:"(?:[^"]|"")*"|[^,"\n]*)\n)/g, ',$1');
    assert.equal(untagged(await exported(other)), untagged(csv));
    other.sound();
});

test('an item in a box on a shelf (#23): imported with the name of the box, it stays there, and the box on its shelf', async (t) => {
    const f = fixture(t);
    sql(f.file, "INSERT INTO Locations (Id, Name) VALUES (1, 'Shelf A'), (2, 'Box 7')");
    sql(f.file, 'UPDATE Locations SET ParentId = 1 WHERE Id = 2');
    const places = () => rows(f.file, 'SELECT Id, Name, ParentId FROM Locations ORDER BY Id').map((r) => Object.values(r));
    const before = places();
    await f.load(HEADER + line('Drill', { place: 'Box 7' }));
    assert.deepEqual([f.all('Name, Location'), places()], [[['Drill', 'Box 7']], before]);
});

test('the sample file of the README: every row is imported without a message, and every column has something in it', async (t) => {
    const f = fixture(t), csv = readFileSync(new URL('../../samples/workshop-inventory.csv', import.meta.url));
    assert.ok(csv.every((byte) => byte < 128), 'plain ASCII: a spreadsheet reads it right without a byte order mark');
    const saved = csv.toString().trimEnd().split('\n').length - 1;
    assert.equal(await f.load(csv), `ok:${saved} items imported successfully.`);
    const filled = f.all('COUNT(DISTINCT ItemType) AS a, COUNT(SKU) AS b, COUNT(Location) AS c, COUNT(CategoryId) AS d, COUNT(ExpiryDate) AS e, COUNT(Description) AS f, COUNT(ScanWarning) AS g, MIN(ExpiryDate) AS h', '')[0]!;
    assert.deepEqual(filled.slice(0, 4), [2, saved, saved, saved]);
    assert.ok(filled.slice(4, 7).every((count) => Number(count) > 3) && String(filled[7]) >= '2028', String(filled));
    assert.ok(f.names('Tags').length > 3 && rows(f.file, 'SELECT Id FROM ItemUnits').length > 10);
    f.sound();
});

test('the German texts', () => {
    const texts = repositoryTexts();
    const say = (imported: number, errors: { line: number; text: string }[]): string =>
        resultText(imported, errors, { unused: [], byPlace: new Map() }, texts.translator('de'), texts.plural('de'));
    assert.equal(say(1, []), 'ok:1 Artikel importiert.');
    assert.equal(say(2, [{ line: 9, text: 'b' }, { line: 3, text: 'a' }]), 'warn:2 importiert, 2 fehlgeschlagen. a | b');
});

test('the history names the tables in the order they were first written to: the item before the tags made for it', async (t) => {
    const noted = async (make: (s: ReturnType<typeof fixture>) => Promise<unknown>): Promise<unknown[]> => {
        const s = fixture(t);
        await make(s);
        return rows(s.file, "SELECT EntityType, EntityId FROM AuditEntries WHERE Action = 'Created' ORDER BY Id").map((r) => `${String(r['EntityType'])} ${String(r['EntityId'])}`);
    };
    assert.deepEqual(await noted((s) => s.book((c) => createItem(c, newItem({ location: 'Shelf', tags: ['red', 'blue'] })))),
        ['Location 1', 'InventoryItem 1', 'Tag 1', 'Tag 2']);
    // A new tag in the first row
    assert.deepEqual(await noted((s) => s.load(HEADER + line('Saw', { place: 'Shelf', category: 'Tools', tags: 'red;blue' }) + line('Nail', { tags: 'red;green' }))),
        ['Location 1', 'Category 1', 'InventoryItem 1', 'InventoryItem 2', 'Tag 1', 'Tag 2', 'Tag 3']);
    // Each table first in a later row, the item in the first
    assert.deepEqual(await noted((s) => s.load(HEADER + line('Saw') + line('Pen', { category: 'Office' }) + line('Glue', { place: 'Shelf' }) + line('Nail', { tags: 'red' }))),
        ['InventoryItem 1', 'InventoryItem 2', 'InventoryItem 3', 'InventoryItem 4', 'Category 1', 'Location 1', 'Tag 1']);
});
