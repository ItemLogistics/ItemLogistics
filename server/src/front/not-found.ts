// When a 404 is shown as a page of our own (#170): only to a signed-in visitor who opens an address in the browser.
// Everybody else keeps the answer without a body, so nobody learns without a sign-in which pages or modules exist, and
// a script, a file or a prefetch gets what it always got.
import { queryValues } from '../lib/aspnet-query.ts';
import { notFoundPath } from '../pages/not-found.ts';
import type { Match } from './match.ts';
import type { FrontCall } from './pipeline.ts';
import { decodedPath, isBelow } from './visitor.ts';

/**
 * A browser opens the address in a tab. Over plain HTTP it sends no Sec-Fetch-* headers, so only Accept tells. A service
 * worker that fetches the page itself, without navigation preload, sends the mode navigate with the destination empty in
 * Chromium; no script can send that mode. Firefox sends same-origin there, as a script can, so it keeps the 404.
 */
function isNavigation({ method, headers }: Request): boolean {
    if ((method !== 'GET' && method !== 'HEAD') || !/\btext\/html\b/i.test(headers.get('Accept') ?? '')) return false;
    const mode = headers.get('Sec-Fetch-Mode'), dest = headers.get('Sec-Fetch-Dest') ?? 'document';
    if ((mode ?? 'navigate') !== 'navigate' || (dest !== 'document' && !(dest === 'empty' && mode === 'navigate'))) return false;
    // The service worker's navigation preload is a page being opened and has none of these
    return !['Sec-Purpose', 'Purpose', 'X-Moz'].some((name) => /prefetch|prerender/i.test(headers.get(name) ?? ''));
}

/** Whether the address is one of a page, as opposed to a file or an API: the rule of isPage in browser/sw.ts. */
function isPageAddress(rawPath: string, query: string): boolean {
    const path = decodedPath(rawPath);
    const handler = queryValues(query, 'handler')[0] ?? '';
    if (isBelow(path, '/api') || /^(?:export|download)/i.test(handler)) return false;
    const extension = /\.([a-z0-9]+)$/i.exec(path)?.[1];
    return extension === undefined || /^html?$/i.test(extension);
}

/** The match by which the front asks the app for the page "not found" in place of a 404; null: the 404 stays as it is. */
export function notFoundMatch({ request, path, query, user, match }: FrontCall): (Match & { readonly kind: 'route' }) | null {
    if (user === null || match === null || match.kind === 'method') return null;
    const entry = match.kind === 'route' ? match.entry : null;
    if ((entry !== null && entry.page !== true) || !isNavigation(request) || !isPageAddress(path, query)) return null;
    const asked = notFoundPath(entry?.module ?? null);
    return { kind: 'route', path: asked, entry: { method: 'GET', pattern: asked, roles: '*', page: true } };
}
