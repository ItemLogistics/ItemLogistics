// The cases of the front door records (hosting.mjs) about sizes, slow senders and requests that are not well formed.
const LIMIT = 30_000_000;
const JSON_TYPE = [['Content-Type', 'application/json']], FORM_TYPE = [['Content-Type', 'application/x-www-form-urlencoded']];
const VENDOR = { method: 'POST', target: '/api/vendors', headers: JSON_TYPE, header: 'own', as: ['admin'] };
const LOGIN = { method: 'POST', target: '/Auth/Login', headers: FORM_TYPE, header: 'own' };
const LOGOUT = { method: 'POST', target: '/Auth/Logout', headers: FORM_TYPE, header: 'own' };
const V1 = { method: 'POST', target: '/api/v1/consumables/1/consume', headers: JSON_TYPE, as: ['anonymous', 'apikey'] };

// A request line, or the header lines, of exactly n bytes with their line ends
const line = n => { const rest = 'GET /nope? HTTP/1.1\r\n'; return { head: `GET /nope?${'a'.repeat(n - rest.length)} HTTP/1.1\r\nHost: x\r\n\r\n` }; };
const headerLines = n => { const rest = 'Host: x\r\nX-Long: \r\n'; return { head: `GET /nope HTTP/1.1\r\nHost: x\r\nX-Long: ${'a'.repeat(n - rest.length)}\r\n\r\n` }; };
const count = n => ({ target: '/nope', headers: Array.from({ length: n - 1 }, (_, i) => [`X-${i}`, '1']) });

// 30,000,000 bytes are taken, one more is not. With a length the size is known before the body, so the body is not sent:
// a server that closes the connection while it is still sent can take its own answer away. Without a length the chunk
// lines count too, so the smaller body stays clear of the limit.
const SIZES = [
    { ...VENDOR, name: 'body-largest', fill: LIMIT }, { ...VENDOR, name: 'body-too-large', length: LIMIT + 1 },
    { ...VENDOR, name: 'body-far-too-large', length: 10 ** 15 },
    { ...VENDOR, name: 'body-no-length', fill: 29_000_000, chunked: true }, { ...VENDOR, name: 'body-no-length-too-large', fill: LIMIT + 1, chunked: true },
    { ...VENDOR, name: 'body-too-large-no-token', header: undefined, length: LIMIT + 1, as: ['anonymous', 'viewer', 'admin'] },
    { ...VENDOR, name: 'body-too-large-wrong-role', length: LIMIT + 1, as: ['viewer'] },
    { ...LOGIN, name: 'login-too-large', length: LIMIT + 1 }, { ...LOGIN, name: 'login-large', fill: 1_000_000 },
    { ...LOGOUT, name: 'logout-too-large', length: LIMIT + 1 },
    { ...LOGOUT, name: 'logout-field-too-large', header: undefined, length: LIMIT + 1 }, { ...V1, name: 'v1-too-large', length: LIMIT + 1 },
    { name: 'unknown-too-large', method: 'POST', target: '/nope', length: LIMIT + 1 }, { name: 'get-too-large', target: '/health', length: LIMIT + 1 },
    { name: 'file-too-large', target: '/css/site.css', file: 'css/site.css', length: LIMIT + 1 },
    { name: 'wrong-method-too-large', method: 'PUT', target: '/Reports', length: LIMIT + 1 },
    { name: 'request-line-longest', ...line(8192) }, { name: 'request-line-too-long', ...line(8193) }, { name: 'headers-largest', ...headerLines(32_768) },
    { name: 'headers-too-large', ...headerLines(32_769) },
    { name: 'headers-most', ...count(100) }, { name: 'headers-too-many', ...count(101) },
];

// Five bytes a second are too slow after 5 s, 400 are enough (240 are asked for). A head that never ends is given up on.
// A request refused before its body is read keeps its connection only when the rest of the body comes within half a second,
// which depends on the moment: such a case is `unread`, and whether its connection was closed is not recorded.
const slow = { body: 'x'.repeat(400), pace: { bytes: 5, everyMs: 1000 }, timed: true, apart: true, closeWaitMs: 2000 };
// These the server closes after its answer, so the wait ends with that
const closes = { closeWaitMs: 30_000 };
const unread = { ...slow, timed: 'unread' };
const SLOW = [
    { ...LOGIN, ...slow, ...closes, name: 'slow-login' }, { ...VENDOR, ...slow, ...closes, name: 'slow-api' }, { ...VENDOR, ...unread, name: 'slow-api-not-signed-in', as: ['anonymous'] },
    { ...VENDOR, ...unread, name: 'slow-api-no-token', header: undefined },
    { ...LOGOUT, ...unread, name: 'slow-logout-field', header: undefined }, { ...LOGOUT, ...slow, ...closes, name: 'slow-logout-header' },
    { ...V1, ...unread, name: 'slow-v1', as: ['anonymous'] }, { ...V1, ...slow, ...closes, name: 'slow-v1', as: ['apikey'] },
    { name: 'slow-unknown', method: 'POST', target: '/nope', ...unread },
    { ...VENDOR, ...slow, name: 'fast-enough-api', body: 'x'.repeat(3200), pace: { bytes: 100, everyMs: 250 } },
    { name: 'slow-head', head: 'GET /nope HTTP/1.1\r\nHost: x\r\n', timed: true, apart: true, ...closes },
    { name: 'slow-first-line', head: 'GET /nope', timed: true, apart: true, ...closes },
];

const raw = (name, head) => ({ name, head, waitMs: 40_000 });
const post = (name, headers) => ({ name, method: 'POST', target: '/nope', headers });
const FORM = [
    { name: 'host-none', host: null, target: '/nope' }, { name: 'host-empty', host: '', target: '/Reports' },
    { name: 'host-twice', target: '/nope', headers: [['Host', 'other.example.test']] },
    ...Object.entries({ 'space': 'a b', 'path': 'a/b', 'user': 'a@b', 'port-letters': 'a:x', 'port-large': 'a:99999', 'umlaut': 'ä.example.test',
        'ipv6': '[::1]:81', 'ipv6-bare': '::1', 'underscore': 'a_b', 'markup': '<b>', 'two': 'a, b', 'comma': 'a,b' })
        .map(([name, host]) => ({ name: `host-${name}`, host, target: '/Reports' })),
    { name: 'version-1-0', version: 'HTTP/1.0', target: '/Reports' }, { name: 'version-1-0-no-host', version: 'HTTP/1.0', target: '/Reports', host: null },
    { name: 'version-1-2', version: 'HTTP/1.2', target: '/nope' }, { name: 'version-2-0', version: 'HTTP/2.0', target: '/nope' },
    { name: 'version-lower-case', version: 'http/1.1', target: '/nope' }, { name: 'connection-close', target: '/nope', headers: [['Connection', 'close']] },
    { name: 'upgrade', target: '/Reports', headers: [['Connection', 'Upgrade'], ['Upgrade', 'websocket']] },
    raw('no-request', 'hello\r\n\r\n'), raw('header-no-colon', 'GET /nope HTTP/1.1\r\nHost: x\r\nfoo\r\n\r\n'),
    raw('header-space-before-colon', 'GET /nope HTTP/1.1\r\nHost: x\r\nfoo : a\r\n\r\n'),
    raw('header-folded', 'GET /nope HTTP/1.1\r\nHost: x\r\nfoo: a\r\n b\r\n\r\n'), raw('header-no-name', 'GET /nope HTTP/1.1\r\nHost: x\r\n: a\r\n\r\n'),
    raw('header-zero-byte', 'GET /nope HTTP/1.1\r\nHost: x\r\nfoo: a\0b\r\n\r\n'),
    raw('header-latin1', 'GET /nope HTTP/1.1\r\nHost: x\r\nfoo: \xe4\r\n\r\n'), raw('header-bare-cr', 'GET /nope HTTP/1.1\r\nHost: x\r\nfoo: a\rb\r\n\r\n'),
    raw('line-feeds-only', 'GET /nope HTTP/1.1\nHost: x\n\n'), raw('empty-line-first', '\r\nGET /nope HTTP/1.1\r\nHost: x\r\n\r\n'),
    post('length-letters', [['Content-Length', 'x']]), post('length-negative', [['Content-Length', '-1']]), post('length-plus', [['Content-Length', '+1']]),
    post('length-two', [['Content-Length', '1'], ['Content-Length', '2']]), post('length-list', [['Content-Length', '0, 0']]),
    post('length-none', []), post('coding-unknown', [['Transfer-Encoding', 'gzip']]), post('coding-chunked-not-last', [['Transfer-Encoding', 'chunked, gzip']]),
    raw('length-and-coding', 'POST /nope HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n'),
    { ...VENDOR, name: 'chunk-broken', headers: [...JSON_TYPE, ['Transfer-Encoding', 'chunked']], length: null, body: 'zz\r\n{}\r\n0\r\n\r\n' },
    { ...VENDOR, name: 'expect-continue', headers: [...JSON_TYPE, ['Expect', '100-continue']], body: '{}' },
    { ...VENDOR, name: 'expect-other', headers: [...JSON_TYPE, ['Expect', 'x']], body: '{}' },
    { name: 'get-with-body', target: '/api/v1/consumables', body: '{}' },
];
export const LIMITS = [...SIZES, ...SLOW, ...FORM];
