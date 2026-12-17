// The header records (#65 step 3): for the routes that move to the Node server first (the translation files, the
// language switch and the two app manifests), the response headers a browser acts on, recorded from the .NET server
// before Node answers them, so that Node can be compared with them (live/headers.test.mjs, expected/headers.json). The
// contract test itself records only status, content type without charset, Location and the body.
//
// Per key `case|identity|lang`: the status; Content-Type (with charset), Cache-Control, Vary, Location; ETag and
// Last-Modified as "<etag>"/"<date>" when present; every Set-Cookie as "name=value" plus its attributes, lower case and
// sorted, with the value kept only for the culture cookie and Expires masked; the names of all headers except the
// framing ones (Date, Content-Length, Transfer-Encoding, Connection, Keep-Alive), sorted, so a header Node adds or
// drops shows; and the status of the same request sent again with If-None-Match (the ETag, or a made-up one), which
// shows whether the server answers 304.
import { LANGS, expand } from './cases.mjs';

// The culture cookie's value is the language chosen, part of the contract; other cookies carry random values.
const KEPT_VALUES = new Set(['.AspNetCore.Culture']);
const FRAMING = new Set(['date', 'content-length', 'transfer-encoding', 'connection', 'keep-alive']);
const NO_ETAG = '"contract-no-etag"';

const anonymous = ['anonymous'];
const i18n = (name, path) => ({ name, route: '/i18n/{code}.js', path, identities: anonymous, langs: ['en'] });
const language = (name, path, identities = anonymous, langs = ['en']) =>
    ({ name, route: '/language/{code}', path, identities, langs });
const manifest = (name, path) => ({ name, path, identities: ['anonymous', 'viewer', 'admin'], langs: LANGS });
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
        location: get('location'),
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
    const condition = { 'If-None-Match': res.headers.get('etag') ?? NO_ETAG };
    const again = await who.request(identity, { path: c.path, lang, headers: condition });
    return headerRecord(res.status, res.headers, again.status);
}
