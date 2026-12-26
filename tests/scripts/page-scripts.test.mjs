// The scripts of the pages, read from their templates (#65 step 13). Every page keeps its scripts in server/browser, in the
// folder of its module or, until they are TypeScript (#336), in wwwroot/js, linked with their version, or in wwwroot/lib; its
// values come in one JSON block (jsonData). No script waits (defer or async), so the order stays; server/test/pages-scripts.test.ts
// checks the order on the pages themselves. Only the offline page has a script of its own in the page: it must work from the
// service worker's cache alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { ASSETS } from '../../server/src/pages/assets.ts';
import { browserScripts, isBrowserScript, webPath, webText } from './script-page.mjs';
import { blankTsComments } from './stock-writes.mjs';

const SRC = new URL('../../server/src/', import.meta.url);
const exists = address => existsSync(webPath(address));
const sources = readdirSync(SRC, { recursive: true }).filter(f => f.endsWith('.ts') && !isBrowserScript(f)).sort()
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

test('ASSETS lists every script of server/browser, wwwroot/js and the modules, and a page loads each of them', () => {
    const all = browserScripts(), own = [...all.keys()].filter(name => name !== 'sw.js').map(name => `/${name}`).sort();
    assert.ok(all.has('js/site.js') && isBrowserScript(all.get('js/reports.js')), 'the shared scripts and those of the modules');
    assert.deepEqual([...linked].sort(), own);
    const named = new Set(sources.filter(s => s.file !== 'pages/assets.ts').flatMap(s => [...s.text.matchAll(/'(\/js\/[a-z0-9-]+\.js)'/g)].map(m => m[1])));
    assert.deepEqual(own.filter(path => !named.has(path)), [], 'scripts no page loads');
});

// Of the source and of what is served
const lines = path => Math.max(...[readFileSync(webPath(path), 'utf8'), webText(path)].map(text => text.split('\n').length - 1));

test('no script of the pages has more than 500 lines (#49)', () => {
    assert.deepEqual(linked.filter(path => lines(path) > 500).map(path => `${path}: ${lines(path)}`), []);
});

// Scripts without a function around them share their names with every other script of the page: a second let or const of a name
// stops the script it is in, a second var or function replaces the first
test('no other script of the same page declares a name of the item window, the scan window or the Terminal', () => {
    const declared = path => {
        const names = [];
        for (const [, fn, list, own] of webText(path).matchAll(/^(?:(?:async )?function ([\w$]+)|(?:let|const|var) (.*))|\bwindow\.([\w$]+)\s*=(?!=)/gm))
            names.push(...(list === undefined ? [fn ?? own] : [...list.matchAll(/(?:^|, )([\w$]+)\s*(?==|;|,)/g)].map(m => m[1])));
        return new Set(names);
    };
    const terminal = [...sources.find(s => s.file === 'modules/terminal/view.ts').text.matchAll(/'(\/js\/[a-z0-9-]+\.js)'/g)].map(m => m[1]);
    const windows = linked.filter(path => !/^\/js\/terminal/.test(path));
    // The Settings page has no items to edit: there the name is the one for a user
    const known = ['openEditModal: /js/settings-users.js'];
    for (const [page, own] of [[windows, /^\/js\/(?:inventory-(?:book|edit|detail)|scanner(?:-\w+)?)\.js$/], [terminal, /^\/js\/terminal(?:-\w+)?\.js$/]]) {
        const names = new Map(page.map(path => [path, declared(path)])), files = page.filter(path => own.test(path));
        assert.ok(files.length >= 3 && files.every(path => names.get(path).size > 2), files.join());
        const twice = files.flatMap(path => [...names.get(path)].flatMap(name => page.filter(other => other !== path && names.get(other).has(name)).map(other => `${name}: ${other}`)));
        assert.deepEqual(twice.filter(found => !known.includes(found)), []);
    }
});
