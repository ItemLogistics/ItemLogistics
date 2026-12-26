// The names in on<event>="..." of the pages and of what the scripts write into them. No type check reads such an attribute, so
// this test does: each name is given by a script, as window.name = or at its top level.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { browserScripts, isBrowserScript, webText } from './script-page.mjs';
import { blankTsComments } from './stock-writes.mjs';

const SRC = new URL('../../server/src/', import.meta.url);
const pages = readdirSync(SRC, { recursive: true }).filter(file => file.endsWith('.ts') && !isBrowserScript(file)).sort()
    .map(file => ({ file, text: blankTsComments(readFileSync(new URL(file, SRC), 'utf8')) }));
const scripts = [...browserScripts().keys()].map(file => ({ file, text: blankTsComments(webText(file)) }));

const WORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'function', 'return', 'typeof', 'new']);
const BROWSER = new Set(['confirm', 'this', 'event', 'document', 'window', 'location']);

// The attributes of a source, each up to its closing quote, with every ${...} blanked. One inside a ${...} is found on its own.
function handlers(text) {
    return [...text.matchAll(/[\s"'`]on[a-z]+=(\\?["'])/g)].map(({ index, 0: start, 1: quote }) => {
        let value = '';
        for (let i = index + start.length; i < text.length && !text.startsWith(quote, i); i++) {
            if (!text.startsWith('${', i)) { value += text[i]; continue; }
            for (let depth = 0; i < text.length; i++) if (text[i] === '{') depth++; else if (text[i] === '}' && --depth === 0) break;
        }
        return value;
    });
}
// The functions it calls, and the object of a method: open(1), view.back()
const called = value => [...value.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*(?:\??\.\s*[\w$]+\s*)*\(/g)].map(m => m[1]).filter(name => !WORDS.has(name));
const given = text => [...text.matchAll(/^(?:(?:async )?function ([\w$]+)|(?:let|const|var) (.*))|\bwindow\.([\w$]+)\s*=(?!=)/gm)]
    .flatMap(([, fn, list, own]) => (list === undefined ? [fn ?? own] : [...list.matchAll(/(?:^|, )([\w$]+)\s*(?==|;|,)/g)].map(m => m[1])));

test('every name an on<event> of a page or a script calls is given by a script', () => {
    const own = new Set(scripts.flatMap(({ text }) => given(text))), names = new Set(), missing = [];
    for (const { file, text } of [...pages, ...scripts]) for (const value of handlers(text)) for (const name of called(value)) {
        names.add(name);
        if (!own.has(name) && !BROWSER.has(name)) missing.push(`${file}: ${name}`);
    }
    assert.deepEqual(missing, []);
    // Of the pages and of the scripts, so that neither is left out unseen
    for (const [what, all] of [['pages', pages], ['scripts', scripts]]) assert.ok(all.flatMap(({ text }) => handlers(text)).length > 40, what);
    assert.ok(names.size > 120, `${names.size} names`);
});

test('a name is found however the attribute is written', () => {
    const names = text => handlers(text).flatMap(called);
    for (const [text, found] of [
        ['<a onclick="open(1)">', ['open']], ['<form onsubmit="return confirm(t(\'Delete?\'))">', ['confirm', 't']],
        ["'<a class=\"b\" onclick=\"pick(' + r.id + (r.unit ? ', 1' : '') + ')\">'", ['pick']], ['"<a onclick=\\"open(1)\\">"', ['open']], ["<a onclick='open(1)' title='close()'>", ['open']],
        ['`<a onclick="open(${num(row(1))}, close())">`', ['open', 'close']], ['${on ? html`<a onclick="open()">` : \'\'}', ['open']],
        ['<a onclick="view.back(); if (x) other()">', ['view', 'other']], ['<img onload="this.style.display=\'none\'">', []],
        ['el.onclick="open()"; el.onclick = close(1)', []]]) assert.deepEqual(names(text), found, text);
    assert.deepEqual(given('function a() {}\nasync function b() {}\nconst c = 1, d = 2;\nlet e;\n    window.f = () => {};\n    function g() {}\nwindow.h === 1'), ['a', 'b', 'c', 'd', 'e', 'f']);
});
