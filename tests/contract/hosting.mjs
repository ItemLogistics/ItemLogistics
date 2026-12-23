// The front door (#65 step 12): what the server answers before a route's own code runs, or without one. Paths, methods,
// static files, sign-in, token, limits, addresses behind a proxy, redirects and the routes only the hosting answers. The
// answers are in expected/hosting.json, one record per line, "<start>|<group>/<name>|<identity>"; hosting.sh starts the
// app once per entry of STARTS and sends its cases (lib/hosting-run.mjs); hosting.md has the format.
//
// A case:
//   name        unique within its start and group; as: the identities (default anonymous): those of lib/identities.mjs
//               without the tray, `local` (the key of the local API) or the name of a user of hosting-seed.mjs
//   target      the request target exactly as sent; method, version, host, headers, body, fill, chunked, length, pace,
//               head, waitMs, closeWaitMs, alpn: see rawRequest in lib/raw-http.mjs
//   header, field  the token in the header RequestVerificationToken, or in the form: own, wrong, short, empty, or
//               of-<identity>, that of another sign-in; form, multipart: the form fields and how they are sent
//               (multipart: true, or broken: cut, without its end, or no-boundary)
//   noTokenCookie  a visitor who is not signed in comes without the cookie his token belongs to
//   fresh       a sign-in of its own (the case ends it); ended: the cookies of a sign-in that was ended before
//   cookie      a function of the cookies of the identity: the Cookie header sent instead
//   etag        a function of the ETag and the Last-Modified of the file: headers sent beside headers
//   file        the file under wwwroot asked for: its bytes and its size are compared, not recorded
//   on          80 or tls, the ports of an HTTPS start, or plain-on-tls (no TLS to the TLS port)
//   seen        see seen() in lib/hosting-run.mjs: scheme, host and address the server takes the visitor to have
//   shell       the names in the frame; timed: how long the answer took and, unless it says 'unread', whether the
//               connection was closed
//   apart       sent beside the other cases, as it waits
import { FORWARDED, REDIRECT, SSL } from './lib/hosting-proxy-cases.mjs';
import { INTERNAL } from './lib/hosting-internal-cases.mjs';
import { LIMITS } from './lib/hosting-limit-cases.mjs';
import { FIXTURES as F } from './lib/fixtures.mjs';
import { NAME_USERS } from './lib/hosting-fixtures.mjs';

const BOTH = ['anonymous', 'viewer'];
const get = (name, target, more = {}) => ({ name, target, ...more });

// 1. Paths, on a page (the redirect to the sign-in names the path as the server read it) and on routes with a value
const PATHS = [
    ...Object.entries({
        'as-mapped': '/Reports', 'other-case': '/rEPORTS', 'trailing-slash': '/Reports/', 'two-trailing-slashes': '/Reports//', 'two-slashes': '//Reports',
        'escaped-letter': '/Re%70orts', 'escaped-slash-end': '/Reports%2F', 'escaped-slash-start': '/%2FReports', 'escaped-dots': '/x/%2e%2e/Reports',
        'dots': '/x/../Reports', 'dots-above-root': '/../../Reports', 'escaped-dots-at-root': '/%2E%2E/Reports', 'dot': '/./Reports', 'dot-end': '/Reports/.',
        'dots-end': '/Reports/x/..',
        'half-escaped-dots': '/x/.%2e/Reports', 'three-dots': '/x/.../Reports',
        'backslash-end': '/Reports\\', 'backslash-dots': '/x\\..\\Reports', 'backslash-first': '\\Reports', 'escaped-backslash': '/Reports%5C',
        'broken-escape': '/Reports%', 'broken-escape-letters': '/Reports%ZZ', 'escaped-zero': '/Reports%00', 'escaped-no-utf8': '/Reports%C3%28',
        'escaped-newline': '/Reports%0A',
        'escaped-twice': '/%2552eports', 'raw-byte': '/Reports\xe4', 'escaped-umlaut': '/%C3%A4', 'raw-space': '/Reports x', 'escaped-space': '/Reports%20',
        'plus': '/Reports+', 'semicolon': '/Reports;x=1',
        'empty-query': '/Reports?', 'query': '/Reports?tab=a%20b&x=%C3%A4&y=/z%2F', 'query-raw': '/Reports?a=\xe4"<>\\', 'query-broken': '/Reports?a=%ZZ&b=%',
        'query-twice': '/Reports?a?b', 'fragment': '/Reports#x',
        'alias': '/Reports/Index', 'alias-other-case': '/reports/INDEX/', 'root': '/', 'root-alias': '/index', 'root-query': '/?a=1', 'below-page': '/Reports/Nope',
        'handler': '/Reports?handler=Nope',
        'unknown': '/nope', 'unknown-api': '/api/nope', 'unknown-v1': '/api/v1/nope', 'internal': '/internal/health', 'internal-other-case': '/INTERNAL/Health',
        'internal-session': '/internal/session/check',
        'internal-escaped': '/%69nternal/health', 'internal-dots': '/guide/../internal/health', 'internal-double': '//internal/health',
        'absolute-own-host': 'http://127.0.0.1:5051/Reports?a=1', 'absolute-other-host': 'http://other.example.test/Reports', 'no-slash': 'Reports', 'star': '*',
        'api': '/api/vendors', 'api-other-case': '/API/Vendors/', 'api-double': '/api//vendors',
    }).map(([name, target]) => get(name, target, { as: BOTH })),
    // Opened in the browser (#170)
    ...Object.entries({ 'unknown': '/nope', 'unknown-html': '/nope.html?a=1', 'unknown-file': '/css/nope.css', 'unknown-api': '/api/nope' })
        .map(([name, target]) => get(`${name}-opened`, target, { as: BOTH, headers: [['Accept', 'text/html']] })),
    get('unknown-opened-head', '/nope', { as: BOTH, method: 'HEAD', headers: [['Accept', 'text/html']] }),
    get('unknown-opened-de', '/nope', { as: ['viewer'], headers: [['Accept', 'text/html'], ['Accept-Language', 'de']] }),
    get('unknown-prefetch', '/nope', { as: ['viewer'], headers: [['Accept', 'text/html'], ['Sec-Purpose', 'prefetch']] }),
    get('empty-target', '/', { as: BOTH, head: 'GET  HTTP/1.1\r\nHost: 127.0.0.1:5051\r\n\r\n' }),
    // {id:int}: a 32-bit number
    ...Object.entries({
        'id': `${F.vendor}`, 'id-zeros': `000${F.vendor}`, 'id-plus': `+${F.vendor}`, 'id-minus': '-1', 'id-escaped': '%31', 'id-space': `${F.vendor}%20`,
        'id-max': '2147483647',
        'id-above-max': '2147483648', 'id-min': '-2147483648', 'id-below-min': '-2147483649', 'id-long': '99999999999999999999', 'id-letter': '1x', 'id-comma': '1,0',
        'id-point': '1.0', 'id-hex': '0x1', 'id-empty': '',
        'id-arabic': '%D9%A1', 'id-slash': `${F.vendor}/`, 'id-escaped-slash': `${F.vendor}%2F`,
    }).map(([name, id]) => get(name, `/api/vendors/${id}`, { as: BOTH })),
    // {sku}: one segment, decoded once
    ...Object.entries({
        'value': 'CT-200', 'value-lower': 'ct-200', 'value-escaped': 'CT%2D200', 'value-escaped-twice': 'CT%252D200', 'value-space-end': 'CT-200%20',
        'value-escaped-slash': 'H%2F1', 'value-slash': 'H/1', 'value-slash-escaped-twice': 'H%252F1', 'value-percent': 'H%251', 'value-percent-raw': 'H%1',
        'value-umlaut': '%C3%84-1', 'value-raw-umlaut': '\xc3\x84-1',
        'value-escaped-space': 'H%201', 'value-real-plus': 'H+1', 'value-escaped-plus': 'H%2B1',
        'value-no-utf8': 'CT%C3', 'value-dots': '..', 'value-escaped-dots': '%2e%2e', 'value-three-dots': '...',
    }).map(([name, sku]) => get(name, `/api/v1/consumables/by-sku/${sku}`, { as: ['apikey'] })),
    // Which route wins: a literal part before a value, a value before a catch-all
    ...Object.entries({
        'guide': '/guide/index.html', 'guide-other-case': '/GUIDE/INDEX.html', 'guide-file': '/guide/theme.css', 'guide-prefix': '/guide',
        'guide-dots': '/guide/../Reports', 'guide-double': '/guide//theme.css',
        'guide-escaped-dots': '/guide/%2e%2e/theme.css', 'guide-internal': '/guide/..%2finternal%2fhealth',
        'vendors-search': '/api/vendors/search?q=a', 'docs': '/api/docs', 'docs-slash': '/api/docs/', 'docs-other-case': '/API/Docs',
        'docs-index': '/api/docs/index.html',
        'docs-index-other-case': '/api/docs/INDEX.html', 'docs-script': '/api/docs/swagger-ui-bundle.js', 'docs-style': '/api/docs/swagger-ui.css',
        'docs-start-script': '/api/docs/index.js',
        'docs-unknown': '/api/docs/nope.js', 'docs-openapi': '/api/docs/v1/openapi.json', 'docs-below': '/api/docs/v1', 'docs-prefix': '/api/docsx',
    }).map(([name, target]) => get(name, target, { as: BOTH })),
];

// 2. Methods: a method a route does not take. The routes of a target are named, so that no case books anything.
const TARGETS = [
    ['page', '/Reports', ['GET']], ['page-with-form', '/Account', ['GET', 'POST']], ['login', '/Auth/Login', ['GET', 'POST']], ['logout', '/Auth/Logout', ['POST']],
    ['read', '/api/vendors/search', ['GET']], ['read-and-write', '/api/vendors', ['GET', 'POST']], ['write', '/api/vendors/quick-create', ['POST']],
    ['writers-only', '/api/forecast', ['GET']],
    ['v1', '/api/v1/consumables', ['GET']], ['v1-write', '/api/v1/consumables/1/consume', ['POST']], ['local', '/api/local/status', ['GET']],
    ['health', '/health', ['GET']], ['error', '/Error', ['GET']], ['docs', '/api/docs/index.html', ['GET']], ['openapi', '/api/docs/v1/openapi.json', ['GET']],
    ['manifest', '/manifest.webmanifest', ['GET']],
    ['guide', '/guide/theme.css', ['GET']], ['file', '/css/site.css', ['GET']], ['unknown', '/nope', []], ['unknown-api', '/api/nope', []],
    ['internal', '/internal/health', []],
    ['bad-id', '/api/vendors/x', []],
];
const SAFE = ['HEAD', 'OPTIONS'];
const METHODS = TARGETS.flatMap(([name, target, taken]) => ['GET', ...SAFE, 'POST', 'PUT', 'DELETE'].filter(m => !taken.includes(m) && !(m === 'GET' && !taken.length))
    .flatMap(method => {
        const c = { name: `${name}-${method.toLowerCase()}`, target, method, as: BOTH };
        return method === 'GET' || SAFE.includes(method) ? [c] : [c, { ...c, name: `${c.name}-token`, header: 'own' }];
    })).concat([
    { name: 'page-patch', target: '/Reports', method: 'PATCH', as: BOTH }, { name: 'page-made-up', target: '/Reports', method: 'BOOK', as: BOTH },
    { name: 'page-lower-case', target: '/Offline', method: 'get' }, { name: 'page-trace', target: '/Reports', method: 'TRACE' },
    { name: 'read-patch-token', target: '/api/vendors/search', method: 'PATCH', header: 'own', as: BOTH },
    { name: 'connect', target: '/Reports', method: 'CONNECT' }, { name: 'star-options', target: '*', method: 'OPTIONS' },
]);
// Before the first account every one of them, not signed in
const SETUP_METHODS = METHODS.map(({ as, ...c }) => c);

// 3. Static files: one of each kind, then the ways to ask for one
const kinds = files => {
    const byKind = new Map();
    for (const path of files) byKind.set(path.match(/\.([^./]+)$/)?.[1] ?? 'none', path);
    return [...byKind].sort(([a], [b]) => (a < b ? -1 : 1));
};
const CSS = { target: '/css/site.css', file: 'css/site.css' };
const range = (name, value, more = {}) => ({ ...CSS, name, headers: [['Range', value]], ...more });
const FUTURE = 'Fri, 01 Jan 2099 00:00:00 GMT', PAST = 'Thu, 01 Jan 2015 00:00:00 GMT';
const staticCases = files => [
    ...kinds(files).flatMap(([kind, file]) => [
        { name: `kind-${kind}`, target: `/${file}`, file }, { name: `kind-${kind}-head`, target: `/${file}`, file, method: 'HEAD' },
    ]),
    { name: 'service-worker', target: '/sw.js', file: 'sw.js' },
    { ...CSS, name: 'signed-in', as: ['admin'] }, { ...CSS, name: 'version', target: '/css/site.css?v=abc' },
    ...Object.entries({
        'folder': '/css', 'folder-slash': '/css/', 'root-file-folder': '/lib/', 'unknown': '/css/nope.css', 'other-case-file': '/css/SITE.css',
        'other-case-folder': '/CSS/site.css', 'trailing-slash': '/css/site.css/',
        'escaped-slash': '/css%2Fsite.css', 'escaped-letter': '/css/sit%65.css', 'dots': '/js/../css/site.css', 'escaped-dots': '/js/%2e%2e/css/site.css',
        'escaped-dots-slash': '/js/..%2Fcss/site.css', 'above-root': '/../appsettings.json',
        'above-root-escaped': '/css/..%2F..%2Fappsettings.json', 'above-root-backslash': '/css/..%5C..%5Cappsettings.json', 'two-slashes': '/css//site.css',
        'two-slashes-first': '//css/site.css', 'backslash': '/css\\site.css',
        'escaped-backslash': '/css%5Csite.css', 'broken-escape': '/css/site.css%', 'escaped-zero': '/css/site.css%00', 'escaped-space': '/css/site.css%20',
        'below-file': '/css/site.css/x', 'settings-file': '/appsettings.json',
    }).map(([name, target]) => ({ name: `path-${name}`, target, file: CSS.file })),
    { ...CSS, name: 'none-match', etag: e => [['If-None-Match', e]] }, { ...CSS, name: 'none-match-weak', etag: e => [['If-None-Match', `W/${e}`]] },
    { ...CSS, name: 'none-match-list', etag: e => [['If-None-Match', `"x", ${e}`]] },
    { ...CSS, name: 'none-match-star', headers: [['If-None-Match', '*']] }, { ...CSS, name: 'none-match-other', headers: [['If-None-Match', '"x"']] },
    { ...CSS, name: 'none-match-bare', headers: [['If-None-Match', 'x']] }, { ...CSS, name: 'none-match-head', method: 'HEAD', etag: e => [['If-None-Match', e]] },
    { ...CSS, name: 'none-match-other-not-modified', headers: [['If-None-Match', '"x"'], ['If-Modified-Since', FUTURE]] },
    { ...CSS, name: 'modified-since', etag: (e, date) => [['If-Modified-Since', date]] },
    { ...CSS, name: 'modified-since-past', headers: [['If-Modified-Since', PAST]] }, { ...CSS, name: 'modified-since-future', headers: [['If-Modified-Since', FUTURE]] },
    { ...CSS, name: 'modified-since-rubbish', headers: [['If-Modified-Since', 'yesterday']] },
    { ...CSS, name: 'match', etag: e => [['If-Match', e]] }, { ...CSS, name: 'match-other', headers: [['If-Match', '"x"']] },
    { ...CSS, name: 'match-star', headers: [['If-Match', '*']] },
    { ...CSS, name: 'unmodified-since-past', headers: [['If-Unmodified-Since', PAST]] },
    { ...CSS, name: 'unmodified-since', etag: (e, date) => [['If-Unmodified-Since', date]] },
    range('range', 'bytes=0-9'), range('range-middle', 'bytes=10-19'), range('range-open', 'bytes=100-'), range('range-last', 'bytes=-5'),
    range('range-one-byte', 'bytes=0-0'),
    range('range-two', 'bytes=0-9,20-29'), range('range-past-end', 'bytes=99999999-'), range('range-end-past-end', 'bytes=0-99999999'),
    range('range-last-too-long', 'bytes=-99999999'), range('range-last-none', 'bytes=-0'),
    range('range-turned', 'bytes=9-0'), range('range-other-unit', 'items=0-9'), range('range-rubbish', 'bytes=x'), range('range-head', 'bytes=0-9', { method: 'HEAD' }),
    { ...CSS, name: 'range-if-same', etag: e => [['Range', 'bytes=0-9'], ['If-Range', e]] },
    range('range-if-other', 'bytes=0-9', { headers: [['Range', 'bytes=0-9'], ['If-Range', '"x"']] }),
    { ...CSS, name: 'range-if-date', etag: (e, date) => [['Range', 'bytes=0-9'], ['If-Range', date]] },
    { ...CSS, name: 'range-none-match', etag: e => [['Range', 'bytes=0-9'], ['If-None-Match', e]] },
];

// 4. Sign-in
const session = value => own => own.replace(/inv_session=[^;]*/, `inv_session=${value}`);
const only = value => () => value;
const EVERY = ['anonymous', 'viewer', 'staff', 'manager', 'admin'];
const SIGN_IN = [
    get('page', '/Account?tab=a%20b&x=%C3%A4', { as: ['anonymous', 'viewer', 'admin'] }), get('page-of-some-roles', '/Reports?a=1', { as: EVERY }),
    get('page-alias', '/reports/index?a=1', { as: ['anonymous', 'staff'] }),
    get('page-open', '/Public', { as: BOTH }), get('api', '/api/vendors/search?q=x', { as: BOTH }), get('api-of-some-roles', '/api/forecast?a=1', { as: EVERY }),
    get('api-of-admins', '/api/apikeys', { as: EVERY }),
    get('api-other-case', '/API/forecast', { as: ['anonymous', 'viewer'] }), get('guide', '/guide/index.html?a=1', { as: ['anonymous'] }),
    get('guide-file', '/guide/theme.css', { as: ['anonymous'] }),
    get('v1-without-key', '/api/v1/consumables', { as: ['viewer'] }),
    ...['/Account?a=1', '/api/vendors/search', '/Offline'].flatMap((target, i) => {
        const where = ['page', 'api', 'open'][i];
        return [
            get(`${where}-ended`, target, { as: ['viewer'], ended: true }),
            ...Object.entries({
                'unknown': session('A'.repeat(43)), 'short': session('A'.repeat(42)), 'long': session('A'.repeat(44)), 'other-letters': session(`${'A'.repeat(42)}!`),
                'empty': session(''),
                'quoted': own => own.replace(/inv_session=([^;]*)/, 'inv_session="$1"'), 'other-case': own => own.replace('inv_session', 'INV_SESSION'),
                'twice-first-good': own => `${own}; inv_session=${'A'.repeat(43)}`, 'twice-last-good': own => `inv_session=${'A'.repeat(43)}; ${own}`,
                'spaces': own => `a=b ;  ${own} ; c`,
                'old-name': only('.AspNetCore.Cookies=CfDJ8rubbish'), 'old-name-beside': own => `${own}; .AspNetCore.Cookies=CfDJ8rubbish`,
            }).map(([name, cookie]) => get(`${where}-cookie-${name}`, target, { as: ['viewer'], cookie })),
        ];
    }),
    ...Object.entries({
        'none': [], 'accept-de': [['Accept-Language', 'de']], 'accept-region': [['Accept-Language', 'de-AT']], 'accept-other': [['Accept-Language', 'fr']],
        'accept-second': [['Accept-Language', 'fr, de;q=0.5']],
        'accept-weights': [['Accept-Language', 'en;q=0.4, de;q=0.9']], 'accept-star': [['Accept-Language', '*']],
        'accept-fourth': [['Accept-Language', 'fr, es, it, de']], 'accept-upper': [['Accept-Language', 'DE']], 'accept-rubbish': [['Accept-Language', ';;q=x']],
        'cookie-de': [['Cookie', '.AspNetCore.Culture=c%3Dde%7Cuic%3Dde']],
        'cookie-beats': [['Cookie', '.AspNetCore.Culture=c%3Den%7Cuic%3Den'], ['Accept-Language', 'de']],
        'cookie-plain': [['Cookie', '.AspNetCore.Culture=c=de|uic=de']], 'cookie-one-half': [['Cookie', '.AspNetCore.Culture=c%3Dde']],
        'cookie-ui-half': [['Cookie', '.AspNetCore.Culture=uic%3Dde']],
        'cookie-other': [['Cookie', '.AspNetCore.Culture=c%3Dfr%7Cuic%3Dfr'], ['Accept-Language', 'de']],
        'cookie-rubbish': [['Cookie', '.AspNetCore.Culture=de'], ['Accept-Language', 'de']],
        'cookie-region': [['Cookie', '.AspNetCore.Culture=c%3Dde-CH%7Cuic%3Dde-CH']],
        'query': [],
    }).map(([name, headers]) => get(`language-${name}`, name === 'query' ? '/Auth/Login?culture=de&ui-culture=de' : '/Auth/Login', { headers })),
    // An API route answers in the visitor's language, the Public API in English
    get('language-api', '/api/vendors', { method: 'POST', header: 'own', body: '{}', headers: [['Content-Type', 'application/json'], ['Accept-Language', 'de']], as: ['admin'] }),
    get('language-v1', '/api/v1/consumables', { headers: [['Accept-Language', 'de']] }),
    get('headers-of-the-app', '/api/forecast', { as: BOTH, headers: [['X-Internal-Roles', 'Admin'], ['X-Internal-User', 'eyJpZCI6MX0'],
        ['X-Internal-Key', 'x'], ['X-Internal-Culture', 'de'], ['X-Internal-Shell', 'e30']] }),
    ...INTERNAL,
];

// 5. Token. The routes refuse what they get: an empty vendor, a client nobody has, a sign-out of nobody
const JSON_BODY = { method: 'POST', body: '{}', headers: [['Content-Type', 'application/json']] };
const LOGOUT = { target: '/Auth/Logout', method: 'POST', form: { returnUrl: '/Offline' } };
const VENDOR = { target: '/api/vendors', ...JSON_BODY };
const MOVE = { target: '/api/scan/move', ...JSON_BODY };
const TOKEN = [
    { ...VENDOR, name: 'api-missing', as: EVERY }, { ...VENDOR, name: 'api-header', header: 'own', as: EVERY },
    { ...VENDOR, name: 'api-wrong', header: 'wrong', as: ['anonymous', 'admin'] },
    { ...VENDOR, name: 'api-short', header: 'short', as: ['admin'] }, { ...VENDOR, name: 'api-empty', header: 'empty', as: ['admin'] },
    { ...VENDOR, name: 'api-of-another-sign-in', header: 'of-viewer', as: ['admin'] },
    { ...VENDOR, name: 'api-of-nobody', header: 'of-anonymous', as: ['admin'] }, { ...VENDOR, name: 'api-two-headers', header: ['own', 'own'], as: ['admin'] },
    { target: '/api/vendors', method: 'POST', form: { name: '' }, name: 'api-field', field: 'own', as: ['admin'] },
    { target: '/api/vendors', method: 'POST', form: { name: '' }, name: 'api-field-multipart', multipart: true, field: 'own', as: ['admin'] },
    { target: '/api/vendors', method: 'POST', form: { name: '' }, name: 'api-field-wrong', field: 'wrong', as: ['admin'] },
    { target: '/api/clients/999', method: 'DELETE', name: 'delete-missing', as: ['admin'] },
    { target: '/api/clients/999', method: 'DELETE', header: 'own', name: 'delete-header', as: ['admin'] },
    { target: '/api/clients/999?__RequestVerificationToken=x', method: 'DELETE', name: 'delete-query', as: ['admin'] },
    { ...LOGOUT, name: 'logout-missing', as: BOTH }, { ...LOGOUT, name: 'logout-field', field: 'own' },
    { ...LOGOUT, name: 'logout-field-multipart', multipart: true, field: 'own' }, { ...LOGOUT, name: 'logout-field-wrong', field: 'wrong' },
    { ...LOGOUT, name: 'logout-header', header: 'own' }, { ...LOGOUT, name: 'logout-header-good-field-wrong', header: 'own', field: 'wrong' },
    { ...LOGOUT, name: 'logout-header-wrong-field-good', header: 'wrong', field: 'own' },
    { ...LOGOUT, name: 'logout-header-empty-field-good', header: 'empty', field: 'own' },
    { ...LOGOUT, name: 'logout-token-without-cookie', header: 'own', noTokenCookie: true },
    { ...LOGOUT, name: 'logout-long-form', field: 'own', formPad: `&x=${'y'.repeat(40_000)}` },
    // Forms that cannot be read
    ...['cut', 'no-boundary'].flatMap(multipart => [
        { ...LOGOUT, name: `logout-form-${multipart}`, multipart, field: 'own' }, { ...LOGOUT, name: `logout-form-${multipart}-header`, multipart, header: 'own' },
        { name: `login-form-${multipart}-header`, target: '/Auth/Login', method: 'POST', form: { username: '', password: '' }, multipart, header: 'own' },
    ]),
    { ...LOGOUT, name: 'logout-form-many-fields', field: 'own', formPad: '&a=1'.repeat(1024) },
    { ...LOGOUT, name: 'logout-form-many-fields-header', header: 'own', formPad: '&a=1'.repeat(1024) },
    { name: 'logout-no-body', target: '/Auth/Logout', method: 'POST', header: 'own' }, { name: 'logout-no-body-missing', target: '/Auth/Logout', method: 'POST' },
    { ...LOGOUT, name: 'logout-signed-in', field: 'own', as: ['viewer'], fresh: true },
    { name: 'login-missing', target: '/Auth/Login', method: 'POST', form: { username: '', password: '' }, as: BOTH },
    { name: 'login-field', target: '/Auth/Login', method: 'POST', form: { username: '', password: '' }, field: 'own', as: BOTH },
    { name: 'v1-missing', target: '/api/v1/consumables/1/consume', ...JSON_BODY, as: ['anonymous', 'viewer', 'apikey'] },
    { name: 'v1-wrong', target: '/api/v1/consumables/1/consume', ...JSON_BODY, header: 'wrong', as: ['apikey'] },
    { ...MOVE, name: 'move-missing', as: EVERY }, { ...MOVE, name: 'move-header', header: 'own', as: ['anonymous', 'viewer', 'staff'] },
    { ...MOVE, name: 'move-wrong', header: 'wrong', as: ['viewer', 'staff'] },
    { name: 'page-form-missing', target: '/Account', method: 'POST', form: { a: '1' }, as: BOTH },
    { name: 'ended-api', ...VENDOR, header: 'of-admin', as: ['admin'], ended: true },
];

// 9. The routes only the hosting answers
const START = ['start-quick', 'start-named', 'start-localtunnel', 'start-serveo'];
const HOSTING = [
    ...['/health', '/health?node=1', '/Health/', '/health?node=0', '/Error', '/error?a=1', '/Error/'].flatMap(target => {
        const name = target.slice(1).replace('?', '-').replace('=', '-').replace('/', '-slash').replace(/^([HE])(?=.*slash)/, 'upper-$1').toLowerCase();
        return [get(name, target), get(`${name}-head`, target, { method: 'HEAD' })];
    }),
    get('error-signed-in', '/Error', { as: ['viewer'] }), get('error-de', '/Error', { headers: [['Accept-Language', 'de']] }),
    { name: 'error-post', target: '/Error', method: 'POST', as: BOTH }, { name: 'error-post-token', target: '/Error', method: 'POST', header: 'own', as: BOTH },
    get('acme', '/.well-known/acme-challenge/x'),
];
// What the server does for itself: the restart and the local API. One group, as one pull request brings both (12g)
const LOCAL = [
    { name: 'restart', target: '/api/admin/restart', method: 'POST', header: 'own', as: ['anonymous', 'viewer', 'admin'] },
    { name: 'restart-missing-token', target: '/api/admin/restart', method: 'POST', as: ['viewer', 'admin'] },
    get('status', '/api/local/status', { as: ['anonymous', 'viewer', 'admin', 'local'] }),
    get('status-wrong-key', '/api/local/status', { headers: [['X-Local-Secret', '0'.repeat(64)]] }),
    get('status-short-key', '/api/local/status', { headers: [['X-Local-Secret', 'x']] }),
    get('status-empty-key', '/api/local/status', { headers: [['X-Local-Secret', '']] }),
    get('status-two-keys', '/api/local/status', { as: ['local'], headers: [['X-Local-Secret', '0'.repeat(64)]] }),
    get('status-other-case', '/API/Local/Status/', { as: ['anonymous', 'local'] }),
];
const TUNNEL = [
    get('status', '/api/tunnel/status', { as: ['anonymous', 'viewer', 'manager', 'admin'] }),
    // Tunnels are switched off (hosting-seed.mjs), so none starts
    ...START.flatMap(name => [
        { name, target: `/api/tunnel/${name}`, ...JSON_BODY, header: 'own', as: ['anonymous', 'viewer', 'admin'] },
        { name: `${name}-missing-token`, target: `/api/tunnel/${name}`, ...JSON_BODY, as: ['viewer', 'admin'] },
    ]),
    { name: 'start-named-no-body', target: '/api/tunnel/start-named', method: 'POST', header: 'own', as: ['admin'] },
    { name: 'start-named-de', target: '/api/tunnel/start-named', method: 'POST', header: 'own', headers: [['Accept-Language', 'de']], as: ['admin'] },
];

// 10. The names in the frame
const SHELL = NAME_USERS.flatMap(({ username }) => [
    { name: 'names', target: '/Account', as: [username], shell: true },
    { name: 'names-de', target: '/Account', as: [username], shell: true, headers: [['Accept-Language', 'de']] },
]);

// Before the first account: what the redirect to the setup leaves alone, and what comes before it
const SETUP = [
    ...Object.entries({
        'root': '/', 'page': '/Reports?a=1', 'page-open': '/Public', 'login': '/Auth/Login', 'setup': '/Auth/Setup', 'setup-other-case': '/auth/setup/',
        'setup-below': '/Auth/SetupX', 'api': '/api/vendors', 'v1': '/api/v1/consumables',
        'health': '/health', 'health-node': '/health?node=1', 'health-slash': '/health/', 'error': '/Error', 'offline': '/Offline', 'offline-slash': '/Offline/',
        'offline-other-case': '/offline', 'manifest': '/manifest.webmanifest', 'terminal-manifest': '/terminal.webmanifest',
        'i18n': '/i18n/xx.js', 'language': '/language/de?returnUrl=/x', 'guide': '/guide/theme.css', 'docs': '/api/docs', 'docs-index': '/api/docs/index.html',
        'openapi': '/api/docs/v1/openapi.json', 'local': '/api/local/status', 'tunnel': '/api/tunnel/status',
        'unknown': '/nope', 'unknown-api': '/api/nope', 'unknown-css': '/css/nope.css', 'unknown-css-prefix': '/cssx', 'unknown-js': '/js/nope.js',
        'unknown-lib': '/library', 'unknown-ico': '/a/b.ico', 'unknown-ico-upper': '/a.ICO', 'internal': '/internal/health', 'acme': '/.well-known/acme-challenge/x',
    }).map(([name, target]) => get(name, target)),
    { ...CSS, name: 'file' }, { name: 'local-key', target: '/api/local/status', as: ['local'] },
    get('page-session-unknown', '/Reports', { cookie: only(`inv_session=${'A'.repeat(43)}`) }),
    get('open-session-unknown', '/Public', { cookie: only(`inv_session=${'A'.repeat(43)}`) }),
    ...Object.entries({ 'api': '/api/vendors', 'logout': '/Auth/Logout', 'login': '/Auth/Login', 'v1': '/api/v1/consumables/1/consume',
        'move': '/api/scan/move', 'unknown': '/nope', 'health': '/health' })
        .flatMap(([name, target]) => [{ name: `post-${name}`, target, method: 'POST' }, { name: `post-${name}-token`, target, method: 'POST', header: 'own' }]),
];

const group = (name, cases) => cases.map(c => ({ ...c, group: name }));
// The starts of the app, in order, and what each is asked. files: the names of the static files (lib/hosting-run.mjs)
export const startCases = files => ({
    setup: [...group('setup', SETUP), ...group('setup-methods', SETUP_METHODS)],
    plain: [...group('paths', PATHS), ...group('methods', METHODS), ...group('static', staticCases(files)), ...group('sign-in', SIGN_IN), ...group('token', TOKEN),
        ...group('limits', LIMITS), ...group('hosting', HOSTING), ...group('local', LOCAL), ...group('tunnel', TUNNEL), ...group('shell', SHELL), ...group('forwarded', FORWARDED.plain)],
    'proxy-listed': group('forwarded', FORWARDED.all),
    'proxy-not-listed': group('forwarded', FORWARDED.few),
    'proxy-list-of-rubbish': group('forwarded', FORWARDED.few),
    'proxy-no-list-redirect': [...group('forwarded', FORWARDED.secure), ...group('redirects', REDIRECT)],
    'https-443': [...group('https', SSL.all), ...group('forwarded', FORWARDED.plain)],
    'https-8443': group('https', SSL.port),
});
export const STARTS = Object.keys(startCases([]));

// runsOf(start, files): the cases of a start, one per identity, each with its key
export const runsOf = (start, files) => startCases(files)[start].flatMap(c => (c.as ?? ['anonymous']).map(identity =>
    ({ ...c, identity, key: `${start}|${c.group}/${c.name}|${identity}` })));

// Groups that stand for a part of the front a pull request brings by itself. "static" is also every other case that a
// static file or the page of the API answers.
const API_PAGE = /^\/api\/docs(?!\/v1\/openapi\.json)(\/|$)/i;
const isStatic = c => c.group === 'static' || c.file !== undefined || API_PAGE.test(c.target ?? '')
    || (c.target === CSS.target && c.method === 'HEAD');

// selection(env, files): what HOSTING_STARTS and HOSTING_SKIP (names with commas between, none: all starts, no group left
// out) choose: { starts, runs(start) }. A name that does not exist, or a named start with nothing left, is an error, so
// that a wrong name does not look like a passed run.
export function selection({ HOSTING_STARTS, HOSTING_SKIP }, files = []) {
    const names = (text, known, variable) => {
        const list = text ? text.split(',') : [];
        for (const name of list) if (!known.includes(name)) throw new Error(`${variable}: no "${name}", only ${known.join(', ')}`);
        return list;
    };
    const named = names(HOSTING_STARTS, STARTS, 'HOSTING_STARTS');
    const skip = names(HOSTING_SKIP, [...new Set(Object.values(startCases([])).flat().map(c => c.group))], 'HOSTING_SKIP');
    const runs = start => runsOf(start, files).filter(c => !skip.includes(c.group) && !(skip.includes('static') && isStatic(c)));
    for (const start of named) if (!runs(start).length) throw new Error(`HOSTING_SKIP leaves nothing of the start ${start}`);
    return { starts: named.length ? named : STARTS, runs };
}
