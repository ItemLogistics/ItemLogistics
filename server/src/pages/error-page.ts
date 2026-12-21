// The error page (Error.cshtml) in the frame: what a page route answers with status 500 when its handler fails
// (#65 step 8c, used by the first Node pages from 8f on). The request id is the one the .NET app logs (shell context).
import type { Context } from 'hono';
import { unescapeDataString } from '../lib/aspnet-query.ts';
import { escapeDataString } from '../lib/dotnet-case.ts';
import { html, PAGE_TYPE, type Html } from './html.ts';
import type { PageContext, ShellContext } from './context.ts';
import { layout } from './layout/index.ts';

export function errorBody(ctx: PageContext): Html {
    const { t, THtml } = ctx.texts;
    const id = ctx.shell.trace;
    return html`
<div class="text-center py-5">
    <i class="bi bi-exclamation-triangle-fill display-1 text-danger"></i>
    <h1 class="mt-3">${t('Something went wrong')}</h1>
    <p class="text-muted">${t('An unexpected error occurred. Please try again or contact your administrator.')}</p>
    ${id === '' ? '' : html`<p class="small text-muted">${THtml('Request ID: <code>{0}</code>', id)}</p>`}
    <a href="/" class="btn btn-primary mt-2">${t('Go to Dashboard')}</a>
</div>
`;
}

/** The path .NET's exception handler runs the error page under (UseExceptionHandler("/Error"); the app has no PathBase). */
const ERROR_PATH = '/Error';

/**
 * The shell of the error page: .NET runs /Error with the failing request's query, so the language links return to
 * /Error and that query (_LanguageLinks.cshtml), not to the page that failed.
 */
export function errorShell(shell: ShellContext): ShellContext {
    const typed = unescapeDataString(shell.returnUrl);
    const rest = typed.startsWith(shell.path) ? typed.slice(shell.path.length) : '';
    const query = rest.startsWith('?') ? rest : '';
    return { ...shell, path: ERROR_PATH, returnUrl: escapeDataString(ERROR_PATH + query) };
}

/**
 * The headers .NET's exception handler gives every error page (ClearCacheHeaders), signed in or not; it writes them
 * last, over those of SessionCsrf.
 */
export const ERROR_CACHE: Readonly<Record<string, string>> = { 'Cache-Control': 'no-cache,no-store', Pragma: 'no-cache', Expires: '-1' };

/**
 * The answer of a failed page: a new response, so nothing the handler set before it failed goes out (as .NET clears the
 * response before its error page). The signed-in frame holds tokens, so it gets X-Frame-Options (SessionCsrf).
 */
export function errorPage(failed: PageContext): Response {
    const ctx: PageContext = { ...failed, shell: errorShell(failed.shell) };
    const page = layout(ctx, { title: ctx.texts.t('Error'), active: null, body: errorBody(ctx) });
    const frame = ctx.shell.user === null ? {} : { 'X-Frame-Options': 'SAMEORIGIN' };
    return new Response(page.toString(), { status: 500, headers: { ...frame, ...ERROR_CACHE, 'Content-Type': PAGE_TYPE } });
}

// The page routes mark their requests, so the app's error handler answers them with the error page (app.ts); every other
// route keeps the empty 500.
const pageRequests = new WeakMap<Request, (c: Context) => PageContext>();

/** Called by a page route before its handler runs: how to build the context should the handler fail. */
export const markPage = (c: Context, context: (c: Context) => PageContext): void => void pageRequests.set(c.req.raw, context);

/**
 * The error page for a marked page GET or HEAD, or null (then the empty 500). Hono runs a HEAD through the GET handler
 * but keeps its method, and drops the body itself; .NET runs a HEAD as HEAD /Error, with the same headers. It never throws.
 */
export function errorAnswer(c: Context): Response | null {
    const context = pageRequests.get(c.req.raw);
    if (context === undefined || (c.req.method !== 'GET' && c.req.method !== 'HEAD')) return null;
    try {
        return errorPage(context(c));
    } catch {
        return null;
    }
}
