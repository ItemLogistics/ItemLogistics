// Masking for the contract test: replaces what changes from run to run (dates, times, ages, tokens, keys, hosts, file
// hashes, versions) with a fixed placeholder, so that two runs, or two servers, give the same recorded answer.
// IDs are not masked: the seed and the case order are fixed, so they are the same on every run.

export const MONTHS_DE = 'Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember|' +
    'Jan|Feb|Mär|Apr|Jun|Jul|Aug|Sep|Sept|Okt|Nov|Dez';
export const MONTHS_EN = 'January|February|March|April|May|June|July|August|September|October|November|December|' +
    'Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec';
const UNITS_DE = 'Sekunden?|Minuten?|Stunden?|Tag(?:en)?|Wochen?|Monat(?:en)?|Jahr(?:en)?';
const UNITS_EN = 'seconds?|minutes?|hours?|days?|weeks?|months?|years?';

// Order matters: tokens and keys before hex, dates before versions, versions before bare IP addresses, those before
// times.
const RULES = [
    // antiforgery tokens and protected cookie values of ASP.NET Core
    [/CfDJ8[A-Za-z0-9_-]+/g, '<af>'],
    // since #65 step 5: the sign-in cookie and the token cookie (43 characters of base64url each), and the token as a
    // page carries it, masked anew on every render (86 characters, server/src/signin/csrf.ts)
    [/\b(inv_session|inv_csrf)=[A-Za-z0-9_-]+/g, '$1=<af>'],
    [/(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{86}(?![A-Za-z0-9_-])/g, '<af>'],
    // the dates of HTTP headers, as the Expires of a cookie: "Thu, 01 Jan 2026 14:05:09 GMT"
    [new RegExp(`\\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \\d{1,2}[ -](?:${MONTHS_EN})[ -]\\d{4} \\d{2}:\\d{2}:\\d{2} GMT\\b`, 'g'), '<ts>'],
    // Public API keys: "inv_" and 43 characters of base64url
    [/\binv_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g, '<apikey>'],
    // cache busting hashes of static files
    [/([?&](?:amp;)?v=)[A-Za-z0-9_-]+/g, '$1<v>'],
    [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<guid>'],
    [/\b[0-9a-fA-F]{32,}\b/g, '<hex>'],
    // the address of the server: loopback, IP addresses, and any host with a port
    [/\b(https?:\/\/)(?:localhost|\[[0-9a-fA-F:.]+\]|\d{1,3}(?:\.\d{1,3}){3}|[A-Za-z0-9.-]+(?=:\d))(?::\d+)?/g, '$1<host>'],
    // ISO date and time, with or without zone, and ISO dates
    [/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?/g, '<ts>'],
    [/\b\d{4}-\d{2}-\d{2}\b/g, '<date>'],
    // German "17.12.2026" and "17. Dezember 2026", English "12/17/2026" and "Dec 17, 2026"
    [/\b\d{1,2}\.\d{1,2}\.(?:\d{4}|\d{2})\b/g, '<date>'],
    [new RegExp(`\\b\\d{1,2}\\.\\s?(?:${MONTHS_DE})\\.?\\s\\d{4}\\b`, 'g'), '<date>'],
    [/\b\d{1,2}\/\d{1,2}\/(?:\d{4}|\d{2})\b/g, '<date>'],
    [new RegExp(`\\b(?:${MONTHS_EN})\\.?\\s\\d{1,2},?\\s\\d{4}\\b`, 'g'), '<date>'],
    // the version of the app: "v1.2.3", "Version 1.2.3", "version: 1.2.3-beta+abc"
    [/\b(v|[Vv]ersion:?\s*)\d+\.\d+\.\d+(?:\.\d+)?(?:[-+][0-9A-Za-z.-]+)*/g, '$1<ver>'],
    // bare IP addresses, as in "Address: 192.168.0.5:7190"
    [/\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g, '<host>'],
    // times: "14:05", "14:05:09", "2:05 PM", "14:05 Uhr"
    [/\b\d{1,2}:\d{2}(?::\d{2})?\b(?:\s?[AaPp]\.?[Mm]\.?(?![A-Za-z]))?(?:\s?Uhr\b)?/g, '<time>'],
    // relative ages and times to come
    [new RegExp(`\\bvor\\s+(?:\\d+|einer?|einem|wenigen)\\s+(?:${UNITS_DE})\\b`, 'g'), '<ago>'],
    [new RegExp(`\\b(?:\\d+|an?|a few)\\s+(?:${UNITS_EN})\\s+ago\\b`, 'g'), '<ago>'],
    [/\b(?:gerade eben|just now)\b/gi, '<ago>'],
    [new RegExp(`\\bin\\s+(?:\\d+|einer?|einem)\\s+(?:${UNITS_DE})\\b`, 'g'), '<in>'],
    [new RegExp(`\\bin\\s+(?:\\d+|an?)\\s+(?:${UNITS_EN})\\b`, 'g'), '<in>'],
];

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// maskText(text, { dataDir }): the text with every changing part replaced. dataDir, when given, becomes "<data>".
export function maskText(text, { dataDir } = {}) {
    let s = String(text);
    if (dataDir) s = s.replace(new RegExp(escape(dataDir.replace(/\/+$/, '')), 'g'), '<data>');
    for (const [pattern, replacement] of RULES) s = s.replace(pattern, replacement);
    return s;
}

// A JSON field whose name ends in "At" or "Date" holds a time; "version" holds the app version; a field starting with
// "days" ("daysOut", "daysRemaining") counts the days from or to today, so it grows by one every day.
const TIME_FIELD = /(?:At|Date)$/;
const VERSION_FIELD = /^(?:app)?version$/i;
const DAYS_FIELD = /^days[A-Z]/;

// maskJson(value, options): a copy of a parsed JSON value with every string masked and the time, version and day count
// fields replaced as a whole. Numbers, booleans and null stay as they are, also in such fields when they are null.
export function maskJson(value, options = {}) {
    if (typeof value === 'string') return maskText(value, options);
    if (Array.isArray(value)) return value.map(v => maskJson(v, options));
    if (value === null || typeof value !== 'object') return value;
    const out = {};
    for (const [key, v] of Object.entries(value)) {
        if (v !== null && TIME_FIELD.test(key)) out[key] = '<ts>';
        else if (v !== null && VERSION_FIELD.test(key)) out[key] = '<ver>';
        else if (v !== null && DAYS_FIELD.test(key)) out[key] = '<days>';
        else out[key] = maskJson(v, options);
    }
    return out;
}
