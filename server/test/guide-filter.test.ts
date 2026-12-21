// The guide page's picture filter (modules/guide/filter.ts, #65 step 8f): the results .NET's
// Regex.Replace(text, @"<img\b[^>]*\bsrc=""https?:[^>]*>", "") gives, its word boundaries included (letters, Mn, Nd,
// Pc and the two joiners are word characters; Mc, Me, Nl, No, symbols and every character outside the BMP are not),
// and the page as the .NET app served it: no byte order mark, nothing else changed. Each result here was checked
// against .NET's Regex on 2026-12-21.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { guidePage } from '../src/modules/guide/files.ts';
import { withoutPictures } from '../src/modules/guide/filter.ts';

const DOCS_PAGE = new URL('../../docs/user-guide.html', import.meta.url);

test('the pictures from other servers go, every other tag stays', () => {
    const removed = [
        '<img src="https://x">', '<img src="http://x">', '<img alt="a" src="https://x" width="1">', '<img data-src="https://x">',
        '<img\nsrc="http://x">', '<img\tclass="b"\n  src="https://x/y.svg"\n>',
        // .NET's boundary: a letter outside the BMP is two surrogates there, so no word character
        '<img\u{1D400} src="https://x">', '<img a\u{1D400}src="https://x">',
        // Mc, Me, Nl, No and a symbol are no word characters to .NET (checked with its Regex)
        '<img\u0903 src="https://x">', '<img a\u0903src="https://x">', '<img\u20DD src="https://x">', '<imgⅠ src="https://x">',
        '<img² src="https://x">', '<img^ src="https://x">', '<img-x src="https://x">', '<img/src="https://x">',
    ];
    for (const tag of removed) assert.equal(withoutPictures(`a${tag}b`), 'ab', JSON.stringify(tag));
    const kept = [
        '<img src="/a.png">', "<img src='https://x'>", '<IMG src="https://x">', '<img SRC="https://x">', '<img src="ftp://x">',
        '<img src= "https://x">', '<imgx src="https://x">', '<imgé src="https://x">', '<img_ src="https://x">',
        '<img\u0301 src="https://x">', '<img\u200D src="https://x">', '<imgʰ src="https://x">', '<img 1src="https://x">',
        '<img aésrc="https://x">', '<img a_src="https://x">', '<img a\u200Csrc="https://x">', '<img src="https://x"',
        '<picture src="https://x">', '<a href="https://x">',
    ];
    for (const tag of kept) assert.equal(withoutPictures(`a${tag}b`), `a${tag}b`, JSON.stringify(tag));
});

test('two pictures in one line both go; the match ends at the first >', () => {
    assert.equal(withoutPictures('x<img src="https://a"> y <img src="http://b">z'), 'x y z');
    assert.equal(withoutPictures('<img src="https://a"><img src="/b.png">'), '<img src="/b.png">');
    assert.equal(withoutPictures('<img alt=">" src="https://a">'), '<img alt=">" src="https://a">');
    assert.equal(withoutPictures('<img src="https://x" alt="a > b">'), ' b">');
    assert.equal(withoutPictures('<img src="/b.png" data-x="src="><img src="https://a">'), '<img src="/b.png" data-x="src=">');
});

test('the page: one leading byte order mark dropped, then filtered, as UTF-8', () => {
    const bytes = (text: string) => new TextEncoder().encode(text);
    const page = (text: string) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(guidePage(bytes(text)));
    assert.equal(page('\uFEFF<p>ä\uFEFF</p>'), '<p>ä\uFEFF</p>');
    assert.equal(page('\uFEFF\uFEFFx'), '\uFEFFx');
    assert.equal(page('<p>x</p><img src="https://badge">\n'), '<p>x</p>\n');
    assert.equal(page('\uFEFF<img src="https://x">'), '');
});

// Only the filter's properties, never facts about today's file, so an edit of the guide needs no change here
test('the real page: no picture from another server, no leading byte order mark, every other byte kept', () => {
    const source = new TextDecoder('utf-8', { ignoreBOM: true }).decode(readFileSync(DOCS_PAGE));
    const page = new TextDecoder('utf-8', { ignoreBOM: true }).decode(guidePage(readFileSync(DOCS_PAGE)));
    assert.ok(!page.startsWith('\uFEFF'));
    assert.doesNotMatch(page, /<img\b[^>]*\bsrc="https?:/);
    let at = 0;
    const text = source.startsWith('\uFEFF') ? source.slice(1) : source;
    for (const part of text.split(/<img\b[^>]*\bsrc="https?:[^>]*>/)) {
        assert.equal(page.indexOf(part, at), at);
        at += part.length;
    }
    assert.equal(at, page.length);
});
