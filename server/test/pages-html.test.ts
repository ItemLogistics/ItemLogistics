// The helpers of pages/html.ts: conditional attributes, the JSON blocks as .NET's default encoder writes them, numbers
// in handlers, local addresses, translated markup, a page rendered and sent in parts, the content type of a page and the headers of pages/headers.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hono, type Context } from 'hono';
import { cacheDirectives, framedAnywhere, tokenHeaders } from '../src/pages/headers.ts';
import { attrs, html, join, jsonData, localUrl, num, pageResponse, partsResponse, renderParts, tHtml, type Html } from '../src/pages/html.ts';
import { layout } from '../src/pages/layout/index.ts';
import { context } from './pages-helpers.ts';

test('attrs leaves out null, undefined and false, writes true as the bare name and escapes values', () => {
    assert.equal(attrs({ hidden: true, disabled: false, title: null, alt: undefined, value: 0, name: 'a"<b>&\'' }).toString(),
        ' hidden value="0" name="a&quot;&lt;b&gt;&amp;&#39;"');
    assert.equal(attrs({}).toString(), '');
    assert.throws(() => attrs({ 'on click': 'x' }), RangeError);
    assert.throws(() => attrs({ 'a"b': 'x' }), RangeError);
});

test('html escapes every value but markup, and drops booleans and null as hono does', () => {
    const v = '<script>"&\'';
    assert.equal(html`<p title="${v}">${v}</p>`.toString(), '<p title="&lt;script&gt;&quot;&amp;&#39;">&lt;script&gt;&quot;&amp;&#39;</p>');
    assert.equal(html`<p>${html`<b>${'x'}</b>`}${null}${false}${7}</p>`.toString(), '<p><b>x</b>7</p>');
    assert.equal(join([html`<i>1</i>`, html`<i>2</i>`]).toString(), '<i>1</i><i>2</i>');
    assert.throws(() => html`${Promise.resolve('x')}`, TypeError);
});

test('jsonData writes JSON as the .NET default encoder: nothing in it can end the script', () => {
    // As System.Text.Json writes it without options (recorded in the app-config block of the hostile frame)
    const value = { s: '</script><script>alert(4)</script>', plus: 'a+b', quote: "it's", amp: '&', ls: '\u2028', umlaut: 'Ü€', astral: '😀' };
    assert.equal(jsonData('app-config', value).toString(), '<script type="application/json" id="app-config">'
        + '{"s":"\\u003C/script\\u003E\\u003Cscript\\u003Ealert(4)\\u003C/script\\u003E","plus":"a\\u002Bb","quote":"it\\u0027s",'
        + '"amp":"\\u0026","ls":"\\u2028","umlaut":"\\u00DC\\u20AC","astral":"\\uD83D\\uDE00"}</script>');
    assert.doesNotMatch(jsonData('x', { a: '</' }).toString().slice(40, -9), /<\//);
    assert.throws(() => jsonData('a b', null), RangeError);
});

test('num writes only finite numbers', () => {
    assert.equal(num(42).toString(), '42');
    assert.equal(num(-1.5).toString(), '-1.5');
    for (const bad of [Number.NaN, Infinity, '1' as unknown as number]) assert.throws(() => num(bad), RangeError);
});

test('localUrl keeps a local address only', () => {
    assert.equal(localUrl('/Inventory?id=1'), '/Inventory?id=1');
    assert.equal(localUrl('~/x'), '~/x');
    for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example/', 'javascript:alert(5)', '', null, undefined])
        assert.equal(localUrl(bad), '', String(bad));
});

test('tHtml keeps the sentence as markup and escapes string values', () => {
    assert.equal(tHtml('Request ID: <code>{0}</code>', ['<b>&']).toString(), 'Request ID: <code>&lt;b&gt;&amp;</code>');
    assert.equal(tHtml('Tap {0} or {1}', [html`<span>−</span>`, 3]).toString(), 'Tap <span>−</span> or 3');
    assert.equal(tHtml('<strong>Share</strong>', []).toString(), '<strong>Share</strong>');
    // Only whole numbers, as t() and tn() take them: a fraction or an exponent would be written unlike .NET's culture
    for (const bad of [2.5, 1e21, Number.NaN, Infinity]) assert.throws(() => tHtml('<b>{0}</b>', [bad]), RangeError, String(bad));
});

test('a page is text/html; charset=utf-8 exactly', async () => {
    const app = new Hono();
    app.get('/', (c) => pageResponse(c, html`<p>ü</p>`, { status: 500, headers: { 'X-Test': '1', 'Content-Type': 'text/plain' } }));
    const res = await app.request('/');
    assert.equal(res.status, 500);
    assert.equal(res.headers.get('Content-Type'), 'text/html; charset=utf-8');
    assert.equal(res.headers.get('X-Test'), '1');
    assert.equal(await res.text(), '<p>ü</p>');
});

/** The headers a handler gives the response after it set those of `set`. */
async function headersAfter(set: Record<string, string>, call: (c: Context) => void): Promise<Headers> {
    const app = new Hono();
    app.get('/', (c) => {
        for (const [name, value] of Object.entries(set)) c.header(name, value);
        call(c);
        return c.body('x');
    });
    return (await app.request('/')).headers;
}

test('tokenHeaders sets the frame and cache headers, keeping what the page set as SessionCsrf does', async () => {
    let h = await headersAfter({}, tokenHeaders);
    assert.deepEqual([h.get('X-Frame-Options'), h.get('Cache-Control'), h.get('Pragma')], ['SAMEORIGIN', 'no-cache, no-store', 'no-cache']);
    h = await headersAfter({ 'X-Frame-Options': 'DENY', 'Cache-Control': 'no-cache, no-store, must-revalidate', Pragma: 'No-Cache' }, tokenHeaders);
    assert.deepEqual([h.get('X-Frame-Options'), h.get('Cache-Control'), h.get('Pragma')], ['DENY', 'no-cache, no-store, must-revalidate', 'No-Cache']);
    h = await headersAfter({ 'Cache-Control': 'NO-STORE,no-cache="Set-Cookie, X"' }, tokenHeaders);
    assert.equal(h.get('Cache-Control'), 'NO-STORE,no-cache="Set-Cookie, X"');
    for (const kept of ['no-cache', 'public, max-age=60', 'no-cache, no-store, bad value', 'no-cache, "no-store"']) {
        h = await headersAfter({ 'Cache-Control': kept, Pragma: 'x' }, tokenHeaders);
        assert.deepEqual([h.get('Cache-Control'), h.get('Pragma')], ['no-cache, no-store', 'no-cache'], kept);
    }
    assert.deepEqual([...cacheDirectives(' , no-cache ,,no-store, x=1')!], ['no-cache', 'no-store', 'x']);
    for (const none of [null, '', ' , ', 'a="open', 'a b']) assert.equal(cacheDirectives(none), null, String(none));
});

// What Microsoft.Net.Http.Headers.CacheControlHeaderValue.TryParse (ASP.NET Core 11.0.1) answered for each value: does
// it parse with no-cache and no-store (kept), or not (SessionCsrf writes its own).
const KEPT = ['no-cache,no-store,max-age=10', 'no-cache,no-store,max-age= 5', 'no-cache,no-store,max-age=2147483647',
    'no-cache,no-store,max-stale', 'no-cache,no-store,max-stale=5', 'no-cache,no-store,min-fresh=3', 'no-cache,no-store,public',
    'no-cache,no-store,private', 'no-cache,no-store,private="a"', 'no-cache,no-store,private="a, b"', 'no-cache,no-store,private="a b"',
    'no-cache="Set-Cookie, X",no-store', 'no-cache,no-store,ext=anything', 'no-cache,no-store,ext="q"', 'NO-STORE,NO-CACHE',
    'no-cache,no-store,no-store'];
const REPLACED = ['no-cache, no-store=1', 'no-cache,no-store,max-age=abc', 'no-cache,no-store,max-age="10"', 'no-cache,no-store,max-age',
    'no-cache,no-store,max-age=-1', 'no-cache,no-store,max-age=+5', 'no-cache,no-store,max-age=2147483648', 'no-cache,no-store,max-stale=x',
    'no-cache,no-store,min-fresh', 'no-cache,no-store,s-maxage=x', 'no-cache,no-store,public=1', 'no-cache,no-store,Public=1',
    'no-cache,no-store,must-revalidate=1', 'no-cache,no-store,proxy-revalidate="x"', 'no-cache,no-store,no-transform=a',
    'no-cache,no-store,only-if-cached=1', 'no-cache,no-store,private=a', 'no-cache,no-store,private=""', 'no-cache,no-store,private=" "',
    'no-cache,no-store,private="a;b"', 'no-cache,no-store,private="a\\b"', 'no-cache=x,no-store', 'no-cache="",no-store',
    'no-cache=" , ",no-store', 'No-Cache,No-Store,Max-Age=abc'];

test('tokenHeaders keeps a Cache-Control exactly when .NET\'s parser takes it with no-cache and no-store', async () => {
    for (const value of [...KEPT, ...REPLACED]) {
        const h = await headersAfter({ 'Cache-Control': value }, tokenHeaders);
        assert.equal(h.get('Cache-Control'), KEPT.includes(value) ? value : 'no-cache, no-store', value);
    }
});

test('framedAnywhere lets every site frame the page', async () => {
    const h = await headersAfter({ 'X-Frame-Options': 'SAMEORIGIN' }, framedAnywhere);
    assert.deepEqual([h.get('X-Frame-Options'), h.get('Content-Security-Policy')], ['ALLOWALL', 'frame-ancestors *']);
});

const decode = (parts: readonly Uint8Array[]): string => parts.map((part) => new TextDecoder('utf-8', { fatal: true }).decode(part)).join('');

test('renderParts: the frame and the body in parts of 500 pieces, none of them joined', async () => {
    const frame = (body: Html): Html => html`<main>${body}</main>`;
    const rows = (count: number) => Array.from({ length: count }, (_, i) => html`<p>${i}ä</p>`);
    for (const [count, lengths] of [[0, 3], [1, 3], [499, 3], [500, 4], [1250, 5]] as const) {
        const parts = await renderParts(frame, rows(count));
        assert.equal(parts.length, lengths, String(count));
        assert.equal(decode(parts), frame(join(rows(count))).toString(), String(count));
    }
});

test('renderParts: no text of the frame can be the place of the body, and a frame without it or with two fails', async () => {
    const fixed = '<!--rows:00000000-0000-4000-8000-000000000000-->';
    const ctx = context({ user: { displayName: fixed, name: '<!--rows:' }, returnUrl: `%2FReports%3Fq%3D${fixed}`, currency: fixed, tz: '<!--rows:' });
    const page = decode(await renderParts((body) => layout(ctx, { title: fixed, active: 'Reports', body }), [html`<p id="the-body">${fixed}</p>`]));
    assert.equal(page.split('<p id="the-body">&lt;!--rows:').length, 2);
    assert.ok(page.indexOf('<main') < page.indexOf('id="the-body"') && page.indexOf('id="the-body"') < page.indexOf('</main>'));
    assert.ok(!page.includes('<!--rows:'));
    await assert.rejects(renderParts(() => html`<main></main>`, []), /exactly once/);
    await assert.rejects(renderParts((body) => html`${body}${body}`, []), /exactly once/);
});

test('renderParts: the event loop is free between the parts, and a request given up stops at the next one', async () => {
    let seen = 0;
    function* rows(): Generator<Html> {
        for (;;) {
            seen++;
            yield html`<p></p>`;
        }
    }
    const stop = new AbortController();
    setImmediate(() => setImmediate(() => stop.abort(new Error('given up'))));
    await assert.rejects(renderParts((body) => body, rows(), stop.signal), /given up/);
    assert.ok(seen % 500 === 0 && seen <= 2000, String(seen));
});

test('partsResponse: the parts in order with their length', async () => {
    const app = new Hono();
    app.get('/', async (c) => partsResponse(c, await renderParts((body) => html`<b>${body}</b>`, [html`ä`, html`€`]), { headers: { 'X-A': '1' } }));
    const res = await app.request('/');
    const text = await res.text();
    assert.deepEqual([res.status, res.headers.get('content-type'), res.headers.get('x-a'), text], [200, 'text/html; charset=utf-8', '1', '<b>ä€</b>']);
    assert.equal(Number(res.headers.get('content-length')), Buffer.byteLength(text));
    const head = await app.request('/', { method: 'HEAD' });
    assert.deepEqual([head.status, await head.text(), head.headers.get('content-length')], [200, '', String(Buffer.byteLength(text))]);
});
