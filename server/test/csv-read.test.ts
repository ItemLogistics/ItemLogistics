// CSV files as they come in (src/lib/csv-read.ts, #65 step 10f; ClientImportServiceTests of the .NET app for the quotes): the
// records with commas and with semicolons, and the text of a file: in each encoding its byte order mark can name, and
// without one in UTF-8 or Windows-1252.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { csvRecords, fileText } from '../src/lib/csv-read.ts';

test('records: values without the spaces around them, commas, quotes and line breaks kept inside quotes', () => {
    assert.deepEqual(csvRecords('a, b ,\u00a0c\n1,,3\n'), [['a', 'b', 'c'], ['1', '', '3']]);
    assert.deepEqual(csvRecords('FirstName,Address,Notes\r\nSam,"1 Main St,\r\nSpringfield","Says ""hi"""\r\n'),
        [['FirstName', 'Address', 'Notes'], ['Sam', '1 Main St,\nSpringfield', 'Says "hi"']]);
    assert.deepEqual(csvRecords('a"b,c"d,e\n'), [['ab,cd', 'e']], 'a quote may start in the middle of a value');
    assert.deepEqual(csvRecords('a,"open\nb,c'), [['a', 'open\nb,c']], 'a quote nobody closes takes the rest');
});

test('records: the last line without a line end counts, an empty line is one empty value, no text no record', () => {
    assert.deepEqual(csvRecords('a\nb'), [['a'], ['b']]);
    assert.deepEqual(csvRecords('a\nb,'), [['a'], ['b', '']]);
    assert.deepEqual(csvRecords('a\n\nb\n'), [['a'], [''], ['b']]);
    assert.deepEqual(['', '\r'].map(csvRecords), [[], []]);
});

test('records: the header line decides between comma and semicolon by the rule of the item import (item-csv.test.ts)', () => {
    assert.deepEqual(csvRecords('Name;Address;Notes\r\nSam; Main St 1, Berlin ;"a; ""b"",\r\nc"\r\nKim;;\r\n'),
        [['Name', 'Address', 'Notes'], ['Sam', 'Main St 1, Berlin', 'a; "b",\nc'], ['Kim', '', '']]);
    assert.deepEqual(csvRecords('Name,Address\nSam,A; B; C\n'), [['Name', 'Address'], ['Sam', 'A; B; C']], 'a semicolon is text in a file with commas');
    // A header with both: more semicolons outside quotes, else the comma
    assert.deepEqual(csvRecords('Name;Phone, home;Notes\nSam;1,2;x'), [['Name', 'Phone, home', 'Notes'], ['Sam', '1,2', 'x']]);
    assert.deepEqual(csvRecords('Name;x,Phone\nSam,1;2'), [['Name;x', 'Phone'], ['Sam', '1;2']]);
    assert.deepEqual(csvRecords('Name,"a;b;c"\nSam;x,1'), [['Name', 'a;b;c'], ['Sam;x', '1']]);
    assert.deepEqual(csvRecords('Name;"a,b,c"\nSam,x;1'), [['Name', 'a,b,c'], ['Sam,x', '1']]);
    // Quotes count as the reader takes them, also behind a space or inside a value
    assert.deepEqual(csvRecords('Name, "Notes (a;b;c)"\nSam,x\n'), [['Name', 'Notes (a;b;c)'], ['Sam', 'x']]);
    assert.deepEqual(csvRecords('Name,Notes "a;""b"";c"\nSam,x\n'), [['Name', 'Notes a;"b";c'], ['Sam', 'x']]);
    assert.deepEqual(csvRecords('Name; "Notes, a, b"\nSam;x\n'), [['Name', 'Notes, a, b'], ['Sam', 'x']]);
    assert.deepEqual(csvRecords('Name,No"tes;;;\nSam;x'), [['Name', 'Notes;;;\nSam;x']]);
    assert.deepEqual(csvRecords('sep=;\r\nName;Phone\r\nSam;1\r\n'), [['Name', 'Phone'], ['Sam', '1']]);
    assert.deepEqual(csvRecords('sep=,\nName,Phone\n'), [['sep=', ''], ['Name', 'Phone']], 'as it always was with commas');
});

test('the text of a file: UTF-8 with or without a mark, UTF-16 and UTF-32 with one', () => {
    const text = 'Name\nMüller 😀\n';
    const utf16 = (big: boolean): Buffer => {
        const bytes = Buffer.from(`\ufeff${text}`, 'utf16le');
        return big ? bytes.swap16() : bytes;
    };
    const utf32 = (big: boolean): Buffer => Buffer.concat(Array.from(`\ufeff${text}`, (ch) => {
        const unit = Buffer.alloc(4);
        if (big) unit.writeUInt32BE(ch.codePointAt(0)!); else unit.writeUInt32LE(ch.codePointAt(0)!);
        return unit;
    }));
    for (const bytes of [Buffer.from(text), Buffer.from(`\ufeff${text}`), utf16(false), utf16(true), utf32(false), utf32(true)])
        assert.equal(fileText(bytes), text);
    assert.equal(fileText(new Uint8Array()), '');
});

test('the text of a file without a mark: UTF-8 if all of it is valid, else Windows-1252', () => {
    const text = (...bytes: number[]): string => fileText(Uint8Array.from(bytes));
    assert.equal(text(0x4d, 0xfc, 0x6c), 'Mül');
    assert.equal(fileText(Buffer.from('M\xfcller, Stra\xdfe 5 \x80 \x84x\x93 \x96 \xc4\xd6\xdc', 'latin1')), 'Müller, Straße 5 € „x“ – ÄÖÜ');
    assert.equal(fileText(Buffer.from('Müller, Straße 5 € ł 😀')), 'Müller, Straße 5 € ł 😀');
    assert.equal(fileText(Buffer.from('Name')), 'Name', 'both are the same');
    // Every byte is a character, so nothing of a file is lost
    const all = fileText(Uint8Array.from({ length: 256 }, (_, i) => i));
    assert.deepEqual([all.length, new Set(all).size, all.includes('\ufffd')], [256, 256, false]);
    // One character cut in the middle, also at the very end, makes it no UTF-8
    assert.equal(text(0x4d, 0xc3, 0x6c), 'MÃl');
    assert.equal(text(0xc3, 0xbc, 0xe2, 0x82), 'Ã¼â‚');
});

test('a byte order mark decides, also over bytes that do not fit it', () => {
    assert.equal(fileText(Uint8Array.from([0xef, 0xbb, 0xbf, 0x4d, 0xfc, 0x6c])), 'M\ufffdl');
    assert.equal(fileText(Uint8Array.from([0xff, 0xfe, 0x4d, 0x00, 0xfc])), 'M\ufffd');
});
