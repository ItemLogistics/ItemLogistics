// Phase B, the CSV import of the inventory list (/api/inventory/import, Node since #65 step 10i): how it reads quotation
// marks, line ends and encodings, which rows and which files it refuses, and how it gives numbers. page-items.mjs has a
// plain import. A file of refused rows only writes nothing, so it is sent in both languages. The rows are those of
// lib/item-write-fixtures.mjs.
import { setUpImports } from '../lib/item-write-fixtures.mjs';

const HEAD = 'Type,Name,Quantity,MinimumQuantity,SKU,Location,Category,ExpiryDate,Description,ScanWarning,Tags';
const send = (name, content, form = {}, more = {}) => ({
    name: `i-${name}`, path: '/api/inventory/import', form, owner: '/Inventory', identity: 'manager',
    files: { csvFile: { name: 'items.csv', type: 'text/csv', content } }, ...more,
});
const rows = (name, list, form, more) => send(name, [HEAD, ...list, ''].join('\n'), form, more);
const both = c => [c, { ...c, name: `${c.name}-de`, lang: 'de' }];
const NUMBERS = { giveNumbers: 'true' };
const utf16 = text => Buffer.from(`\ufeff${text}`, 'utf16le');
const long = letter => letter.repeat(2000);

export const setUp = setUpImports;

export default [
    // ── Quotation marks and line ends ────────────────────────────────────
    rows('quotes', ['Consumable,"M Cable, 5 m",1', 'Consumable,"M ""Quoted"" Box",2,,,,,,"a, ""b"""', 'Consumable,"M Empty Cells",3,"","",""']),
    rows('after-closing-mark', ['Consumable,"M After"x,3,1', 'Consumable,M After Next,4']),
    rows('line-break', ['Consumable,"M Line', 'Break",7,,,,,,Desc', 'Consumable,M After Break,8']),
    rows('inch-mark', ['Consumable,M Monitor 27",3', 'Consumable,M After Inch,4', 'Consumable,"M 24"" Monitor",5']),
    rows('mark-never-closed', ['Consumable,"M Open,5', 'Consumable,M After Open,6', 'Consumable,"M Closed",7']),
    rows('mark-never-closed-last', ['Consumable,M Before Open,5', 'Consumable,"M Open Last,6']),
    send('crlf-bom', `\ufeff${HEAD}\r\nConsumable,M Öl für Geräte,1,,,Öllager\r\n\r\nReusable,M Säge,2\r\n`),
    send('no-last-line-end', `${HEAD}\nConsumable,M No Line End,1`),
    send('utf-16', utf16(`${HEAD}\r\nConsumable,M Größe,1\r\n`)),
    send('not-utf-8', Buffer.from(`${HEAD}\nConsumable,M Ger\xe4t,1\n`, 'latin1')),
    // As a spreadsheet with German settings saves it: the header line has semicolons (below, 'semicolons': it has commas)
    send('semicolon-file', `\ufeffsep=;\r\n${HEAD.replaceAll(',', ';')}\r\nConsumable;M Säge, klein;1;;;;;;;;"m-red;m blue"\r\nKit;M Kit;1;;;;;;;;\r\n`),
    rows('blank-lines', ['', '   ', 'Consumable,M Between Blanks,1', '', '\t', 'Consumable,M Between Tabs,2']),

    // ── Cells ────────────────────────────────────────────────────────────
    rows('ends-after-name', ['Consumable,M Name Only', 'Consumable,M Name Comma,']),
    rows('type-spelling', [' Consumable ,M Type Blanks,1', 'REUSABLE,M Type Upper,2', '\treusable\t,M Type Tabs,3']),
    rows('minimum', ['Consumable,M Minimum Text,1,abc', 'Consumable,M Minimum Negative,1,-4', 'Consumable,M Quantity Blanks, +7 ,1']),
    rows('expiry', ['Consumable,M Expiry German,1,,,,,31.12.2027', 'Consumable,M Expiry English,1,,,,,12/31/2027', 'Consumable,M Expiry Iso,1,,,,,2027-12-31']),
    rows('tags', ['Consumable,M Tags,1,,,,,,,,"m-one; M-ONE, m two;;fragile"']),
    rows('formula-texts', ["Consumable,'=1+1,1,,'-5,,,,=2+2"]),
    rows('sku-twice', ['Consumable,M Same Sku One,1,,M-SAME', 'Consumable,M Same Sku Two,2,,M-SAME']),
    // A row more cells than the head
    rows('too-many-cells', ['Consumable,M Many Cells,1,,,,,,,,,extra,cells']),

    // ── Categories ───────────────────────────────────────────────────────
    // The new category stands in a bad row first, but the good row after it makes it; the last row spells it in another case
    rows('new-category', ['Consumable,M Bad Quantity,x,,,,M New Category', 'Consumable,M New One,1,,,,M New Category', 'Consumable,M New Two,1,,,,m new category']),
    // Categories that only refused rows name are not made
    rows('new-category-refused', ['Consumable,M Bad Quantity,x,,,,M Refused Quantity', 'Thing,M Unknown Type,1,,,,M Refused Type', 'Consumable,,1,,,,M Refused Name',
        'Consumable,M Bad Expiry,1,,,,M Refused Expiry,soon']),
    rows('category-case', ['Consumable,M Lower Tools,1,,,,tools']),
    rows('category-needs-place', ['Consumable,M No Place,1,,,,M Needs Place', 'Consumable,M With Place,1,,,M Shelf,M Needs Place']),

    // ── Refused rows ─────────────────────────────────────────────────────
    ...both(rows('refused', ['OnlyOneCell', 'Thing,M Unknown Type,1', 'Kit,M Kit,1', 'Consumable, ,1', 'Consumable,M Bad Quantity,abc'])),
    ...both(rows('refused-values', ['Consumable,M Negative,-1', 'Consumable,M Quantity Empty,,5', 'Consumable,M Fraction,1.5', 'Consumable,M Expiry,1,,,,,soon',
        'Consumable,M No Place,1,,,,M Needs Place'])),
    // Only the first five are named
    ...both(rows('more-than-five', Array.from({ length: 7 }, (_, i) => `Thing${i + 1},M Unknown Type,1`))),
    ...both(rows('semicolons', ['Consumable;M Semicolons;1'])),
    // Cells of 2,000 characters: the result is cut, as the page puts it into an address (cases/inventory-page.mjs: result-too-long)
    rows('long-refusals', [...['m', 'n', 'o', 'p', 'q'].map(l => `${long(l)},M Long,1`), 'Consumable,M After Long,1']),
    ...both(rows('only-a-header', [])),
    ...both(send('empty-file', '')),

    // ── Numbers ──────────────────────────────────────────────────────────
    // A SKU later in the file, in lower case, is the number the template would give next
    rows('numbers', ['Consumable,M Number One,1,,,,M Numbered', 'Consumable,M Number Two,1,,,,M Numbered', 'Consumable,M Typed,1,,mn-0002,,M Numbered',
        'Consumable,M Number Three,1,,,,m numbered', 'Consumable,M No Template,1,,,,Tools'], NUMBERS),
    rows('numbers-umlaut', ['Consumable,M Gerät Eins,1,,,,M Geräte', 'Consumable,M Gerät Zwei,1,,gerät-0002,,M Geräte', 'Consumable,M Gerät Drei,1,,,,M Geräte'], NUMBERS),
    // A refused row takes no number
    rows('numbers-refused-row', ['Consumable,M Refused Number,x,,,,M Numbered', 'Consumable,M Next Number,1,,,,M Numbered'], NUMBERS, { after: 'i-numbers' }),
    rows('numbers-not-asked', ['Consumable,M Not Asked,1,,,,M Numbered']),
    rows('numbers-module-off', ['Consumable,M Module Off,1,,,,M Numbered'], NUMBERS, { moduleOff: 'numbers' }),
];
