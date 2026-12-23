// The cases and their recorded answers. A file cases/<area>.mjs exports a list of cases as its default export; the
// answers are in expected/<area>.json, one record per line, keyed "case|identity|lang".
//
// A case:
//   name        unique within the area, part of the key
//   method      default GET
//   path        the URL sent, with seeded ids filled in (a query is allowed)
//   route       the path template in routes.json it covers, when it differs from path (e.g. /api/items/{id:int}); a
//               page handler stays part of it (/Settings?handler=CategoryItemsJson), see matchCase
//   identities  default all seven (see identities.mjs)
//   langs       default ['de', 'en']; /api/v1 is English only
//   form, json  the body; owner, csrf, tokenOf: see identities.mjs (tokenOf: the -wrong-csrf cases of wrongCsrf)
//   statusOnly  true: record status, content type and Location, but not the body (a database backup, a file that
//               changes with every build or is too large for one line); see answerDigest in digest.mjs
//   firstBytes  a number: a download too large to keep (the database backup) is recorded by its status, type, the headers
//               a browser saves it by (the stamp in the file name as <stamp>) and its first bytes, see startAnswer
//   noCsrfAs    the identities withoutCsrf sends the request as without the token, when they are not the signed-in
//               identities of the case: a page route sent only to the identities it refuses still checks the token of
//               the allowed ones before the handler runs, and the sign-in pages check it for anonymous too
//   partial     why a route is covered in part only, beyond what every unsafe case leaves out (the allowed writes,
//               C7): the case is sent only to the identities the route refuses, or the request stops before an effect
//               outside the database (a restart, a mail, a request to another server). A text, shown by the coverage
//               gate's list of partial routes; see README.md
//   module      the module (lib/modules.mjs) whose switch the route follows, or should follow: the case is sent once
//               more with that module off (expected/modules-off-<module>.json); see modules.json and modules.md
//   offOnly     true: the case is sent only with its module off, as with the module on it would write (a kit made
//               while the kits module is on)
//   bytes       true: a download recorded byte for byte, with its file name (lib/csv-records.mjs); maskColumns: the
//               columns of it that count up to now
//   lenient     true: the path is spelled in a way of its own (a handler in another case, one no route has, a slash at
//               the end), and route names the route in its own spelling, see matchCase; only in cases/reports-odd.mjs
//   fingerprint the options of the page fingerprint (lib/fingerprint.mjs), true for none: a page answered 200 as
//               text/html is recorded as { status, type, fingerprint } instead of its digest, any other answer as usual
// form may also be a function of { lang }, for a request that differs by language only (one account per language).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { IDENTITIES, SIGNED_IN } from './identities.mjs';
import { answerDigest, contentType } from './digest.mjs';
import { bytesAnswer } from './csv-records.mjs';
import { fingerprintAnswer } from './fingerprint.mjs';
import { withoutDropped } from './hosting-changes.mjs';
import hostingChanges from '../changes-hosting.mjs';

export const LANGS = ['de', 'en'];
const dir = new URL('../', import.meta.url);
const SAFE = new Set(['GET', 'HEAD']);

// refusedBy(allowed): the identities that are not in allowed, in the order of IDENTITIES. For cases that may only be
// sent to the identities a route refuses.
export const refusedBy = allowed => IDENTITIES.filter(i => !allowed.includes(i));

// withoutCsrf(cases): each case and, right after it, the same request without the antiforgery token
// ("<name>-no-csrf", csrf: false), for the signed-in identities of the case only, as only they have a cookie that a
// forged request could carry, or for the identities in noCsrfAs. GET and HEAD cases and cases already sent without
// the token stay as they are.
export function withoutCsrf(cases) {
    return cases.flatMap(c => {
        const { noCsrfAs, ...rest } = c;
        if (SAFE.has(c.method ?? 'GET') || c.csrf === false) return [rest];
        const identities = noCsrfAs
            ? IDENTITIES.filter(i => noCsrfAs.includes(i))
            : (c.identities ?? IDENTITIES).filter(i => SIGNED_IN.includes(i));
        return identities.length ? [rest, { ...rest, name: `${c.name}-no-csrf`, identities, csrf: false }] : [rest];
    });
}

// wrongCsrf(c, tokenOf): the request of c once more ("<name>-wrong-csrf") with the antiforgery token of another
// sign-in, the one of the signed-in identity tokenOf, which is none of the case's: a token is bound to the sign-in it
// was made for (#65 step 5).
export function wrongCsrf(c, tokenOf) {
    if (!SIGNED_IN.includes(tokenOf) || (c.identities ?? IDENTITIES).includes(tokenOf))
        throw new Error(`${c.name}: the token of ${tokenOf} is not that of another sign-in`);
    return { ...c, name: `${c.name}-wrong-csrf`, tokenOf };
}

// A path with its query split into the path and the page handler: "/Settings?handler=AddUser&tab=users" is
// { path: '/Settings', handler: 'AddUser' }. Only the handler picks another route; other query parameters such as
// ?tab=network do not.
export function splitTarget(target) {
    const at = target.indexOf('?');
    const path = at < 0 ? target : target.slice(0, at);
    const handler = at < 0 ? null : new URLSearchParams(target.slice(at + 1)).get('handler');
    return { path, handler: handler || null };
}

const routeKey = (method, path, handler) => `${method} ${path}${handler ? `?handler=${handler}` : ''}`;

// A path template as a regular expression: {id:int} is a number, {**file} anything, {name} one segment.
export function templateRegex(template) {
    const parts = template.split(/(\{[^}]+\})/).map(part => {
        if (!part.startsWith('{')) return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (part.startsWith('{*')) return '.*';
        if (/:int\b/.test(part)) return '-?\\d+';
        return part.endsWith('?}') ? '[^/]*' : '[^/]+';
    });
    return new RegExp(`^${parts.join('')}$`, 'i');
}

// loadRoutes(): routes.json, routes-extra.json, and a row for each handler of a page Node answers (?handler=, in the
// page's entry of server/forwarded-routes.json): the app maps one route for the whole page, so it cannot list them.
// Such a row says derived; routes.test.mjs fails when the app lists the route as well.
export function loadRoutes() {
    const read = path => JSON.parse(readFileSync(new URL(path, dir), 'utf8'));
    const derived = read('../../server/forwarded-routes.json').filter(r => r.page && r.handlers).flatMap(r => r.handlers.map(handler =>
        ({ method: r.method, path: `${r.pattern}?handler=${handler}`, kind: 'page', roles: r.roles, aliases: [], derived: true })));
    return [...read('routes.json'), ...read('routes-extra.json'), ...derived];
}

// routeIndex(routes): method, path and handler of every route of loadRoutes(), each leading to
// { id: "METHOD path" as in the list, template, handler }. An alias such as /Inventory/Index leads only to the route
// without a handler of the same method, and its template is the alias itself.
export function routeIndex(routes) {
    const index = new Map();
    for (const r of routes) {
        const { path, handler } = splitTarget(r.path);
        const id = `${r.method} ${r.path}`;
        index.set(routeKey(r.method, path, handler), { id, template: path, handler });
        if (handler) continue;
        for (const alias of r.aliases ?? []) index.set(routeKey(r.method, alias, null), { id, template: alias, handler: null });
    }
    return index;
}

// The path and handler a lenient case sends, spelled as the route has them, see matchCase.
function lenientTarget(index, method, page, target) {
    const { path, handler } = splitTarget(target);
    const known = [...index.entries()].filter(([key, r]) => r.handler && key === routeKey(method, page, r.handler)).map(([, r]) => r.handler);
    return { path: path.replace(/(.)\/$/, '$1'), handler: known.find(h => h.toLowerCase() === handler?.toLowerCase()) ?? null };
}

// matchCase(index, c): { route } with the id of the route the case covers, or { error }. The route is looked up by the
// method and by c.route, or else c.path, with its handler; then the path sent must fit the route's template and must
// name the same handler (spelled the same), or none for a route without one. A lenient case may name the handler in
// another case, as the server takes it; one no route of the method and path has counts as none (Razor Pages answers the
// page itself), and so does one slash at the end of the path.
export function matchCase(index, c) {
    const wanted = splitTarget(c.route ?? c.path);
    const sent = c.lenient ? lenientTarget(index, c.method, wanted.path, c.path) : splitTarget(c.path);
    const key = routeKey(c.method, wanted.path, wanted.handler);
    const hit = index.get(key);
    if (!hit) return { error: `${key} is not in routes.json or routes-extra.json` };
    if (!templateRegex(hit.template).test(sent.path)) return { error: `${c.path} does not fit ${hit.template}` };
    if (sent.handler !== hit.handler)
        return { error: `${c.path} sends the handler ${sent.handler ?? '(none)'}, ${hit.id} needs ${hit.handler ?? 'none'}` };
    return { route: hit.id };
}

// loadCases(): [{ area, cases }] in file name order, so the run order and with it the seeded ids stay the same.
export async function loadCases() {
    const files = readdirSync(new URL('cases/', dir)).filter(f => f.endsWith('.mjs')).sort();
    const areas = [];
    for (const f of files) {
        const cases = (await import(new URL(`cases/${f}`, dir))).default;
        areas.push({ area: f.replace(/\.mjs$/, ''), cases: cases.map(c => ({ method: 'GET', ...c })) });
    }
    return areas;
}

// The keys of a case in run order: identities as listed in IDENTITIES, then languages. An offOnly case has none in the
// main run, only in the module-off run (off: true).
export function expand(c, off = false) {
    if (c.offOnly && !off) return [];
    const ids = c.identities ?? IDENTITIES;
    const langs = c.langs ?? LANGS;
    return IDENTITIES.filter(i => ids.includes(i))
        .flatMap(identity => LANGS.filter(l => langs.includes(l)).map(lang => ({ key: `${c.name}|${identity}|${lang}`, identity, lang })));
}

// runCase(who, c, identity, lang, options): sends the case and returns the record to compare.
export async function runCase(who, c, identity, lang, options) {
    const { method, path, json, files, owner, csrf, tokenOf, statusOnly } = c;
    const bytes = c.bytes || !!c.firstBytes;
    const form = typeof c.form === 'function' ? c.form({ lang }) : c.form;
    const res = await who.request(identity, { method, path, lang, form, json, files, owner, csrf, tokenOf, bytes });
    return caseRecord(res, c, statusOnly ? { ...options, statusOnly } : options);
}

// startAnswer(res, count, options): the record of a download by its start: the status, the type, Content-Disposition,
// Cache-Control and Vary (null where missing), whether Content-Length is the length of the body, and the first count
// bytes as text (latin1, so any byte shows). Any answer without Content-Disposition is recorded as usual.
export function startAnswer(res, count, options) {
    const disposition = res.headers.get('content-disposition');
    if (disposition === null) return answerDigest(res, options);
    return {
        status: res.status, type: res.headers.get('content-type'), disposition: disposition.replace(/\d{8}_\d{6}/g, '<stamp>'),
        cache: res.headers.get('cache-control'), vary: res.headers.get('vary'),
        lengthFits: Number(res.headers.get('content-length')) === res.bytes.length,
        start: res.bytes.subarray(0, count).toString('latin1'),
    };
}

// caseRecord(res, c, options): the record of a case's answer: byte for byte with bytes, by its start with firstBytes,
// else pageRecord. Phase B (lib/writes.mjs) records its answers the same way.
export const caseRecord = (res, c, options) => (c.firstBytes ? startAnswer(res, c.firstBytes, options) : c.bytes
    ? bytesAnswer(res, { ...options, maskColumns: c.maskColumns }) : pageRecord(res, c.fingerprint, options));

// pageRecord(res, fingerprint, options): the fingerprint record of a page answered 200 as text/html when the case asks
// for one (fingerprint: true or its options), else the digest.
export function pageRecord(res, fingerprint, options) {
    if (!fingerprint || res.status !== 200 || contentType(res.headers) !== 'text/html') return answerDigest(res, options);
    return fingerprintAnswer(res, { ...options, ...(fingerprint === true ? {} : fingerprint) });
}

const expectedUrl = area => new URL(`expected/${area}.json`, dir);

// The records of expected/<area>.json. With APP_FRONT=node the header lists in them lose the headers that front never
// sends (changes-hosting.mjs); expected/hosting.json is judged record by record (live/hosting.test.mjs).
export function readExpected(area) {
    try {
        const records = JSON.parse(readFileSync(expectedUrl(area), 'utf8'));
        return process.env.APP_FRONT === 'node' && area !== 'hosting' ? withoutDropped(hostingChanges, records) : records;
    } catch (e) {
        if (e.code === 'ENOENT') return {};
        throw e;
    }
}

// One record per line, in run order, so a change shows as one changed line in review.
export function formatExpected(records) {
    const lines = Object.entries(records).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`);
    return `{\n${lines.join(',\n')}\n}\n`;
}

export const writeExpected = (area, records) => writeFileSync(expectedUrl(area), formatExpected(records));
