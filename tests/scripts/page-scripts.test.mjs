// The scripts of the pages, read from their templates (#65 step 13). Every page keeps its scripts in wwwroot/js or in the folder of its module, linked with their version, or in wwwroot/lib; its values come
// in one JSON block (jsonData). No script waits (defer or async), so the order stays; server/test/pages-scripts.test.ts
// checks the order on the pages themselves. Only the offline page has a script of its own in the page: it must work from the
// service worker's cache alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { ASSETS } from '../../server/src/pages/assets.ts';
import { webPath } from './script-page.mjs';
import { blankTsComments } from './stock-writes.mjs';

const SRC = new URL('../../server/src/', import.meta.url);
const exists = address => existsSync(webPath(address.slice(1)));
const sources = readdirSync(SRC, { recursive: true }).filter(f => f.endsWith('.ts')).sort()
    .map(file => ({ file, text: blankTsComments(readFileSync(new URL(file, SRC), 'utf8')) }));

const OFFLINE = 'pages/offline.ts';
// The files that write a script tag of another kind: the JSON block, and the list of a Settings tab, whose addresses are
// '/js/...' or '/lib/...' in the file of the tab
const HELPERS = { 'pages/html.ts': '<script type="application/json" id="${id}">', 'modules/settings/index.ts': '<script src="${localUrl(address(ctx, script))}">' };
// ${...} in an attribute has no > but in a string
const TAG = /<script\b((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const linked = [...ASSETS].filter(a => a.startsWith('/js/'));

test('every script of a page is a file with its version or a library, and none waits', () => {
    const problems = [];
    let count = 0;
    for (const { file, text } of sources)
        for (const [tag, attributes] of text.matchAll(TAG)) {
            count++;
            const at = `${file}: ${tag}`;
            if (/\b(?:defer|async)\b/.test(attributes)) problems.push(`${at} waits`);
            if (HELPERS[file] === tag || (file === OFFLINE && attributes === '')) continue;
            const own = attributes.match(/^ src="\$\{(?:ctx\.assets|a)\.asset\('(\/js\/[a-z0-9-]+\.js)'\)\}"(?: data-sw="\$\{ctx\.shell\.sw\}")?$/)?.[1];
            const library = attributes.match(/^ src="(\/lib\/[\w./-]+\.js)"$/)?.[1];
            const texts = /^ src="\/i18n\/\$\{ctx\.lang\}\.js\?v=\$\{ctx\.textsVersion\}"$/.test(attributes);
            if (own === undefined && library === undefined && !texts) problems.push(`${at} is neither a file with its version nor a library`);
            else if (!texts && !exists(own ?? library)) problems.push(`${at}: no such file`);
            if (own !== undefined && !linked.includes(own)) problems.push(`${at} is not in ASSETS (pages/assets.ts)`);
        }
    assert.ok(count > 40, `${count} script tags read`);
    assert.deepEqual(problems, []);
    for (const [file, tag] of Object.entries(HELPERS)) assert.ok(sources.find(s => s.file === file).text.includes(tag), `${file} no longer writes ${tag}`);
});

test('a script a Settings tab or a module names is a file with its version or a library', () => {
    const problems = [];
    for (const { file, text } of sources.filter(s => s.file.startsWith('modules/')))
        for (const [, path] of text.matchAll(/'(\/(?:js|lib)\/[^']+\.js)'/g)) {
            if (!exists(path)) problems.push(`${file}: no ${path}`);
            if (path.startsWith('/js/') && !linked.includes(path)) problems.push(`${file}: ${path} is not in ASSETS (pages/assets.ts)`);
        }
    assert.deepEqual(problems, []);
});

test('ASSETS lists every script of wwwroot/js and of the modules, and a page loads each of them', () => {
    const shared = readdirSync(new URL('../../server/wwwroot/js/', import.meta.url)), ofModules = readdirSync(new URL('modules/', SRC), { recursive: true }).filter(f => /^[^/]+\/js\//.test(f));
    assert.ok(ofModules.includes('reports/js/reports.js'));
    const own = [...shared, ...ofModules].filter(f => f.endsWith('.js')).map(f => `/js/${f.split('/').at(-1)}`).sort();
    assert.deepEqual([...linked].sort(), own);
    const named = new Set(sources.filter(s => s.file !== 'pages/assets.ts').flatMap(s => [...s.text.matchAll(/'(\/js\/[a-z0-9-]+\.js)'/g)].map(m => m[1])));
    assert.deepEqual(own.filter(path => !named.has(path)), [], 'scripts no page loads');
});
