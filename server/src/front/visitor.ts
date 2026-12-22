// Who the visitor is, whether the route is open to them, and what the app behind the front is told about it (#65 step
// 12): the language, the sign-in and its roles, and the X-Internal-* headers the app reads (../visitor.ts,
// ../pages/context.ts). The front asks the session store once per request; the app keeps its own check of the roles.
//
// The rules are those of the .NET server (NodeSessionHandler, NodeForwarding, NodeShell, its request localization):
//   - language: the cookie .AspNetCore.Culture, then the first three entries of Accept-Language, then English; the
//     Public API always answers in English;
//   - sign-in: the cookie inv_session when it has the shape of a token; another value counts as no cookie. The old
//     cookie .AspNetCore.Cookies is not read any more;
//   - a route for signed-in visitors without a sign-in: 401 under /api, else to the sign-in page and back; without the
//     role: 403 under /api, else to the sign-in page;
//   - when the sign-in cannot be checked (the database is locked), 503 where one is needed, and nobody is signed out.
import { randomBytes } from 'node:crypto';
import { KEY_HEADER } from '../app.ts';
import { decodeQueryPart, unescapeDataString } from '../lib/aspnet-query.ts';
import type { DbAccess } from '../lib/db-access.ts';
import { equalsIgnoreCase, escapeDataString, lowerChar, upperChar } from '../lib/dotnet-case.ts';
import { setting } from '../lib/settings.ts';
import { urlEncode } from '../lib/url-encode.ts';
import { efTicks, isZone, processZone } from '../lib/zone.ts';
import { errorText } from '../log.ts';
import { CULTURE_COOKIE } from '../modules/texts/routes.ts';
import { DEFAULT_LANGUAGE, LANGUAGES } from '../modules/texts/catalog.ts';
import { encodeShell, SHELL_HEADER, SHELL_VERSION, type ShellContext } from '../pages/context.ts';
import { parseCookies, sessionValue } from '../signin/cookies.ts';
import { ZONE_SETTING } from '../signin/pages/setup.ts';
import { isToken } from '../signin/rules.ts';
import { isBusy, type SignedIn } from '../signin/store.ts';
import { CULTURE_HEADER, ROLES_HEADER, SENT_HEADER, USER_HEADER } from '../visitor.ts';
import { closed, type FrontCall, type FrontParts, type Step } from './pipeline.ts';

/** An answer without a body. */
export const empty = (status: number, headers: Readonly<Record<string, string>> = {}): Response =>
    new Response(null, { status, headers: { ...headers, 'Content-Length': '0' } });

// ---- The path as the .NET server holds it ----

/** The raw path decoded once, but for %2F, which stays as it is written; so does a sequence that is no UTF-8. */
export const decodedPath = (raw: string): string =>
    raw.split(/(%2f)/i).map((part, i) => (i % 2 === 1 ? part : unescapeDataString(part))).join('');

/** Whether a decoded path is the folder or lies below it, in any case (PathString.StartsWithSegments). */
export const isBelow = (path: string, folder: string): boolean =>
    equalsIgnoreCase(path.slice(0, folder.length), folder) && (path.length === folder.length || path[folder.length] === '/');

/** A decoded path as an address writes it (PathString.ToUriComponent): %XX in it stays, what no path may hold is escaped. */
const uriPath = (path: string): string => path.replace(/%[0-9A-Fa-f]{2}|[^A-Za-z0-9\-._~!$&'()*+,;=:@/]+/g,
    (part) => (/^%[0-9A-Fa-f]{2}$/.test(part) ? part : escapeDataString(part)));

// ---- The language ----

// The culture names .NET takes for our languages: German with a region where it is official or common, and English with
// any region (.NET knows 126 of them; a wrong one, as en-XX, counts here and not there)
const CULTURES: Readonly<Record<string, RegExp>> = {
    en: /^en(?:[-_](?:[a-z]{2}|\d{3}))?$/i,
    de: /^de(?:[-_](?:AT|BE|CH|DE|IT|LI|LU))?$/i,
};
/** The language of a culture name (de-AT is de); null: not one of ours. */
const languageNamed = (name: string): string | null => LANGUAGES.find((code) => CULTURES[code]?.test(name)) ?? null;

// CookieRequestCultureProvider: c=<culture>|uic=<culture>, one of the two may be empty. Texts are in the second one.
function cookieLanguage(value: string): string | null {
    const parts = value.split('|').filter((part) => part !== '');
    if (parts.length !== 2 || !parts[0]!.startsWith('c=') || !parts[1]!.startsWith('uic=')) return null;
    const [culture, shown] = [parts[0]!.slice(2), parts[1]!.slice(4)];
    const own = languageNamed(shown === '' ? culture : shown);
    return own ?? (languageNamed(culture) === null ? null : DEFAULT_LANGUAGE);
}

// One entry of Accept-Language: <name>, or <name>;q=<0 to 1, at most 10 characters>
const ENTRY = /([!#$%&'*+\-.^_`|~0-9A-Za-z]+)[\t ]*(?:;[\t ]*[qQ][\t ]*=[\t ]*([01](?![0-9])(?:\.[0-9]*)?)[\t ]*)?/y;

// The first three entries, read leniently as StringWithQualityHeaderValue does: what is no entry is passed over
function acceptedLanguages(header: string): { readonly name: string; readonly weight: number }[] {
    const entries: { name: string; weight: number }[] = [];
    for (let at = 0; at < header.length && entries.length < 3; ) {
        ENTRY.lastIndex = at;
        const found = /[\t ,]/.test(header[at]!) ? null : ENTRY.exec(header);
        const [name, digits] = [found?.[1] ?? '', found?.[2] ?? '1'];
        const end = at + (found?.[0].length ?? 0);
        if (name !== '' && (end === header.length || header[end] === ',') && Number(digits) <= 1 && digits.length <= 10) {
            entries.push({ name, weight: Number(digits) });
            at = end;
        } else at += Math.max(name.length, 1);
    }
    return entries;
}

// AcceptLanguageHeaderRequestCultureProvider: the entry with the most weight that is one of ours
function acceptedLanguage(header: string): string | null {
    for (const { name } of acceptedLanguages(header).sort((a, b) => b.weight - a.weight)) {
        const found = languageNamed(name);
        if (found !== null) return found;
    }
    return null;
}

/** The language of a request to this decoded path: en or de. */
export function requestLanguage(path: string, headers: Headers): string {
    if (isBelow(path, '/api/v1')) return DEFAULT_LANGUAGE;
    const cookie = parseCookies(headers.get('Cookie') ?? undefined).get(CULTURE_COOKIE.toLowerCase())?.value;
    return (cookie === undefined ? null : cookieLanguage(cookie)) ?? acceptedLanguage(headers.get('Accept-Language') ?? '') ?? DEFAULT_LANGUAGE;
}

/** Fills in call.language, before every step whose answer has a text. */
export const chooseLanguage: Step = (call) => {
    call.language = requestLanguage(decodedPath(call.path), call.request.headers);
    return null;
};

// ---- The sign-in and the roles ----

/** 503 where the sign-in counts but could not be checked: no cookie is touched, so the visitor is still signed in a minute later. */
export function signInNotChecked(call: FrontCall, parts: FrontParts): Response {
    const t = parts.texts.translator(call.language);
    return new Response(t('Signing in is not possible just now. Try again in a minute.'), {
        status: 503, headers: { 'Retry-After': '5', 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' },
    });
}

// A script can do nothing with the sign-in page; a person comes back to the page asked for after signing in
function challenge(call: FrontCall): Response {
    const path = decodedPath(call.path);
    if (isBelow(path, '/api')) return empty(401);
    const { scheme, host } = call.address;
    return empty(302, { Location: `${scheme}://${host}/Auth/Login?ReturnUrl=${urlEncode(uriPath(path) + call.query)}` });
}

const forbidden = (call: FrontCall): Response =>
    isBelow(decodedPath(call.path), '/api') ? empty(403) : empty(302, { Location: '/Auth/Login' });

// Fills in call.user, or call.signInUnknown when the store cannot tell
function checkSignIn(call: FrontCall, parts: FrontParts): void {
    call.user = null;
    call.signInUnknown = false;
    const token = sessionValue(parseCookies(call.request.headers.get('Cookie') ?? undefined));
    if (!isToken(token)) return;
    try {
        if (parts.sessions === null) call.signInUnknown = true;
        else call.user = parts.sessions.check(token);
    } catch (error) {
        call.signInUnknown = true;
        parts.log(isBusy(error) ? 'warn' : 'error', 'the sign-in could not be checked', { event: 'sign-in-not-checked', error: errorText(error) });
    }
}

/** Whether a sign-in has one of the roles of a route's entry ("*": any sign-in; names compared exactly). */
const mayUse = (user: SignedIn, roles: string): boolean => roles === '*' || roles.split(',').includes(user.role);

/**
 * Checks the sign-in and the roles of the matched route and fills in call.user. An unknown path and a method the path
 * does not take need no sign-in: their 404 and 405 come later.
 */
export const checkVisitor: Step = (call, parts) => {
    if (call.match === null) return closed();
    checkSignIn(call, parts);
    const roles = call.match.kind === 'route' ? call.match.entry.roles : null;
    if (roles === null) return null;
    if (call.signInUnknown) return signInNotChecked(call, parts);
    if (call.user === null) return challenge(call);
    return mayUse(call.user, roles) ? null : forbidden(call);
};

// ---- What the app is told ----

// The capital a word starts with where it is not the one of dotnet-case.ts, whose rules are those of a comparison
const CAPITALS: ReadonlyMap<string, string> = new Map([['ı', 'I'], ['ſ', 'S'], ['ǆ', 'ǅ'], ['ǉ', 'ǈ'], ['ǌ', 'ǋ'], ['ǳ', 'ǲ']]);
const capital = (letter: string): string => CAPITALS.get(letter) ?? String.fromCodePoint(upperChar(letter.codePointAt(0)!));

/** A name as TextInfo.ToTitleCase(name.ToLower()) writes it: a word goes on over marks, digits and an apostrophe. */
export function titleCase(name: string): string {
    let lower = '';
    for (const c of name) lower += c === 'İ' ? 'i' : String.fromCodePoint(lowerChar(c.codePointAt(0)!));
    return lower.replace(/(\p{L})[\p{L}\p{M}\p{N}\p{Cs}\p{Co}\p{Cn}']*/gu, (word, first: string) => capital(first) + word.slice(first.length));
}

/** The key that tells the account from a later one with the same id: its id and the ticks of its creation in hex (SignInRules.AccountKey). */
export const accountKey = (user: Pick<SignedIn, 'userId' | 'createdAt'>): string => `${user.userId}-${efTicks(user.createdAt).toString(16)}`;

/** The query without the messages of the page before, written anew: the language links come back with it. */
const MESSAGES: readonly string[] = ['success', 'error', 'importResult'];
function keptQuery(query: string): string {
    const byName = new Map<string, { name: string; readonly values: string[] }>();
    for (const pair of query.slice(1).split('&')) {
        if (pair === '') continue;
        const at = pair.indexOf('=');
        const name = decodeQueryPart(at < 0 ? pair : pair.slice(0, at));
        const known = byName.get(name.toLowerCase()) ?? { name, values: [] };
        // A name written in several ways keeps the second one, as Request.Query does
        if (known.values.length === 1) known.name = name;
        known.values.push(at < 0 ? '' : decodeQueryPart(pair.slice(at + 1)));
        byName.set(name.toLowerCase(), known);
    }
    const kept = [...byName.values()].filter(({ name }) => !MESSAGES.includes(name));
    const text = kept.flatMap(({ name, values }) => values.map((value) => `${urlEncode(name)}=${urlEncode(value)}`)).join('&');
    return text === '' ? '' : `?${text}`;
}

// The time zone setting, read for every page, so a change counts at once and nothing has to be read again after it.
// When it cannot be read just now, the last one read: a page that needs no database still answers.
const lastZone = new WeakMap<DbAccess, string>();
function zoneSetting(db: DbAccess | null): string {
    if (db === null) return '';
    try {
        lastZone.set(db, db.read((d) => setting(d, ZONE_SETTING)) ?? '');
    } catch {
        // the last one
    }
    return lastZone.get(db) ?? '';
}

// A request id in the form of the .NET server's: 13 letters and digits, a colon, 8 hex digits
const ID_LETTERS = '0123456789ABCDEFGHIJKLMNOPQRSTUV';
function requestId(): string {
    const bytes = randomBytes(17);
    return `${[...bytes.subarray(0, 13)].map((b) => ID_LETTERS[b & 31]).join('')}:${bytes.toString('hex', 13).toUpperCase()}`;
}

/** What the headers need beside the request. */
export interface AppSide {
    /** The key of this start (../key.ts): the app answers only requests that carry it */
    readonly key: string;
    /** The first 8 hex digits of the commit the package was built from: a new build is a new service worker */
    readonly build: string;
    /** A newer version, once something looks for one */
    readonly update?: ShellContext['update'];
}

/** What a page's frame shows of the request, the sign-in and the server (../pages/context.ts). */
export function shellOf(call: FrontCall, parts: FrontParts, side: AppSide): ShellContext {
    const { user, address } = call;
    const path = decodedPath(call.path);
    const tz = zoneSetting(parts.db);
    return {
        v: SHELL_VERSION, path, returnUrl: escapeDataString(uriPath(path) + keptQuery(call.query)),
        https: address.scheme === 'https', host: address.host, client: address.remote, trace: requestId(), year: new Date().getFullYear(),
        tz, zone: isZone(tz) ? tz : processZone(), sw: `/sw.js?v=${escapeDataString(`${parts.info.version}-${side.build}`)}`,
        update: side.update ?? null,
        user: user === null ? null : { displayName: titleCase(user.name), name: user.name, account: accountKey(user), csrf: user.csrf },
    };
}

const INTERNAL = 'x-internal-';
// With _ for - too: some programs take the two for the same. Headers gives every name in lower case
const plainName = (name: string): string => name.replaceAll('_', '-');
const isInternal = (name: string): boolean => plainName(name).startsWith(INTERNAL);
/** A header a client may not pass to the app: the internal ones, and those of a proxy, which the front has read. */
const isKeptBack = (name: string): boolean =>
    isInternal(name) || ['x-forwarded-', 'x-original-'].some((start) => plainName(name).startsWith(start)) || plainName(name) === 'forwarded';

/**
 * The headers of the request to the app: the client's without those it may not send, then the front's own. Built just
 * before the call: X-Internal-Sent is when the time of a booking starts (../lib/guard.ts bookingTime).
 */
export function appHeaders(call: FrontCall, parts: FrontParts, side: AppSide): Headers {
    const headers = new Headers();
    for (const [name, value] of call.request.headers) if (!isKeptBack(name)) headers.append(name, value);
    const { user, match } = call;
    if (user !== null) {
        headers.set(ROLES_HEADER, user.role);
        headers.set(USER_HEADER, Buffer.from(JSON.stringify({ id: user.userId, username: user.username, account: accountKey(user) })).toString('base64url'));
    }
    if (match?.kind === 'route' && match.entry.page === true) headers.set(SHELL_HEADER, encodeShell(shellOf(call, parts, side)));
    headers.set(CULTURE_HEADER, call.language);
    headers.set(KEY_HEADER, side.key);
    headers.set(SENT_HEADER, String(process.hrtime.bigint()));
    return headers;
}

/** The app's answer without its internal headers, which no client sees. X-Internal-Reload needs nothing: zoneSetting keeps no old value. */
export function withoutInternalHeaders(answer: Response): Response {
    if (![...answer.headers.keys()].some(isInternal)) return answer;
    const headers = new Headers();
    for (const [name, value] of answer.headers) if (!isInternal(name)) headers.append(name, value);
    return new Response(answer.body, { status: answer.status, statusText: answer.statusText, headers });
}
