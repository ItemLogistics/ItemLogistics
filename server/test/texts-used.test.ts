// The texts used in pages, scripts and services against the translations (#65 step 13): every
// text is translated, no translation is left over, each is in the file of the folder that uses its text (#65 step 15k), a
// translation keeps the placeholders and the markup of its text, and a text is one whole literal, as a joined one could
// never be found. texts-helpers.ts reads them from the source.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { DEFAULT_LANGUAGE, LANGUAGES } from '../src/modules/texts/catalog.ts';
import { ASSETS } from '../src/pages/assets.ts';
import { joinedIn, REPOSITORY, repositoryTexts, usedIn, usedTexts } from './texts-helpers.ts';

const ROOT = REPOSITORY;
const { node: NODE, scripts: SCRIPTS, sources, used } = usedTexts();

/** The folder of a module, server/src/modules/<key>, when only files in it use the text; else server/texts. */
function home(users: readonly string[]): string {
    const folders = new Set(users.map((file) => /^server\/src\/modules\/[^/]+(?=\/)/.exec(file)?.[0]));
    const [folder] = folders;
    return folders.size === 1 && folder !== undefined && existsSync(join(ROOT, folder, 'module.ts')) ? folder : 'server/texts';
}

const translations = LANGUAGES.filter((code) => code !== DEFAULT_LANGUAGE)
    .map((code) => [code, repositoryTexts().catalog(code)!] as const);

test('the texts are read from Node, from the pages\' scripts and from every folder of both', () => {
    assert.ok(NODE.some((f) => f.startsWith('server/src/lib/')) && NODE.some((f) => f.startsWith('server/src/pages/')), 'every folder of server/src');
    // By the name alone: a source may have another ending than what is served
    const plain = (file: string): string => basename(file).replace(/\.[jt]s$/, '');
    assert.ok(SCRIPTS.some((f) => /\/site\.[jt]s$/.test(f)) && SCRIPTS.some((f) => f.startsWith('server/src/modules/')), 'the shared scripts and those of the modules');
    assert.deepEqual(SCRIPTS.map((f) => plain(f)).sort(), ASSETS.filter((a) => a.startsWith('/js/') && a !== '/js/i18n.js').map(plain).sort(), 'every script but i18n.js');
    const node = [...used.values()].filter(([f]) => f!.startsWith('server/src/')).length;
    assert.ok(node > 500, `${node} texts in Node`);
    assert.ok(translations.length > 0 && translations.every(([, catalog]) => catalog.size > 1000));
});

for (const [code, catalog] of translations) {
    test(`${code}: every text is translated`, () => {
        assert.deepEqual([...used].filter(([text]) => !catalog.has(text)).map(([text, [file]]) => `${file}: ${text}`), []);
    });

    test(`${code}: no translation is left over`, () => {
        assert.deepEqual([...catalog.keys()].filter((text) => !used.has(text)), []);
    });

    test(`${code}: a text that only one module uses is in the file of its folder, every other one in server/texts`, () => {
        const files = ['server/texts', ...NODE.filter((f) => /^server\/src\/modules\/[^/]+\/module\.ts$/.test(f)).map(dirname)]
            .map((folder) => [folder, `${folder}/${code}.json`] as const).filter(([, file]) => existsSync(join(ROOT, file)));
        const wrong = files.flatMap(([folder, file]) => Object.keys(JSON.parse(readFileSync(join(ROOT, file), 'utf8')) as object)
            .filter((text) => used.has(text) && home(used.get(text)!) !== folder).map((text) => `${file}: ${text} belongs in ${home(used.get(text)!)}`));
        assert.deepEqual(wrong, []);
        assert.ok(files.length > 10, 'the files of the modules');
    });

    test(`${code}: a translation is not empty and has the placeholders and the markup of its text`, () => {
        const parts = (text: string): string => [...new Set([...text.matchAll(/\{\d+\}|<\/?[a-z][^>]*>/g)].map((m) => m[0]))].sort().join(' ');
        assert.deepEqual([...catalog].filter(([text, translated]) => translated.trim() === '' || parts(text) !== parts(translated)).map(([text]) => text), []);
    });
}

test('every text is one whole literal: none is joined with + or built from a template', () => {
    assert.deepEqual([...sources].flatMap(([file, source]) => joinedIn(source).map((found) => `${file}: ${found}`)), []);
});

test('where a text belongs', () => {
    const kits = 'server/src/modules/kits', settings = 'server/src/modules/settings';
    assert.equal(home([`${kits}/module.ts`, `${kits}/js/item-kits.js`]), kits);
    for (const users of [[`${kits}/module.ts`, 'server/src/modules/cost/panel.ts'], [`${kits}/module.ts`, 'server/src/notify/mail-lines.ts'], [`${kits}/module.ts`, 'server/wwwroot/js/site.js'],
        [`${settings}/general.ts`], ['server/src/pages/offline.ts']]) assert.equal(home(users), 'server/texts', users.join());
});

test('the rules find each way of writing a text', () => {
    assert.deepEqual(usedIn(`t('Save'); this.t("It's"); N('Don\\'t'); THtml('a\\nb \\u00e4'); tn(items.length, 'one', "many"); tn(count(a, b), 'x', 'y');`),
        ["Save", "It's", "Don't", 'a\nb \u00e4', 'one', 'many', 'x', 'y']);
    assert.deepEqual(usedIn("t(name); format('no'); /// t('doc')\nlast('no')"), ['doc']);
    assert.deepEqual(usedIn("    /// t('doc')\nt('yes')"), ['yes']);
    for (const joined of ["t('a' + b)", 't(`a ${b}`)', 't($"a {b}")', "tn(n, 'a' + b, 'c')", 'tn(n, `a`, `b`)', "THtml('a' + b)"])
        assert.equal(joinedIn(joined).length, 1, joined);
    assert.deepEqual(joinedIn("t('a') + b; tn(n, 'a', 'b')"), []);
});
