// The serial numbers in an item import (src/modules/inventory/import-serials.ts, #10): the last column, what separates the
// numbers, what a row is refused for, files from before the column and files with a column of their own at its place, and a
// file as Excel saves it. That the exported numbers come back is in item-import.test.ts too.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { openDb } from '../src/db/sqlite.ts';
import { fileText } from '../src/lib/csv-read.ts';
import { itemCsvForm, itemCsvRecords } from '../src/lib/item-csv.ts';
import { bookImport, MAX_SERIALS, readImport, resultText } from '../src/modules/inventory/import.ts';
import { inventoryCsv } from '../src/modules/reports/csv.ts';
import { itemTags, reportItems } from '../src/stock/items.ts';
import { serialNumbers } from '../src/stock/units.ts';
import { items, rows } from './item-helpers.ts';
import { english, refusal } from './stock-helpers.ts';
import { addUnit } from './stock-read-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

const OLD = 'Type,Name,Quantity,MinimumQuantity,SKU,Location,Category,ExpiryDate,Description,ScanWarning,Tags', HEADER = `${OLD},SerialNumbers\n`;
const OK = 'ok:1 item imported successfully.';
const plural = (count: number, one: string, many: string, ...values: (string | number)[]): string => english(count === 1 ? one : many, count, ...values);
/** A row with a cell of serial numbers, quoted. */
const row = (serials: string, { type = 'Reusable', name = 'Radio', quantity = 3, sku = '', category = '' } = {}): string =>
    `${type},${name},${quantity},,${sku},,${category},,,,,"${serials}"\n`;

function fixture(t: TestContext) {
    const s = items(t);
    const load = async (csv: string | Uint8Array, giveNumbers = false): Promise<string> => {
        const file = await readImport(fileText(typeof csv === 'string' ? Buffer.from(csv) : csv), english);
        const { imported, errors } = await s.book((change) => bookImport(change, file, giveNumbers));
        return resultText(imported, [...file.errors, ...errors], file.columns, english, plural);
    };
    /** The pieces of all items in the order they were made. */
    const pieces = (): unknown[][] => rows(s.file, `SELECT i.Name, u.SerialNumber FROM ItemUnits u JOIN InventoryItems i ON i.Id = u.InventoryItemId
        ORDER BY u.Id`).map((r) => Object.values(r));
    return { ...s, load, pieces };
}

test('only a semicolon separates the numbers, blanks around them and empty ones do not count', async (t) => {
    const f = fixture(t);
    assert.equal(await f.load(`${HEADER}${row(' B-2 ;a,1;; =C 3; ')}${row('b-2', { name: 'Drill' })}${row('', { name: 'Bolt', type: 'Consumable' })}Reusable,Lamp,1\n`),
        'ok:4 items imported successfully.');
    assert.deepEqual(f.pieces(), [['Radio', 'B-2'], ['Radio', 'a,1'], ['Radio', '=C 3'], ['Drill', 'b-2']]);
    const [first] = rows(f.file, 'SELECT * FROM ItemUnits ORDER BY Id');
    const [item] = rows(f.file, 'SELECT * FROM InventoryItems ORDER BY Id');
    assert.deepEqual({ ...first }, { ...first, SerialKey: 'B-2', InventoryItemId: item!['Id'], LocationId: null, CreatedAt: item!['CreatedAt'], RetiredAt: null, LeftStock: 0 });
    // The one apostrophe of the export goes, and a product code asks nothing: the file is taken as meant
    assert.equal(await f.load(`${HEADER}${row("'=A; 4042448563446", { name: 'Mixer' })}`), OK);
    assert.deepEqual(f.pieces().slice(4), [['Mixer', '=A'], ['Mixer', '4042448563446']]);
    f.sound();
});

test('what a row is refused for, with its line; nothing of it stays', async (t) => {
    const f = fixture(t);
    const cases: [string, string][] = [
        [row('A', { type: 'Consumable' }), 'Only reusable items can have serial numbers.'],
        [row('A', { quantity: 0 }), '1 serial number for a quantity of 0.'],
        ['Reusable,Radio,,,,,,,,,,A\n', 'Quantity must be a non-negative integer.'],
        [row('A;B;C;D'), '4 serial numbers for a quantity of 3.'],
        [row('straße;B;Straße'), 'Serial number Straße is there twice.'],
        [row('fx-1;B;FX-1'), 'Serial number FX-1 is there twice.'],
        // The two forms of a UPC-A are one number
        [row('036000291452;0036000291452'), 'Serial number 0036000291452 is there twice.'],
        [row('B;dr-1', { sku: 'DR-1' }), 'This is the SKU of the item, not a serial number.'],
        [row('0036000291452', { sku: '036000291452' }), 'This is the SKU of the item, not a serial number.'],
        [row(`B;${'x'.repeat(101)}`), 'A serial number can have at most 100 characters.'],
        [row('A\nB'), 'The serial number contains characters that cannot be printed.'],
        [row('A\u200bB'), 'The serial number contains characters that cannot be printed.'],
    ];
    const before = f.whole();
    for (const [text, error] of cases) assert.equal(await f.load(`${HEADER}\n${text}`), `warn:0 imported, 1 failed. Row 3: ${error}`);
    assert.equal(f.whole(), before);
    assert.equal(await f.load(`${HEADER}${row('A;A')}${row(`A;${'x'.repeat(100)}`, { name: 'Good' })}`), 'warn:1 imported, 1 failed. Row 2: Serial number A is there twice.');
    assert.deepEqual(f.pieces(), [['Good', 'A'], ['Good', 'x'.repeat(100)]]);
    f.sound();
});

test('a second number that ran into a cell of its own refuses the row instead of getting lost', async (t) => {
    const f = fixture(t);
    const said = 'Row 2: Something stands behind the last column. Several serial numbers in one cell need quotation marks.';
    const semicolons = HEADER.replaceAll(',', ';'), start = 'Reusable;Radio;3;;;;;;;;';
    // The second one is a comma that belongs to the number, the third a header a spreadsheet filled up
    for (const csv of [`${semicolons}${start};A-1; B-2\n`, `${HEADER}Reusable,Radio,3,,,,,,,,,A,1\n`, `${semicolons.trim()};;;\n${start};A-1; B-2;\n`])
        assert.equal(await f.load(csv), `warn:0 imported, 1 failed. ${said}`);
    assert.deepEqual(f.names('InventoryItems'), []);
    // Quoted it is one cell; empty cells behind it, and others in a row without a number, are as before
    assert.equal(await f.load(`${semicolons}${start};"A-1; B-2";;\nConsumable;Bolt;1;;;;;;;;;;x\n`), 'ok:2 items imported successfully.');
    // In another order the numbers are not the last column, and one behind them has a name
    assert.equal(await f.load('Name;Type;Quantity;Seriennummern;Remark\nLamp;Reusable;1;C-3;old\n'), 'warn:1 item imported successfully. 1 column was not used: Remark.');
    assert.deepEqual(f.pieces(), [['Radio', 'A-1'], ['Radio', 'B-2'], ['Lamp', 'C-3']]);
    // There the numbers move the cells behind them on, past the last name; the note on an unused column stays
    const count = f.names('InventoryItems').length, inFront = 'Name;Art;Menge;Seriennummern;SKU';
    for (const csv of [`${inFront}\nR;Mehrweg;3;A; B; C\n`, `${inFront};;\nR;Mehrweg;3;A;B;S-1;\n`]) assert.equal(await f.load(csv), `warn:0 imported, 1 failed. ${said}`);
    assert.equal(await f.load(`${semicolons.trim()};Farbe\n${start};A;B;rot\n`), `warn:0 imported, 1 failed. 1 column was not used: Farbe. ${said}`);
    assert.equal(f.names('InventoryItems').length, count);
    assert.equal(await f.load(`${inFront}\nSaw;Mehrweg;3;"A; B";S-1;\nBolt;Verbrauch;1;;S-2;x\n`), 'ok:2 items imported successfully.');
    assert.deepEqual(f.pieces().slice(3), [['Saw', 'A'], ['Saw', 'B']]);
});

test('an old file has no serial numbers, and a column of its own at their place does not become some', async (t) => {
    const f = fixture(t);
    assert.equal(await f.load(`${OLD}\nReusable,Radio,3,,,,,,,,old\n`), OK);
    // A nameless one is not worth a word, as before
    assert.equal(await f.load(`${OLD}\nReusable,Radio,3,,,,,,,,old,X-1\n`), OK);
    for (const name of ['Remark', 'SerialNumber', 'Seriennummer'])
        assert.equal(await f.load(`${OLD},${name}\nReusable,Radio,3,,,,,,,,old,X-1\n`), `warn:1 item imported successfully. 1 column was not used: ${name}.`);
    assert.deepEqual(f.pieces(), []);
    // Under its name it is read at its place whatever the others are called, or by its name at another one
    assert.equal(await f.load(`${OLD.replace('Quantity,', 'Qty,')},serial numbers\nReusable,Radio,3,,,,,,,,,X-1\n`),
        'warn:1 item imported successfully. 1 column was read by its place, not by its name: Qty (Quantity).');
    assert.equal(await f.load(`${OLD},Remark,SerialNumbers\nReusable,Radio,3,,,,,,,,,note,X-2\n`), 'warn:1 item imported successfully. 1 column was not used: Remark.');
    assert.deepEqual(f.pieces(), [['Radio', 'X-1'], ['Radio', 'X-2']]);
});

test('a template gives no number that is a serial number in the file, not even one of a refused row', async (t) => {
    const f = fixture(t);
    f.insert('Categories', { Name: 'Tools', LocationRequired: 0, NumberTemplateId: f.template('N-', 1, 1) });
    assert.equal(await f.load(`${HEADER}${row('n-1', { category: 'Tools' })}${row('N-2;N-2', { category: 'Tools' })}${row('N-4', { category: 'Tools' })}`, true),
        'warn:2 imported, 1 failed. Row 3: Serial number N-2 is there twice.');
    assert.deepEqual(rows(f.file, 'SELECT SKU FROM InventoryItems ORDER BY Id').map((r) => r['SKU']), ['N-3', 'N-5']);
    f.sound();
});

test('a file with the most serial numbers is read, one more refuses it', async (t) => {
    const f = fixture(t);
    const numbers = (count: number): string => Array.from({ length: count }, (_, i) => `S${i}`).join(';');
    const full = `${HEADER}${row(numbers(MAX_SERIALS - 1), { quantity: MAX_SERIALS })}${row('A;A')}${row('A')}`;
    assert.equal(await f.load(full), 'warn:2 imported, 1 failed. Row 3: Serial number A is there twice.');
    assert.equal(f.pieces().length, 15_000);
    assert.equal(await refusal(readImport(`${full}${row('B')}`, english)),
        'The rows of the file have more than 15000 serial numbers in total. Split it into several files.');
});

/** A file as Excel with German settings saves it as plain CSV: semicolons, CRLF, Windows-1252, marks only where a cell needs them. */
const excel = (records: Iterable<readonly string[]>): Buffer => Buffer.from([...records].map((cells) =>
    cells.map((cell) => (/[;"\r\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell)).join(';') + '\r\n').join('').replaceAll('€', '\x80'), 'latin1');

test('a cell with several numbers in a file from Excel: Windows-1252 and semicolons, German names, and an export saved there again', async (t) => {
    const f = fixture(t);
    const file = excel([['Art', 'Name', 'Menge', 'Seriennummern'], ['Mehrweg', 'Säge', '3', 'Ä-1; 7,5€; ß"9'], ['Verbrauch', 'Öl', '2', '']]);
    assert.ok(file.includes(Buffer.from('"\xc4-1; 7,5\x80; \xdf""9"\r\n', 'latin1')));
    assert.equal(await f.load(file), 'ok:2 items imported successfully.');
    const saw = [['Säge', 'Ä-1'], ['Säge', '7,5€'], ['Säge', 'ß"9']];
    assert.deepEqual(f.pieces(), saw);

    const radio = f.reusable('Funkgerät', 4, 'FG-1');
    for (const serial of ['=1,5', '-Ö', '040']) addUnit(f.file, radio, serial);
    const db = openDb(f.file, { readOnly: true });
    let exported: string;
    try {
        exported = (await inventoryCsv((await reportItems(db)).items, await itemTags(db), await serialNumbers(db))).join('');
    } finally {
        db.close();
    }
    const other = fixture(t);
    assert.equal(await other.load(excel(itemCsvRecords(exported, itemCsvForm(exported)).map((record) => record.cells))), 'ok:3 items imported successfully.');
    const all = [...saw, ['Funkgerät', '=1,5'], ['Funkgerät', '-Ö'], ['Funkgerät', '040']].map(String).sort();
    assert.deepEqual([f.pieces().map(String).sort(), other.pieces().map(String).sort()], [all, all]);
    other.sound();
});

test('the German texts', async () => {
    const t = repositoryTexts().translator('de');
    const { errors } = await readImport(`${HEADER}${row('A', { quantity: 0 })}${row('A;B', { quantity: 1 })}${row('A;A')}${row('A', { type: 'Verbrauch' })}`, t);
    assert.deepEqual(errors.map((e) => e.text), ['Zeile 2: 1 Seriennummer bei einer Menge von 0.', 'Zeile 3: 2 Seriennummern bei einer Menge von 1.',
        'Zeile 4: Die Seriennummer A kommt doppelt vor.', 'Zeile 5: Nur Mehrwegartikel können Seriennummern haben.']);
});
