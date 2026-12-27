// The text of an uploaded CSV file (src/lib/csv-read.ts): in each encoding its byte order mark can name, and without one in
// UTF-8 or Windows-1252. Its records are in item-csv.test.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileText } from '../src/lib/csv-read.ts';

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
