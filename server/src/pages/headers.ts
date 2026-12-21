// The headers of a page beside its content type (#65 step 8), as the .NET pages set them.
import type { Context } from 'hono';

const TOKEN = "[!#$%&'*+.^_`|~0-9A-Za-z-]+";
const DIRECTIVE = new RegExp(`^[ \\t]*(${TOKEN})[ \\t]*(?:=[ \\t]*(${TOKEN}|"(?:[^"\\\\]|\\\\[\\s\\S])*")[ \\t]*)?$`);
const WHOLE_TOKEN = new RegExp(`^${TOKEN}$`);

// The directives CacheControlHeaderValue knows and the values it takes; any other directive takes any value.
const FLAGS = new Set(['no-store', 'no-transform', 'only-if-cached', 'public', 'must-revalidate', 'proxy-revalidate']);
const SECONDS = new Set(['max-age', 's-maxage', 'min-fresh']);
const FIELD_LISTS = new Set(['no-cache', 'private']);

/** A number of seconds as HeaderUtilities.TryParseNonNegativeInt32 reads it: digits only, at most int.MaxValue. */
const seconds = (value: string): boolean => /^[0-9]+$/.test(value) && Number(value) <= 2147483647;

/** The value of no-cache or private: a quoted list of at least one field name (tokens split by commas or spaces). */
function fieldList(value: string): boolean {
    if (value.length < 3 || !value.startsWith('"') || !value.endsWith('"')) return false;
    const names = value.slice(1, -1).split(/[ \t,]+/).filter((n) => n !== '');
    return names.length > 0 && names.every((n) => WHOLE_TOKEN.test(n));
}

/** Whether CacheControlHeaderValue takes the value (undefined: none) of the directive (lower case). */
function directiveValue(name: string, value: string | undefined): boolean {
    if (FLAGS.has(name)) return value === undefined;
    if (SECONDS.has(name)) return value !== undefined && seconds(value);
    if (name === 'max-stale') return value === undefined || seconds(value);
    if (FIELD_LISTS.has(name)) return value === undefined || fieldList(value);
    return true;
}

/** The items of a header list, split at the commas outside quotes; null for an open quote. */
function listItems(value: string): string[] | null {
    const items: string[] = [];
    let item = '', quoted = false;
    for (let i = 0; i < value.length; i++) {
        const ch = value[i]!;
        if (quoted && ch === '\\') {
            item += ch + (value[i + 1] ?? '');
            i++;
        } else if (ch === ',' && !quoted) {
            items.push(item);
            item = '';
        } else {
            if (ch === '"') quoted = !quoted;
            item += ch;
        }
    }
    items.push(item);
    return quoted ? null : items;
}

/**
 * The directive names of a Cache-Control value in lower case, as CacheControlHeaderValue.TryParse reads them (empty
 * list items are skipped, a known directive must have a value it takes), or null when there is none or it does not
 * parse.
 */
export function cacheDirectives(value: string | null): Set<string> | null {
    const items = value === null ? null : listItems(value);
    if (items === null) return null;
    const names = new Set<string>();
    for (const item of items) {
        if (item.trim() === '') continue;
        const m = item.match(DIRECTIVE);
        if (m === null) return null;
        const name = m[1]!.toLowerCase();
        if (!directiveValue(name, m[2])) return null;
        names.add(name);
    }
    return names.size === 0 ? null : names;
}

/**
 * Wherever a page holds an antiforgery token, as SessionCsrf.SetCookieTokenAndHeader sets them: X-Frame-Options
 * SAMEORIGIN unless the page set one (no page sets one now; the public page holds no token and uses framedAnywhere),
 * and never kept by a cache: a Cache-Control the page set stays when it has no-cache and no-store, a Pragma when it is
 * no-cache.
 */
export function tokenHeaders(c: Context): void {
    if (c.res.headers.get('X-Frame-Options') === null) c.header('X-Frame-Options', 'SAMEORIGIN');
    const cache = cacheDirectives(c.res.headers.get('Cache-Control'));
    if (cache === null || !cache.has('no-cache') || !cache.has('no-store')) c.header('Cache-Control', NO_STORE['Cache-Control']);
    if (c.res.headers.get('Pragma')?.toLowerCase() !== 'no-cache') c.header('Pragma', NO_STORE['Pragma']);
}

/** Never kept by a cache: what tokenHeaders sets beside X-Frame-Options when the page set nothing of its own. */
export const NO_STORE = { 'Cache-Control': 'no-cache, no-store', Pragma: 'no-cache' } as const;

/** The public stock page (modules/public-view) may be shown in a frame of any site, as Public/Index.cshtml.cs allowed. */
export function framedAnywhere(c: Context): void {
    c.header('X-Frame-Options', 'ALLOWALL');
    c.header('Content-Security-Policy', 'frame-ancestors *');
}
