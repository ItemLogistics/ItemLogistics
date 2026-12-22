// CSV files as they come in (src/lib/csv-read.ts, #65 step 10f; ClientImportServiceTests of the .NET app for the quotes): the
// records, and the text of a file in each encoding its byte order mark can name.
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
    assert.equal(fileText(Buffer.from([0x4d, 0xfc, 0x6c])), 'M\ufffdl', 'a file in another encoding loses only those letters');
    assert.equal(fileText(new Uint8Array()), '');
});
