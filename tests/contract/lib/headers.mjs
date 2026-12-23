// The header records (#65 step 3): for the routes that move to the Node server first (the translation files, the
// language switch and the two app manifests), the response headers a browser acts on, recorded from the .NET server
// before Node answers them, so that Node can be compared with them (live/headers.test.mjs, expected/headers.json). The
// contract test itself records only status, content type without charset, Location and the body. Since #65 step 5 also
// two pages whose headers the token check sets: the sign-in page (X-Frame-Options SAMEORIGIN, never cached, the token
// cookie inv_csrf) and the public view, which keeps its own ALLOWALL. Since #65 step 8 also the pages that move to Node
// in step 8, the Inventory page (step 10h) and one that keeps its Razor body (Settings), whose frame Node writes from 8d on; the first-run
// page is recorded by first-admin.mjs (expected/first-run.json), as only a fresh database shows it, and the sign-in and
// forgot pages with mail ready by the write area signin-brake (writes/signin-brake.mjs, keepHeaders in lib/writes.mjs),
// as only there the forgot page shows its form. Since #65 step 8f also the user guide's files (/guide/*), recorded from
// the .NET app before Node served them: the page, one file of each type, a missing name, and the page not signed in.
// Since #65 step 9 also the Reports page and one of its CSV downloads.
//
// Per key `case|identity|lang`: the status; Content-Type (with charset), Cache-Control, Vary, Location (the server's
// own address in it masked, lib/mask.mjs), X-Frame-Options; ETag and Last-Modified as "<etag>"/"<date>" when present;
// every Set-Cookie as "name=value" plus its attributes, lower case and sorted, with the value kept only for the culture
// cookie and Expires masked; the names of all headers except the framing ones (Date, Content-Length, Transfer-Encoding,
// Connection, Keep-Alive), sorted, so a header Node adds or drops shows; and the status of the same request sent again
// with If-None-Match (the ETag, or a made-up one), which shows whether the server answers 304.
//
// tokenRenders checks the token of a page (#65 step 5): masked anew on every render, every one of them accepted.
import { LANGS, expand } from './cases.mjs';
import { afToken, send } from './http.mjs';
import { maskText } from './mask.mjs';

// The culture cookie's value is the language chosen, part of the contract; other cookies carry random values.
const KEPT_VALUES = new Set(['.AspNetCore.Culture']);
const FRAMING = new Set(['date', 'content-length', 'transfer-encoding', 'connection', 'keep-alive']);
const NO_ETAG = '"contract-no-etag"';

const anonymous = ['anonymous'];
const i18n = (name, path) => ({ name, route: '/i18n/{code}.js', path, identities: anonymous, langs: ['en'] });
const language = (name, path, identities = anonymous, langs = ['en']) =>
    ({ name, route: '/language/{code}', path, identities, langs });
const manifest = (name, path) => ({ name, path, identities: ['anonymous', 'viewer', 'admin'], langs: LANGS });
// A file of the user guide, as a viewer; route null for the page's own literal route
const guide = (name, path, route = '/guide/{**path}', identities = ['viewer']) =>
    ({ name, path, ...(route === null ? {} : { route }), identities, langs: ['en'] });
export const HEADER_CASES = [
    i18n('i18n-de', '/i18n/de.js?v=contract'),
    i18n('i18n-en', '/i18n/en.js'),
    i18n('i18n-unknown', '/i18n/xx.js'),
    i18n('i18n-upper-case', '/i18n/DE.js'),
    language('language', '/language/de?returnUrl=%2FInventory%3Ftab%3Dx', ['anonymous', 'admin']),
    language('language-en', '/language/en', anonymous, ['de']),
    language('language-unknown', '/language/xx?returnUrl=%2FReports'),
    language('language-foreign-return', '/language/de?returnUrl=%2F%2Fevil.test'),
    manifest('manifest', '/manifest.webmanifest'),
    manifest('terminal-manifest', '/terminal.webmanifest'),
    { name: 'login-page', path: '/Auth/Login', identities: anonymous, langs: ['en'] },
    { name: 'public-view', path: '/Public', identities: anonymous, langs: ['en'] },
    { name: 'dashboard', path: '/', identities: ['admin'], langs: ['en'] },
    { name: 'inventory', path: '/Inventory', identities: ['admin'], langs: ['en'] },
    { name: 'settings', path: '/Settings', identities: ['admin'], langs: ['en'] },
    { name: 'clients', path: '/Clients', identities: ['admin'], langs: ['en'] },
    { name: 'terminal', path: '/Terminal', identities: ['staff'], langs: ['en'] },
    { name: 'user-guide', path: '/UserGuide', identities: ['viewer'], langs: ['de'] },
    { name: 'account', path: '/Account', identities: ['staff'], langs: ['de'] },
    { name: 'reports', path: '/Reports', identities: ['admin'], langs: ['en'] },
    { name: 'reports-export-checkouts', path: '/Reports?handler=ExportCheckoutsCsv', identities: ['admin'], langs: ['de'] },
    { name: 'error', path: '/Error', identities: ['anonymous', 'admin'], langs: ['en'] },
    { name: 'offline', path: '/Offline', identities: anonymous, langs: ['en'] },
    { name: 'login-signed-in', path: '/Auth/Login', identities: ['admin'], langs: ['en'] },
    { name: 'forgot-password', path: '/Auth/ForgotPassword', identities: anonymous, langs: ['en'] },
    { name: 'reset-password', path: '/Auth/ResetPassword', identities: anonymous, langs: ['en'] },
    // With a code in the address the page shows its form, with the token's headers
    { name: 'reset-password-token', path: '/Auth/ResetPassword?token=not-a-real-token', identities: anonymous, langs: ['en'] },
    guide('guide-page', '/guide/index.html', null),
    guide('guide-css', '/guide/theme.css'),
    guide('guide-svg', '/guide/favicon.svg'),
    guide('guide-font', '/guide/lib/fontawesome/webfonts/fa-solid-900.woff2'),
    guide('guide-text', '/guide/fonts/Inter-OFL.txt'),
    guide('guide-missing', '/guide/nope.css'),
    guide('guide-anonymous', '/guide/index.html', null, anonymous),
];

// The keys in run order, like the contract test's.
export const headerRuns = () => HEADER_CASES.flatMap(c => expand(c).map(k => ({ ...k, c })));

export function setCookieRecord(line) {
    const [pair, ...attributes] = line.split(';').map(s => s.trim());
    const at = pair.indexOf('=');
    const name = pair.slice(0, at);
    const value = KEPT_VALUES.has(name) ? pair.slice(at + 1) : '<value>';
    const attrs = attributes.filter(Boolean).map(a => {
        const [k, ...v] = a.split('=');
        const key = k.trim().toLowerCase();
        if (key === 'expires') return 'expires=<date>';
        return v.length ? `${key}=${v.join('=').trim().toLowerCase()}` : key;
    });
    return [`${name}=${value}`, ...attrs.sort()].join('; ');
}

export function headerRecord(status, headers, revalidated) {
    const get = name => headers.get(name);
    return {
        status,
        contentType: get('content-type'),
        cacheControl: get('cache-control'),
        vary: get('vary'),
        location: get('location') === null ? null : maskText(get('location')),
        frameOptions: get('x-frame-options'),
        etag: get('etag') === null ? null : '<etag>',
        lastModified: get('last-modified') === null ? null : '<date>',
        setCookie: headers.getSetCookie().map(setCookieRecord).sort(),
        names: [...new Set([...headers.keys()].filter(n => !FRAMING.has(n)))].sort(),
        revalidated,
    };
}

// headerCase(who, c, identity, lang): sends the case, then again with If-None-Match, and returns the record.
export async function headerCase(who, c, identity, lang) {
    const res = await who.request(identity, { path: c.path, lang });
    return answerHeaders(res, headers => who.request(identity, { path: c.path, lang, headers }));
}

// answerHeaders(res, again): the record of an answer already received; again(headers) sends the same request with these
// headers added (If-None-Match) and returns its answer. Phase B uses it too (keepHeaders in lib/writes.mjs).
export async function answerHeaders(res, again) {
    const condition = { 'If-None-Match': res.headers.get('etag') ?? NO_ETAG };
    return headerRecord(res.status, res.headers, (await again(condition)).status);
}

// tokenRenders(baseUrl, jar, page, post): renders page twice with jar and sends post ({ method, path, form }) once with
// each token, as the RequestVerificationToken header and, with a form, as its field. Returns { differ, answers }:
// whether the two tokens differ, and the status and text of each post (a refused token is 400 with no text). A new jar
// (no sign-in) gets the token cookie inv_csrf from the first render and keeps it for the second.
export async function tokenRenders(baseUrl, jar, page, { method = 'POST', path, form }) {
    const tokens = [];
    for (let i = 0; i < 2; i++) tokens.push(afToken((await send(baseUrl, { path: page, jar })).text));
    if (tokens.includes(null)) throw new Error(`no antiforgery token on ${page}`);
    const answers = [];
    for (const token of tokens) {
        const { status, text } = await send(baseUrl, {
            method, path, jar, headers: { RequestVerificationToken: token }, form: form && { ...form, __RequestVerificationToken: token },
        });
        answers.push({ status, text });
    }
    return { differ: tokens[0] !== tokens[1], answers };
}
