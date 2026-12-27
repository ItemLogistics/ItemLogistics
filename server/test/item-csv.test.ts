// The reader of the CSV files of both imports (src/lib/item-csv.ts, #65 step 10i): every rule, always with the number of records,
// every cell and the line each record starts on.
import assert from 'node:assert/strict';
import test from 'node:test';
import { BadQuote, itemCsvForm, itemCsvRecords } from '../src/lib/item-csv.ts';

const read = (text: string): [number, ...string[]][] => [...itemCsvRecords(text)].map(({ line, cells }) => [line, ...cells]);
const badLine = (text: string): number => {
    try {
        read(text);
    } catch (error) {
        assert.ok(error instanceof BadQuote);
        return error.line;
    }
    assert.fail(`read: ${text}`);
};

test('commas part the cells, and CRLF, LF and CR the records', () => {
    assert.deepEqual(read('Type,Name\r\nConsumable,Bolt,5\nReusable,Säge,1\rConsumable,Nut,2'),
        [[1, 'Type', 'Name'], [2, 'Consumable', 'Bolt', '5'], [3, 'Reusable', 'Säge', '1'], [4, 'Consumable', 'Nut', '2']]);
    assert.deepEqual(read('a\tb|c'), [[1, 'a\tb|c']], 'no other sign does');
    assert.deepEqual(read(''), []);
    assert.deepEqual(read('a,b\r\n'), [[1, 'a', 'b']], 'the last line end starts no record');
});

test('cells are trimmed as .NET trims, quoted ones too', () => {
    assert.deepEqual(read('  a\u00a0, b c ,"  d "\t \u3000,\u0085e'), [[1, 'a', 'b c', 'd', 'e']]);
    assert.deepEqual(read('\ufeffa'), [[1, '\ufeffa']], 'a byte order mark is the matter of who made the text');
});

test('a blank line is a record without cells, so the rows keep the numbers they have in the file', () => {
    assert.deepEqual(read('\na,b\r\n\r\n \t \nc,d\n\n'), [[1], [2, 'a', 'b'], [3], [4], [5, 'c', 'd'], [6]]);
    assert.deepEqual(read(',\n""\n , \n'), [[1, ''], [2, ''], [3, '', '']], 'a comma or a quoted cell makes no blank line');
});

test('a comma at the end starts no further cell; one before it does', () => {
    assert.deepEqual(read('Consumable,Bolt,\nConsumable,Nut,,\r\nConsumable,Pin,'),
        [[1, 'Consumable', 'Bolt'], [2, 'Consumable', 'Nut', ''], [3, 'Consumable', 'Pin']]);
    assert.deepEqual(read('a,"b",\nc,"d","",'), [[1, 'a', 'b'], [2, 'c', 'd', '']]);
});

test('in a quoted cell commas, line ends and doubled marks belong to the cell', () => {
    assert.deepEqual(read('"a, b","say ""hi""","""x"""\n"","""",c'), [[1, 'a, b', 'say "hi"', '"x"'], [2, '', '"', 'c']]);
    assert.deepEqual(read('x,"one\r\ntwo\nthree\rfour",y\r\nz,"5""\n6" ,\nlast,1'),
        [[1, 'x', 'one\r\ntwo\nthree\rfour', 'y'], [5, 'z', '5"\n6'], [7, 'last', '1']], 'the lines inside count');
});

test('the header line decides between comma and semicolon: more semicolons outside quotes, else the comma', () => {
    const separators = (...headers: string[]): string => headers.map((h) => itemCsvForm(h).separator).join('');
    assert.equal(separators('a;b', 'a;b;c,d', 'a;b\r\n1,2,3,4', 'a;b\r1,2,3', '"a,b,c";d', '"a ""x"", y, z";b', 'a;"b,\r\n,c";d', ';'), ';;;;;;;;');
    assert.equal(separators('a,b', 'a,b,c;d', 'a;b,c', 'a', '', '\na;b', '"a;b;c",d', '"a;b"', 'a,"b;\n;c"\nd;e;f'), ',,,,,,,,,');
    // A mark inside a cell is an ordinary character here too, and one never closed ends the count
    assert.equal(separators('Size 27";b\n",,,', 'a;b;"c,,,'), ';;');
    assert.equal(separators('Size 27",b\n";;;', 'a,b,"c;;;'), ',,');
});

test('in a file with semicolons a comma is text, and every other rule is the same', () => {
    assert.deepEqual(read('Type;Name;Quantity\r\nConsumable;Bolt, long;5\r\n\r\nReusable;"a;b ""c"", d";"1\n2" ;\rx;27";;'),
        [[1, 'Type', 'Name', 'Quantity'], [2, 'Consumable', 'Bolt, long', '5'], [3], [4, 'Reusable', 'a;b "c", d', '1\n2'], [6, 'x', '27"', '']]);
    assert.deepEqual(read('a,b\nc;d,"e;f"'), [[1, 'a', 'b'], [2, 'c;d', 'e;f']], 'and a semicolon in the other');
    assert.equal(badLine('a;b\n"c",d;e'), 2);
    assert.equal(badLine('a,b\n"c";d,e'), 2);
    assert.equal(badLine('"a";b\nc;"d'), 2);
});

test('a first line sep= is no record, but a line of the file; the header still decides', () => {
    const rest = [[2, 'a', 'b, c'], [3, 'd', 'e']];
    for (const first of ['sep=;', 'SEP=;', '"sep=;"', '"sep=;";;;;', 'sep=;;;;', 'sep=; ', 'sep=,', 'sep=,;;;'])
        for (const end of ['\n', '\r', '\r\n']) assert.deepEqual(read(`${first}${end}a;"b, c"${end}d;e`), rest, JSON.stringify(first + end));
    assert.deepEqual(read('sep=;\na,b;c,d\n'), [[2, 'a', 'b;c', 'd']]);
    assert.deepEqual(read('sep=;'), []);
    assert.deepEqual(read('sep=x,b\nsep=;\n'), [[1, 'sep=x', 'b'], [2, 'sep=;']], 'only as the whole first line');
});

test('a quotation mark that does not open the cell is an ordinary character: no row behind it is lost', () => {
    assert.deepEqual(read('Consumable,Monitor 27",3\nConsumable,Bolt,5\nReusable,3" pipe "old",1\nConsumable, "Nut",2\n'),
        [[1, 'Consumable', 'Monitor 27"', '3'], [2, 'Consumable', 'Bolt', '5'], [3, 'Reusable', '3" pipe "old"', '1'], [4, 'Consumable', '"Nut"', '2']]);
});

test('white space before the first mark of a cell: an ordinary character, or refused where the caller asks for it', () => {
    /** The line of the refused record, or the number of records below zero. */
    const strict = (text: string): number => {
        try {
            return -[...itemCsvRecords(text, itemCsvForm(text), false)].length;
        } catch (error) {
            assert.ok(error instanceof BadQuote);
            return error.line;
        }
    };
    assert.deepEqual(read('a, "b, c"'), [[1, 'a', '"b', 'c"']]);
    assert.deepEqual(['a,b\n\nc, "d, e"\n', 'a;b\nc;\u00a0"d;e"', ' "a",b'].map(strict), [3, 2, 1]);
    assert.deepEqual(['a,b\nc," d, e "\n', 'a,3" pipe "old"\nb,c', '"""x"" y",b'].map(strict), [-2, -2, -1], 'any other mark is as before');
});

test('a mark that is never closed, and text behind a closing one, refuse the file with the line of the record', () => {
    assert.equal(badLine('a,b\nc,"d\ne,f\n'), 2, 'never closed');
    assert.equal(badLine('a,b\nc,d\ne,"f'), 3, 'in the last row');
    assert.equal(badLine('a,b\nc,"d\ne,"f",1\ng,h\n'), 2, 'noticed at the quoted cell of a later row');
    assert.equal(badLine('a\n"x\ny","b" c,d\ne'), 2, 'text after the closing mark, on a later line');
    assert.equal(badLine('"a"b'), 1);
    assert.equal(badLine('"a" "b"'), 1);
});

test('the records before a bad one come first, and a long file is read in one pass', () => {
    const records = itemCsvRecords('a\nb\n"c');
    assert.deepEqual([records.next().value, records.next().value], [{ line: 1, cells: ['a'] }, { line: 2, cells: ['b'] }]);
    assert.throws(() => records.next(), BadQuote);
    const row = 'Consumable,"Bolt ""M8"", long",5,0,SKU-1,Shelf A,Tools,2027-01-31,"two\nlines",,red;blue\n';
    const cells = ['Consumable', 'Bolt "M8", long', '5', '0', 'SKU-1', 'Shelf A', 'Tools', '2027-01-31', 'two\nlines', '', 'red;blue'];
    const all = read(row.repeat(10_000));
    assert.equal(all.length, 10_000);
    assert.ok(all.every(([line, ...rest], i) => line === 2 * i + 1 && JSON.stringify(rest) === JSON.stringify(cells)));
});
