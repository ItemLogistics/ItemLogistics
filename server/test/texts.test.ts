// The translations: where they are read from, the /i18n/<code>.js files and the language switch.

import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ConfigError } from '../src/config.ts';
import { decodeQueryPart, queryValue } from '../src/lib/aspnet-query.ts';
import { format } from '../src/lib/texts.ts';
import { MODULES } from '../src/modules/registry.ts';
import { loadTexts, textsFolder } from '../src/modules/texts/catalog.ts';
import { isLocal } from '../src/modules/texts/routes.ts';
import { forwarded, REPOSITORY_TEXTS, repositoryTexts } from './texts-helpers.ts';

function tempFolder(t: TestContext): string {
    const folder = mkdtempSync(join(tmpdir(), 'itemlogistics-texts-'));
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    return folder;
}

test('the folder: the setting, then texts/ next to the server file, then the repository', (t) => {
    const server = tempFolder(t);
    assert.equal(textsFolder({ ITEMLOGISTICS_NODE_TEXTS: '/opt/x/texts' }, server), '/opt/x/texts');
    assert.equal(textsFolder({ ITEMLOGISTICS_NODE_TEXTS: 'lang' }, server), join(server, 'lang'));
    assert.equal(textsFolder({ ITEMLOGISTICS_NODE_TEXTS: '' }, server), resolve(server, '../texts'));
    mkdirSync(join(server, 'texts'));
    assert.equal(textsFolder({}, server), join(server, 'texts'));
    const src = new URL('../src', import.meta.url).pathname;
    assert.equal(textsFolder({}, src), REPOSITORY_TEXTS);
});

test('the catalogs: German from its file and those of the modules, English empty, versions of the exact JSON', () => {
    const texts = repositoryTexts();
    const file = JSON.parse(readFileSync(join(REPOSITORY_TEXTS, 'de.json'), 'utf8')) as Record<string, string>;
    assert.deepEqual([...loadTexts(REPOSITORY_TEXTS, []).catalog('de')!], Object.entries(file));
    for (const { key, texts: own } of MODULES) Object.assign(file, own?.['de'] ?? assert.fail(`${key} has no texts`));
    assert.equal(texts.catalog('de')!.size, Object.keys(file).length);
    assert.equal(texts.catalog('en')!.size, 0);
    assert.equal(texts.catalog('fr'), undefined);
    assert.deepEqual(JSON.parse(texts.json('de')!), file);
    assert.equal(texts.json('en'), '{}');
    for (const code of ['de', 'en'])
        assert.equal(texts.version(code), createHash('sha256').update(texts.json(code)!).digest('hex').slice(0, 12));
    assert.match(texts.json('de')!, /^[\x20-\x7e]+$/, 'only printable ASCII: everything else is \\u-escaped');
    assert.equal(texts.translator('de')('Save'), file['Save']);
    assert.equal(texts.translator('en')('Save'), 'Save');
    assert.equal(texts.translator('de')('No such text'), 'No such text');
});

test('the texts of the modules are sorted in, without case; the order of a file stays; the same text twice stops the start', (t) => {
    const folder = tempFolder(t);
    const load = (core: Record<string, string>, ...modules: Record<string, string>[]) => {
        writeFileSync(join(folder, 'de.json'), JSON.stringify(core));
        return loadTexts(folder, [...modules.map((de, i) => ({ key: `m${i}`, texts: { de } })), { key: 'none' }]);
    };
    const order = (texts: ReturnType<typeof load>): string => [...texts.catalog('de')!.keys()].join(' ');
    assert.equal(order(load({ add: '1', Cat: '2', dog: '3' }, { Bee: '4', 'cat': '5', eel: '6' }, { ant: '7', Dog: '8', fox: '9' })), 'add ant Bee Cat cat Dog dog eel fox');
    assert.equal(order(load({ b: '1', z: '2', y: '3' }, { a: '4', yy: '5', zz: '6' })), 'a b yy z y zz');
    assert.equal(order(load({}, { b: '1' }, { a: '2' })), 'a b');
    const texts = load({ a: '1' }, { b: '2' });
    assert.equal(texts.json('de'), '{"a":"1","b":"2"}');
    assert.equal(texts.json('en'), '{}');
    assert.equal(texts.translator('de')('b'), '2');
    const stops = (message: RegExp, ...files: Parameters<typeof load>): void =>
        assert.throws(() => load(...files), (e) => e instanceof ConfigError && message.test(e.message), String(message));
    stops(/'b' is in two files: .*\/de\.json and de\.json of the module m1$/, { a: '1', b: '2' }, { c: '3' }, { b: '2' });
    stops(/'b' is in two files: de\.json of the module m0 and de\.json of the module m1$/, { a: '1' }, { b: '2' }, { b: '2' });
    stops(/^de\.json of the module m0: the key '12' would change the order/, { a: '1' }, { 12: '3' });
});

test('a missing, broken or reordering translation file stops the start', (t) => {
    const folder = tempFolder(t);
    assert.throws(() => loadTexts(folder, []), (e) => e instanceof ConfigError && /no translations at .*de\.json/.test(e.message));
    for (const [content, message] of [
        ['{"a":', /not valid JSON/], ['["a"]', /one object/], ['{"a":1}', /not a text/], ['{"a":"b","12":"c"}', /order/],
    ] as const) {
        writeFileSync(join(folder, 'de.json'), content);
        assert.throws(() => loadTexts(folder, []), (e) => e instanceof ConfigError && message.test(e.message), content);
    }
    writeFileSync(join(folder, 'de.json'), String.fromCharCode(0xfeff) + '{"Save":"Speichern"}');
    assert.equal(loadTexts(folder, []).json('de'), '{"Save":"Speichern"}');
});

test('/i18n/<code>.js: the catalog as a script, kept a year; unknown codes 404 with no body and no type', async () => {
    const get = forwarded();
    const texts = repositoryTexts();
    for (const code of ['de', 'en']) {
        const res = await get(`/i18n/${code}.js?v=x`);
        assert.equal(res.status, 200);
        assert.equal(res.headers.get('content-type'), 'text/javascript; charset=utf-8');
        assert.equal(res.headers.get('cache-control'), 'public, max-age=31536000, immutable');
        assert.equal(await res.text(), `window.I18N = ${texts.json(code)};`);
    }
    // The front hands /I18N/de.js and /i18n/de.js/ to the app as /i18n/de.js, but DE stays DE (codes are exact).
    for (const path of ['/i18n/DE.js', '/i18n/xx.js', '/i18n/de', '/i18n/de.json', '/i18n/de.js.js', '/i18n/a%252Fb.js']) {
        const res = await get(path);
        assert.equal(res.status, 404, path);
        assert.equal(res.headers.get('content-type'), null, path);
        assert.equal(res.headers.get('content-length'), '0', path);
        assert.equal(await res.text(), '', path);
    }
});

test('/language/<code>: the culture cookie for a known code, back to a local address or /', async () => {
    const get = forwarded();
    const cookie = (code: string): string =>
        `.AspNetCore.Culture=c%3D${code}%7Cuic%3D${code}; max-age=31536000; path=/; samesite=lax; httponly`;
    const cases: [string, string | null, string][] = [
        ['/language/de?returnUrl=%2FInventory%3Ftab%3Dx', cookie('de'), '/Inventory?tab=x'],
        ['/language/en', cookie('en'), '/'],
        ['/language/xx?returnUrl=%2FReports', null, '/Reports'],
        ['/language/DE?returnUrl=%2FReports', null, '/Reports'],
        ['/language/de?returnUrl=%2F%2Fevil.test', cookie('de'), '/'],
        ['/language/de?returnUrl=/X%20Y', cookie('de'), '/X Y'],
        ['/language/de?ReturnUrl=/a&RETURNURL=/b', cookie('de'), '/a,/b'],
        ['/language/a%252Fb?returnUrl=/x', null, '/x'],
    ];
    for (const [path, setCookie, location] of cases) {
        const res = await get(path);
        assert.equal(res.status, 302, path);
        assert.equal(res.headers.get('set-cookie'), setCookie, path);
        assert.equal(res.headers.get('location'), location, path);
        assert.equal(res.headers.get('content-length'), '0', path);
        assert.equal(res.headers.get('content-type'), null, path);
    }
});

test('a local address: one slash, not two, no backslash after it, printable ASCII only', () => {
    for (const url of ['/', '/Inventory?tab=x', '/a b', '/a/b', "/x'y"]) assert.equal(isLocal(url), true, url);
    for (const url of [undefined, '', 'x', '//evil', '/\\evil', 'https://evil', '/caf\xe9', '/a\tb', '/a\x7f'])
        assert.equal(isLocal(url), false, String(url));
});

test('query values are read as ASP.NET Core binds them', () => {
    const value = (query: string): string | undefined => queryValue(`http://h/p${query}`, 'returnUrl');
    assert.equal(value(''), undefined);
    assert.equal(value('?other=1'), undefined);
    assert.equal(value('?returnUrl'), '');
    assert.equal(value('?returnUrl=&returnUrl=/x&returnUrl='), '/x');
    assert.equal(value('?return%55rl=/a+b%2Bc'), '/a b+c');
    assert.equal(value('?returnUrl=a&RETURNURL=b&x&returnUrl&return%55rl=c+d&returnUrl=%C3%28'), 'a,b,c d,%C3(');
    // As Uri.UnescapeDataString: invalid UTF-8 stays as written, valid sequences are decoded.
    const decoded: [string, string][] = [
        ['%C3', '%C3'], ['%ZZ', '%ZZ'], ['%E2%82', '%E2%82'], ['%E2%82%AC', '\u20ac'], ['%F0%9F%98%80', '\u{1f600}'],
        ['%ED%A0%80', '%ED%A0%80'], ['%C0%AF', '%C0%AF'], ['a%2', 'a%2'], ['%%41', '%A'], ['%c3%a4', '\xe4'],
        ['%F4%90%80%80', '%F4%90%80%80'], ['%EF%BF%BF', '\uffff'], ['%E0%80%80', '%E0%80%80'], ['%E2%82%E2%82%AC', '%E2%82\u20ac'],
    ];
    for (const [raw, want] of decoded) assert.equal(decodeQueryPart(raw), want, raw);
});

test('values fill a text as string.Format does, after the translation; a text without values keeps its braces', () => {
    // The answers of .NET 11's string.Format
    assert.equal(format('No exact chemical match for "{0}".', 'x{1}'), 'No exact chemical match for "x{1}".');
    assert.equal(format('{{0}} {0} {1}', 'a', 5), '{0} a 5');
    assert.equal(format('{0 }', 'a'), 'a');
    for (const bad of ['{0', '{1}', 'a}b', '{ 0 }', '{0,5}', '{0:N2}']) assert.throws(() => format(bad, 'a'), RangeError, bad);
    assert.throws(() => format('{0}', 1.5), RangeError, 'a number with a fraction would depend on the language');
    const de = repositoryTexts().translator('de');
    assert.equal(de('Not in any file: {0}', 3), 'Not in any file: 3');
    assert.equal(de('Use {braces}'), 'Use {braces}');
    assert.equal(de('The quantity has changed to {0} in the meantime, so nothing was saved. Check the quantity and save again.', 7),
        'Die Menge hat sich inzwischen auf 7 geändert, deshalb wurde nichts gespeichert. Menge prüfen und erneut speichern.');
});
