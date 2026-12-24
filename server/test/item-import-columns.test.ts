// The header line of an item import (src/modules/inventory/import-columns.ts): the English and the German names, when a file
// goes by its names and when by the places, what the message says about the columns, and a missing quotation mark in a file
// whose type is not the first column. The rows: item-import.test.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { columnNotes, COLUMNS, GERMAN, itemColumns, type ItemColumns } from '../src/modules/inventory/import-columns.ts';
import { readImport, resultText, type ImportFile } from '../src/modules/inventory/import.ts';
import { english, refusal } from './stock-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

const plural = (count: number, one: string, many: string, ...values: (string | number)[]): string => english(count === 1 ? one : many, count, ...values);
const notes = (columns: Pick<ItemColumns, 'unused' | 'byPlace'>): string => columnNotes(columns, english, plural).join(' ');
const read = (csv: string): Promise<ImportFile> => readImport(csv, english);
const cells = (file: ImportFile): unknown[][] => file.rows.map(({ item, category }) => [item.name, item.quantity, item.minimum, item.sku, item.location, category]);

test('the German names are those of the pages, and every name counts whatever its case, spaces, hyphens and a trailing colon', () => {
    const t = repositoryTexts().translator('de');
    assert.deepEqual(['Type', 'Name', 'Quantity', 'Minimum Quantity', 'SKU', 'Location', 'Category', 'Expiry Date', 'Description', 'Scan Warning', 'Tags', 'Serial numbers'].map((name) => t(name)), GERMAN);
    // Backwards, so that the names decide
    const backwards = COLUMNS.map((_, i) => 11 - i);
    for (const names of [COLUMNS, GERMAN, COLUMNS.map((name) => name.toUpperCase()), GERMAN.map((name) => ` ${name.toLowerCase()} :`), GERMAN.map((name) => name.normalize('NFD')),
        ...['Min Qty', 'Min'].map((minimum) => ['Type', 'Name', 'Quantity', t(minimum), 'S K U', 'Location', 'Category', 'expiry-date', 'Description', 'Scan_Warning', 'Tags', 'Serial Numbers'])])
        assert.deepEqual(itemColumns(names.toReversed()), { order: backwards, unused: [], byPlace: new Map() }, names.join());
    for (const names of [COLUMNS, GERMAN]) assert.deepEqual(itemColumns(names), { order: COLUMNS.map((_, i) => i), unused: [], byPlace: new Map() });
});

test('a file that goes by its names: any order, unknown columns are left out, the first of two wins', async () => {
    const file = await read('Name,Colour,Type,Menge,Quantity,,Lagerort,SKU\nDrill,red,Reusable,5,9,x,Shelf,D-1\nBolt,,Consumable\nNut,,Consumable,x\n');
    assert.deepEqual(cells(file), [['Drill', 5, 0, 'D-1', 'Shelf', null], ['Bolt', 0, 0, null, null, null]]);
    assert.deepEqual(file.errors.map((e) => e.text), ['Row 4: Quantity must be a non-negative integer.']);
    assert.equal(notes(file.columns), '2 columns were not used: Colour, Quantity.');
    // An unknown column between known ones shifts nothing
    const between = await read('Type,Name,Quantity,Colour,Location\nReusable,Drill,1,red,Shelf\n');
    assert.deepEqual([cells(between), notes(between.columns)], [[['Drill', 1, 0, null, 'Shelf', null]], '1 column was not used: Colour.']);
    // Also when it pushes a known one behind the usual columns
    const tags = await read(`${COLUMNS.slice(0, 10).join()},Colour,Tags\nConsumable,Bolt,5,2,B,Shelf,Metal,,desc,warn,red,"a;b"\n`);
    assert.deepEqual([tags.rows[0]!.item.tags, tags.rows[0]!.item.scanWarning, notes(tags.columns)], [['a', 'b'], 'warn', '1 column was not used: Colour.']);
    // The columns of the German table of the inventory
    const table = await read('Name;Art;Kategorie;SKU;Lagerort;Menge;Min.;Ablaufdatum\nBolt;Consumable;Metal;B-1;Shelf;5;2;\n');
    assert.deepEqual([cells(table), notes(table.columns)], [[['Bolt', 5, 2, 'B-1', 'Shelf', 'Metal']], '']);
});

test('a name that comes twice does not make a file go by its names; another name for the same field is left out', async () => {
    const twice = await read('Type,Name,Quantity,Least,SKU,Location,Category,Expiry,Description,Description,Tags\nConsumable,Bolt,5,2,B,Shelf,Metal,2027-01-01,d,w,a\n');
    const { minimum, expiry, description, scanWarning, tags } = twice.rows[0]!.item;
    assert.deepEqual([minimum, expiry, description, scanWarning, tags], [2, '2027-01-01', 'd', 'w', ['a']]);
    assert.equal(notes(twice.columns), '3 columns were read by their place, not by their name: Least (MinimumQuantity), Expiry (ExpiryDate), Description (ScanWarning).');
    const row = 'Consumable,Bolt,5,2,B\n', saved = (minimum: number): unknown[][] => [['Bolt', 5, minimum, 'B', null, null]];
    const quantities = await read(`Type,Name,Quantity,Quantity,SKU\n${row}`);
    assert.deepEqual([cells(quantities), notes(quantities.columns)], [saved(2), '1 column was read by its place, not by its name: Quantity (MinimumQuantity).']);
    const both = await read(`Type,Name,Quantity,Menge,SKU\n${row}`);
    assert.deepEqual([cells(both), notes(both.columns)], [saved(0), '1 column was not used: Menge.']);
    // The first of the two stands elsewhere, the second at the place of the field
    const first = await read(`Type,Name,Quantity,Artikelnummer,Mindestmenge,MinimumQuantity\nConsumable,Bolt,5,x,3,4\n`);
    assert.deepEqual([cells(first), notes(first.columns)], [[['Bolt', 5, 3, null, null, null]], '2 columns were not used: Artikelnummer, MinimumQuantity.']);
});

test('a file read by its places gives what it always gave, and what its header calls differently is named', async () => {
    const row = 'Consumable,Bolt,5,2,B-1,Shelf,Metal\n', saved = [['Bolt', 5, 2, 'B-1', 'Shelf', 'Metal']];
    const cases: [header: string, said: string][] = [
        ['Type,Name,Quantity,MinimumQuantity,SKU,Location,Category', ''], ['Art,Name,Menge,Mindestmenge,SKU,Lagerort,Kategorie', ''], ['Type,Name,Quantity', ''], ['', ''],
        ['Type,Name,Qty,Least,SKU,Location,Category', '2 columns were read by their place, not by their name: Qty (Quantity), Least (MinimumQuantity).'],
        // Without a name for the quantity the names cannot decide
        ['Type,Name,Qty,SKU', '2 columns were read by their place, not by their name: Qty (Quantity), SKU (MinimumQuantity).'],
        ['a,b,c,d,e,f,g', '7 columns were read by their place, not by their name: a (Type), b (Name), c (Quantity), d (MinimumQuantity), e (SKU) and 2 more.'],
        [`${COLUMNS.join()},Colour,Tags,`, '2 columns were not used: Colour, Tags.'],
        // The place of the serial numbers counts only under their own name
        [`${COLUMNS.slice(0, 11).join()},Colour,Tags,`, '2 columns were not used: Colour, Tags.'],
    ];
    for (const [header, said] of cases) {
        const file = await read(`${header}\n${row}`);
        assert.deepEqual([cells(file), notes(file.columns)], [saved, said], header);
    }
    // A minimum that is none was always 0: the column was not used
    const colour = await read('Type,Name,Quantity,Colour\nConsumable,Bolt,5,red\nConsumable,Nut,5\n');
    assert.deepEqual([cells(colour).map((c) => c[2]), notes(colour.columns)], [[0, 0], '1 column was not used: Colour.']);
});

test('the message: ok only when there is nothing to say, the columns before the errors, and it fits into the address', () => {
    const say = (unused: string[], errors: string[] = [], placed: [number, string][] = []): string =>
        resultText(1, errors.map((text, line) => ({ line, text })), { unused, byPlace: new Map(placed) }, english, plural);
    assert.equal(say([]), 'ok:1 item imported successfully.');
    assert.equal(say(['x\ny'], ['first', 'second']), 'warn:1 imported, 2 failed. 1 column was not used: x y. first | second');
    assert.equal(say(['a'], ['first'], [[2, 'Qty']]), 'warn:1 imported, 1 failed. 1 column was not used: a. 1 column was read by its place, not by its name: Qty (Quantity). first');
    const long = say(Array(9).fill('😀'.repeat(5_000)), ['x'], Array.from({ length: 9 }, (_, i) => [i, '😀'.repeat(5_000)]));
    assert.ok(encodeURIComponent(long).length < 4_000 && long.isWellFormed() && long.includes('and 4 more'), String(long.length));
});

test('a missing mark refuses the file also when the type is not the first column', async () => {
    const BAD = (line: number): string => `Row ${line}: A quotation mark is missing or in the wrong place. Nothing was imported.`;
    for (const [header, ...rows] of [
        // The mark is missing before, in and behind the type; the closing one comes before or behind the type of its row
        ['Name,Type,Quantity', '"Nut,Consumable,1', 'Monitor 27",Consumable,1'],
        ['Name,Type,Quantity', '"Nut,Consumable,1', 'Nail,Consumable,1', 'Monitor 27",Consumable,1'],
        ['Name,Type,Quantity', 'Nut,"Consumable,1', 'Monitor 27",Consumable,1'],
        ['Name,Type,Quantity', 'Nut,Consumable,"1', 'Monitor 27",Consumable,1'],
        ['Name,Type,Quantity,Tags', 'Nut,Consumable,1,"a', 'Nail,Consumable,1,b"'],
        ['Name,SKU,Type,Quantity,Location', 'Nut,,Consumable,1,"Shelf', 'Nail,27",Consumable,1,Shelf'],
        ['Name,SKU,Type,Quantity,Location', 'Nut,,Consumable,"1,Shelf', 'Nail 27",,Consumable,1,'],
    ]) assert.equal(await refusal(read([header, 'Bolt,Consumable,1'.replace(',', header!.includes('SKU') ? ',,' : ','), ...rows, ''].join('\n'))), BAD(3), rows.join(' | '));
    assert.equal(await refusal(read('Name,Type,Quantity,"Location\nNut,Consumable,1,A\nMonitor 27",Consumable,1\n')), BAD(1));
    // Lines in a cell, the names of the types in one, and a category called like a type hide nothing
    const good = await read('Name,Type,Quantity,Description,Category\nDrill,Reusable,1,"First, then\nConsumable\nmore, much more",Kit\n"Say ""hi"",\nthere",Consumable,2\n');
    assert.deepEqual(cells(good), [['Drill', 1, 0, null, null, 'Kit'], ['Say "hi",\nthere', 2, 0, null, null, null]]);
});

test('a row with very many cells is checked for a missing mark in one pass', async () => {
    // 200,000 cells with a line end behind the type; a look at all following cells from each of them would take hours
    const wide = (last: string): string => `Name,Quantity${','.repeat(20_000)}Type\na,1${','.repeat(20_000)}Consumable${',"a\nb"'.repeat(200_000)}${last}\n`;
    const before = process.cpuUsage();
    assert.equal((await read(wide(''))).rows.length, 1);
    assert.match(await refusal(read(wide(',Consumable'))), /^Row 2: A quotation mark is missing/);
    const { user, system } = process.cpuUsage(before);
    assert.ok(user + system < 20_000_000, `${(user + system) / 1e6} s of the processor`);
});
