// The texts used in pages, scripts and services against the translations (#65 step 13): every
// text is translated, no translation is left over, a translation keeps the placeholders and the markup of its text, and
// a text is one whole literal, as a joined one could never be found. Read from the source: t('...'), N('...') and
// THtml('...') with a literal first, tn(n, 'one', 'many') with two, in TypeScript and in the scripts of the pages.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { DEFAULT_LANGUAGE, LANGUAGES } from '../src/modules/texts/catalog.ts';
import { repositoryTexts } from './texts-helpers.ts';

const ROOT = new URL('../..', import.meta.url).pathname;

function files(dir: string, kinds: RegExp): string[] {
    return readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile() && kinds.test(e.name))
        .map((e) => relative(ROOT, join(e.parentPath, e.name)))
        .filter((f) => !/\/(?:bin|obj|lib)\/|\/i18n\.js$/.test(f.slice(dir.length)))
        .sort();
}

const NODE = readdirSync(join(ROOT, 'server/src'), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.ts')).map((e) => relative(ROOT, join(e.parentPath, e.name))).sort();
const SCRIPTS = files('src/InventoryStore.App/wwwroot/js', /\.js$/);

// Translated for the messages of the tunnels, which come with PR 12f: it takes this list away
const TUNNELS = [
    'Cannot reach serveo.net: {0}. Check port 22 is not blocked.', 'localtunnel.me returned an unexpected response.', 'No output received within 45s.',
    'Port forwarding rejected: {0}', 'Process exited (code {0}) with no output.', 'Serveo tunnel failed.',
    'SSH auth failed (Permission denied). Make sure your public key is added to your Serveo account at console.serveo.net.',
    'SSH key not found. Complete the Serveo setup in Settings first.',
    'ssh not found: ssh not found. Install the OpenSSH client (e.g. sudo apt install openssh-client).',
    "Subdomain '{0}' is already in use. Choose a different name.", 'Tunnel did not return a URL within 30 seconds.',
    'Tunnel process exited early — check your token.',
];

const LITERAL = String.raw`(?:"((?:[^"\\\r\n]|\\.)*)"|'((?:[^'\\\r\n]|\\.)*)')`;
const USED = [
    String.raw`\b(?:T|THtml|N|t)\(\s*${LITERAL}`,
    String.raw`\b(?:Tn|tn)\((?:[^,()"']|\([^()]*\))+,\s*${LITERAL}\s*,\s*${LITERAL}`,
];
const JOINED = String.raw`\b(?:(?:T|THtml|N|t)\(\s*(?:${LITERAL}\s*\+|[$\x60@]).*|(?:Tn|tn)\([^)\r\n]*(?:\$"|\x60|"\s*\+|'\s*\+).*)`;

const unescape = (literal: string): string => literal.replace(/\\(u([0-9a-fA-F]{4})|.)/g, (_, char: string, code: string | undefined) =>
    (code !== undefined ? String.fromCharCode(parseInt(code, 16)) : char === 'n' ? '\n' : char));

function usedIn(source: string): string[] {
    // A script in a template of TypeScript writes \' as \\'
    const text = source.replace(/^\s*\/\/\/.*$/gm, '').replaceAll("\\\\'", "\\'");
    return USED.flatMap((rule) => [...text.matchAll(new RegExp(rule, 'g'))])
        .flatMap((m) => m.slice(1).filter((g): g is string => g !== undefined).map(unescape));
}
const joinedIn = (source: string): string[] => [...source.matchAll(new RegExp(JOINED, 'g'))].map((m) => m[0]);

/** Each text with the first file that uses it. */
const used = new Map<string, string>();
for (const file of [...NODE, ...SCRIPTS])
    for (const text of usedIn(readFileSync(join(ROOT, file), 'utf8'))) if (!used.has(text)) used.set(text, file);

const translations = LANGUAGES.filter((code) => code !== DEFAULT_LANGUAGE)
    .map((code) => [code, repositoryTexts().catalog(code)!] as const);

test('the texts are read from Node, from the pages\' scripts and from every folder of both', () => {
    assert.ok(NODE.some((f) => f.startsWith('server/src/lib/')) && NODE.some((f) => f.startsWith('server/src/pages/')), 'every folder of server/src');
    assert.ok(SCRIPTS.some((f) => f.endsWith('/site.js')) && SCRIPTS.length > 30, `${SCRIPTS.length} scripts`);
    const node = [...used.values()].filter((f) => f.startsWith('server/src/')).length;
    assert.ok(node > 500, `${node} texts in Node`);
    assert.ok(translations.length > 0 && translations.every(([, catalog]) => catalog.size > 1000));
});

for (const [code, catalog] of translations) {
    test(`${code}: every text is translated`, () => {
        assert.deepEqual([...used].filter(([text]) => !catalog.has(text)).map(([text, file]) => `${file}: ${text}`), []);
    });

    test(`${code}: no translation is left over`, () => {
        assert.deepEqual([...catalog.keys()].filter((text) => !used.has(text) && !TUNNELS.includes(text)), []);
    });

    test(`${code}: a translation is not empty and has the placeholders and the markup of its text`, () => {
        const parts = (text: string): string => [...new Set([...text.matchAll(/\{\d+\}|<\/?[a-z][^>]*>/g)].map((m) => m[0]))].sort().join(' ');
        assert.deepEqual([...catalog].filter(([text, translated]) => translated.trim() === '' || parts(text) !== parts(translated)).map(([text]) => text), []);
    });
}

test('every text is one whole literal: none is joined with + or built from a template', () => {
    assert.deepEqual([...NODE, ...SCRIPTS].flatMap((file) => joinedIn(readFileSync(join(ROOT, file), 'utf8')).map((found) => `${file}: ${found}`)), []);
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
