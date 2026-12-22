// The match of a path (src/front/match.ts, #65 step 12): what the .NET server answered to these paths and methods is in
// the front door records of the contract test; the cases of NodeHostRulesTests.cs stand here too.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canonicalPath, decodeOnce, matcher, readTarget, shownPath, type Match } from '../src/front/match.ts';
import { FORWARDED } from '../src/routes/forwarded.ts';
import { HOSTING, type Hosting } from '../src/routes/hosting.ts';

const match = matcher([...FORWARDED, ...HOSTING]);
const route = (method: Hosting['method'], pattern: string, more: Partial<Hosting> = {}): Hosting => ({ method, pattern, roles: null, ...more });
const show = (m: Match): string => (m.kind === 'route' ? `${m.entry.pattern} > ${m.path}` : m.kind === 'method' ? `405 ${m.allow}` : '404');

/** The whole way of a request target: "400", or what the match gives. */
function ask(target: string, method = 'GET', using = match, host = 'inventar.example.test'): string {
    const read = readTarget(method, target, host);
    return read instanceof Response ? `${read.status}` : show(using(method, read.path));
}

test('every entry of both tables is matched by its own pattern and by its aliases', () => {
    const fill = (pattern: string): string => pattern.replace(/\{\*\*\w+\}/, 'a/b.css').replace(/\{\w+:int\}/g, '7').replace(/\{\w+\}/g, 'Ab-1');
    for (const entry of [...FORWARDED, ...HOSTING]) {
        for (const pattern of [entry.pattern, ...entry.aliases ?? []]) {
            for (const path of [fill(pattern), fill(pattern).toUpperCase(), `${fill(pattern)}${pattern === '/' ? '' : '/'}`]) {
                const found = match(entry.method, path);
                assert.ok(found.kind === 'route', `${entry.method} ${path}`);
                assert.equal(found.entry, entry, `${entry.method} ${path}`);
                if (path === fill(pattern)) assert.equal(found.path, fill(entry.pattern));
            }
        }
    }
});

test('paths as the .NET server read them', () => {
    const reports = '/Reports > /Reports';
    for (const target of ['/Reports', '/rEPORTS', '/Reports/', '/Re%70orts', '/x/%2e%2e/Reports', '/x/../Reports', '/../../Reports', '/%2E%2E/Reports', '/./Reports',
        '/Reports/.', '/Reports/x/..', '/x/.%2e/Reports', '/Reports?', '/Reports?tab=a%20b&y=/z%2F', '/Reports?a=%ZZ&b=%', '/Reports?a?b', '/Reports/Index', '/reports/INDEX/',
        '/guide/../Reports', 'http://inventar.example.test/Reports?a=1', 'http://inventar.example.test:80/Reports'])
        assert.equal(ask(target), reports, target);
    for (const target of ['/Reports//', '//Reports', '/Reports%2F', '/%2FReports', '/x/.../Reports', '/Reports\\', '/x\\..\\Reports', '/Reports%5C', '/Reports%', '/Reports%ZZ',
        '/Reports%C3%28', '/Reports%0A', '/%2552eports', '/%C3%A4', '/Reports%20', '/Reports+', '/Reports;x=1', '/Reports/Nope', '/nope', '/api/nope', '/api/v1/nope', '/api//vendors',
        '/internal/health', '/INTERNAL/Health', '/%69nternal/health', '/guide/../internal/health', '//internal/health', '/internal/session/check', '/Report%C5%BF'])
        assert.equal(ask(target), '404', target);
    for (const target of ['\\Reports', '/Reports%00', '/Reports\xe4', '/Reports x', '/Reports?a=\xe4', '/Reports#x', '/Reports?a#x', '', 'ftp://inventar.example.test/Reports',
        'http://other.example.test/Reports', 'http:///Reports', 'http://a@inventar.example.test/Reports'])
        assert.equal(ask(target), '400', target);
    assert.equal(ask('/'), '/ > /');
    assert.equal(ask('/index'), '/ > /');
    assert.equal(ask('http://inventar.example.test'), '/ > /');
    assert.equal(ask('/API/Vendors/'), '/api/vendors > /api/vendors');
});

test('the path without its dot segments, as redirects and files see it', () => {
    for (const [target, path] of [['/Reports/x/..', '/Reports/'], ['/css/site.css/.', '/css/site.css/'], ['/css/site.css/%2E', '/css/site.css/'], ['/a/./b/../c', '/a/c'], ['/..', '/'], ['/.', '/'],
        ['/a//../b', '/a/b'], ['/a/', '/a/'], ['/a%2F..', '/a%2F..'], ['/%41/.%2e/B%20?x=/../y', '/B%20'], ['*', null]] as const) {
        const read = readTarget('GET', target, 'x');
        assert.equal(read instanceof Response ? null : read.path, path, target);
    }
});

test('{x:int} is a 32-bit number', () => {
    for (const [id, path] of [['1', '1'], ['0001', '0001'], ['+1', '%2B1'], ['-1', '-1'], ['%31', '1'], ['1%20', '1%20'], ['2147483647', '2147483647'], ['-2147483648', '-2147483648'], ['1/', '1']])
        assert.equal(ask(`/api/vendors/${id}`), `/api/vendors/{id:int} > /api/vendors/${path}`, id);
    for (const id of ['2147483648', '-2147483649', '99999999999999999999', '1x', '1,0', '1.0', '0x1', '%D9%A1', '1%2F', '1/x'])
        assert.equal(ask(`/api/vendors/${id}`), '404', id);
    assert.equal(ask('/api/vendors/'), '/api/vendors > /api/vendors');
});

test('a value is decoded once and escaped again, %2F stays', () => {
    const sku = '/api/v1/consumables/by-sku/';
    for (const [value, path] of [['CT-200', 'CT-200'], ['CT%2D200', 'CT-200'], ['CT%252D200', 'CT%252D200'], ['H%2F1', 'H%252F1'], ['H%252F1', 'H%252F1'], ['H%251', 'H%251'], ['H%1', 'H%251'],
        ['%C3%84-1', '%C3%84-1'], ['H%201', 'H%201'], ['H+1', 'H%2B1'], ['H%2B1', 'H%2B1'], ['CT%C3', 'CT%25C3'], ['...', '...'], ["a!'()*b", 'a%21%27%28%29%2Ab']])
        assert.equal(ask(sku + value), `${sku}{sku} > ${sku}${path}`, value);
    assert.equal(ask(`${sku}H/1`), '404');
    assert.equal(ask(`${sku}\xc3\x84-1`), '400');
    // Dot segments go before the match
    for (const value of ['..', '%2e%2e']) assert.equal(ask(sku + value), '/api/v1/consumables > /api/v1/consumables');
    assert.equal(ask('/i18n/DE.JS'), '/i18n/{code}.js > /i18n/DE.js');
    assert.equal(ask('/i18n/.js'), '404');
    assert.equal(ask('/i18n/de'), '404');
});

test('a broken escape and one that is no UTF-8 stay as they are', () => {
    for (const [raw, text] of [['%', '%'], ['%4', '%4'], ['%zz%41', '%zzA'], ['%C3%A4%c3%28', '\u00e4%c3('], ['%F0%9F%98%80', '\u{1f600}'], ['%ED%A0%80', '%ED%A0%80'], ['%C0%AF', '%C0%AF'],
        ['%F4%90%80%80', '%F4%90%80%80'], ['%E2%82', '%E2%82'], ['%EF%BB%BFa', '\ufeffa'], ['%2f%2F', '%2f%2F'], ['%2541', '%41']] as const)
        assert.equal(decodeOnce(raw), text, raw);
});

test('which entry wins: a literal, then a value, then a catch-all, in both tables', () => {
    assert.equal(ask('/GUIDE/INDEX.html'), '/guide/index.html > /guide/index.html');
    assert.equal(ask('/guide'), '/guide/{**path} > /guide/');
    assert.equal(ask('/guide//theme.css'), '/guide/{**path} > /guide//theme.css');
    assert.equal(ask('/guide/favicon.svg/'), '/guide/{**path} > /guide/favicon.svg/');
    assert.equal(ask('/guide/..%2finternal%2fhealth'), '/guide/{**path} > /guide/..%252finternal%252fhealth');
    assert.equal(ask('/guide/%2e%2e/theme.css'), '404');
    assert.equal(ask('/api/vendors/search?q=a'), '/api/vendors/search > /api/vendors/search');
    assert.equal(ask('/api/docs/v1/openapi.json'), '/api/docs/v1/openapi.json > /api/docs/v1/openapi.json');
    assert.equal(ask('/API/Docs'), '/api/docs > /api/docs');
    assert.equal(ask('/api/docs/v1'), '/api/docs/{**file} > /api/docs/v1');
    assert.equal(ask('/api/docsx'), '404');
    const own = matcher([route('GET', '/guide/{**path}'), route('GET', '/guide/{name}'), route('GET', '/guide/{id:int}'), route('GET', '/guide/{code}.js'), route('GET', '/guide/x')]);
    for (const [path, pattern] of [['x', 'x'], ['a.js', '{code}.js'], ['7', '{id:int}'], ['a', '{name}'], ['a/b', '{**path}']]) assert.match(ask(`/guide/${path}`, 'GET', own), new RegExp(`^/guide/${RegExp.escape(pattern!)} > `), path);
});

test('another method: 405 with the methods of the path, sorted', () => {
    for (const [method, target, answer] of [
        ['OPTIONS', '/Reports', '405 GET, HEAD'], ['TRACE', '/Reports', '405 GET, HEAD'], ['POST', '/Reports', '405 GET, HEAD'], ['PATCH', '/Reports/Index', '405 GET, HEAD'],
        ['DELETE', '/Account', '405 GET, HEAD, POST'], ['GET', '/Auth/Logout', '405 POST'], ['HEAD', '/api/vendors/search', '405 GET'], ['PUT', '/api/vendors', '405 GET, POST'],
        ['DELETE', '/api/v1/consumables', '405 GET'], ['POST', '/api/local/status', '405 GET'], ['HEAD', '/health', '405 GET'], ['HEAD', '/api/docs/v1/openapi.json', '405 GET'],
        ['HEAD', '/guide/theme.css', '405 GET'], ['HEAD', '/manifest.webmanifest', '405 GET'],
        // The shape counts, not whether the value fits, unless a route of that shape takes the method
        ['HEAD', '/api/vendors/x', '405 DELETE, GET, PUT'], ['POST', '/api/vendors/x', '405 DELETE, GET, PUT'], ['PUT', '/api/vendors/x', '404'], ['DELETE', '/api/vendors/x', '404'],
        ['PUT', '/api/vendors/search', '405 GET'], ['PUT', '/i18n/x', '405 GET'],
        ['DELETE', '/nope', '404'], ['POST', '/internal/health', '404'], ['OPTIONS', '*', '405 GET, HEAD']] as const)
        assert.equal(ask(target, method), answer, `${method} ${target}`);
    const star = readTarget('GET', '*', 'x');
    assert.ok(star instanceof Response);
    assert.deepEqual([star.status, star.headers.get('allow'), star.headers.get('connection')], [405, 'OPTIONS', 'close']);
});

test('HEAD for pages and the API page, every method for /Error, no 405 below the API page', () => {
    assert.equal(ask('/reports/index', 'HEAD'), '/Reports > /Reports');
    assert.equal(ask('/Offline', 'get'), '/Offline > /Offline');
    for (const method of ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'DELETE', 'PATCH']) assert.equal(ask('/error', method), '/Error > /Error', method);
    assert.equal(ask('/api/docs/index.html', 'HEAD'), '/api/docs/{**file} > /api/docs/index.html');
    for (const method of ['OPTIONS', 'POST', 'PUT', 'DELETE']) assert.equal(ask('/api/docs/index.html', method), '404', method);
});

test('the canonical path: the pattern as written, each value escaped once', () => {
    const I = '/i18n/{code}.js', L = '/language/{code}', G = '/guide/{**path}';
    for (const [pattern, value, path] of [[I, 'de', '/i18n/de.js'], [I, 'DE', '/i18n/DE.js'], [L, 'a/b', '/language/a%2Fb'], [L, undefined, '/language/'], [L, '\u00e4 +?#', '/language/%C3%A4%20%2B%3F%23'],
        [G, 'fonts/Inter-latin.woff2', '/guide/fonts/Inter-latin.woff2'], [G, undefined, '/guide/'], [G, '..\\x', '/guide/..%5Cx'], [G, '../x/./y', '/guide/%252E%252E/x/%252E/y'],
        [G, 'favicon.svg/', '/guide/favicon.svg/'], [L, 'a%2Fb', '/language/a%252Fb'], [G, 'a%2Fb', '/guide/a%252Fb']] as const) {
        const got = canonicalPath(pattern, value === undefined ? {} : { code: value, path: value });
        assert.equal(got, path);
        assert.equal(new URL(got, 'http://app.internal').pathname, path); // the inner request keeps it
    }
    assert.equal(canonicalPath('/a/{id:int}/test', { id: '5' }), '/a/5/test');
});

test('a path in a link or a redirect', () => {
    for (const [raw, shown] of [['/x%20y/%C3%A4%2Fz', '/x%20y/%C3%A4%2Fz'], ['/Re%70orts', '/Reports'], ['/a%ZZ', '/a%25ZZ'], ['/guide/..%2finternal', '/guide/..%2finternal'], ['/a"<\\b', '/a%22%3C%5Cb'],
        ["/a!$&'()*+,:;=@~b", "/a!$&'()*+,:;=@~b"], ['', '']] as const) assert.equal(shownPath(raw), shown, raw);
});

test('a table that cannot be matched is refused at the start', () => {
    for (const pattern of ['/internal/health', '/Internal/x', '/internal', 'relative', '/a/{code?}', '/a/{*rest}', '/a/{id:long}', '/a/{id:int?}', '/a/{x=1}', '/a/{{x}}', '/a/{**rest}', '/guide/{**rest}',
        '/guide/x/{**path}', '/{**path}', '/Guide/{**path}', '/a/{x}{y}'])
        assert.throws(() => matcher([route('GET', pattern)]), pattern);
    for (const [a, b] of [['/a', '/A'], ['/a/{x}', '/a/{y}'], ['/a/{x:int}/b', '/a/{y:int}/b']] as const) {
        assert.throws(() => matcher([route('GET', a), route('GET', b)]), /two entries for GET/);
        matcher([route('GET', a), route('POST', b)]);
    }
    assert.throws(() => matcher([route('GET', '/a', { page: true }), route('GET', '/b', { page: true, aliases: ['/a'] })]), /two entries/);
    matcher([route('GET', '/a/{x}'), route('GET', '/a/{x:int}')]);
});
