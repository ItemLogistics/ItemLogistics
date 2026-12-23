// The translation files and the language switch, answered as the .NET app answered them until #65 step 3g deleted its
// handlers (its answers are recorded in tests/contract/expected/ and tests/fixtures/moved-routes.json). Open to everyone: the
// login page needs both.
//
// The .NET app forwards only requests that matched its own routes, and rebuilds the path from the route pattern and
// the route values (NodeHostRules.CanonicalPath): the literal parts as written in the pattern, each value encoded once.
// So these routes match exactly, and the code arrives as the .NET handler saw it.

import type { Hono } from 'hono';
import { queryValue } from '../../lib/aspnet-query.ts';
import { empty } from '../../lib/answers.ts';
import { LANGUAGES, type Texts } from './catalog.ts';

// As CookieRequestCultureProvider writes it: c=<code>|uic=<code>, URL-encoded; a year, the whole site, not for scripts.
export const CULTURE_COOKIE = '.AspNetCore.Culture';
const COOKIE_ATTRIBUTES = 'max-age=31536000; path=/; samesite=lax; httponly';
const IMMUTABLE = 'public, max-age=31536000, immutable';

// A local address to go back to: one slash and no second slash or backslash after it (which would leave the site),
// printable ASCII only. As the .NET handler checked it.
export function isLocal(url: string | undefined): url is string {
    return url !== undefined && /^\/(?![/\\])[\x20-\x7e]*$/.test(url);
}

export function cultureCookie(code: string): string {
    return `${CULTURE_COOKIE}=${encodeURIComponent(`c=${code}|uic=${code}`)}; ${COOKIE_ATTRIBUTES}`;
}

export function registerTextRoutes(app: Hono, texts: Texts): void {
    // /i18n/<code>.js: the page asks for ?v=<version>, so a changed file has a new address and can be kept a year.
    app.get('/i18n/:file', (c) => {
        const file = c.req.param('file');
        const code = file.endsWith('.js') ? file.slice(0, -'.js'.length) : '';
        const json = LANGUAGES.includes(code) ? texts.json(code) : undefined;
        if (json === undefined) return empty(c, 404);
        return c.body(`window.I18N = ${json};`, 200, {
            'Content-Type': 'text/javascript; charset=utf-8',
            'Cache-Control': IMMUTABLE,
        });
    });

    // /language/<code>?returnUrl=: keeps a known language in the culture cookie and goes back.
    app.get('/language/:code', (c) => {
        const code = c.req.param('code');
        const headers: Record<string, string> = {};
        if (LANGUAGES.includes(code)) headers['Set-Cookie'] = cultureCookie(code);
        const returnUrl = queryValue(c.req.url, 'returnUrl');
        headers['Location'] = isLocal(returnUrl) ? returnUrl : '/';
        return empty(c, 302, headers);
    });
}
