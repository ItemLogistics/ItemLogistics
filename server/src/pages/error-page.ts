// The error page (Error.cshtml) in the frame: what a page route answers with status 500 (503 without the database) when its handler fails
// (#65 step 8c, used by the first Node pages from 8f on). The request id is the one the front
// made (shell context); the log line of the failure has it too (app.ts), so an administrator can find that line.
import type { Context, Hono } from 'hono';
import { unescapeDataString } from '../lib/aspnet-query.ts';
import { escapeDataString } from '../lib/dotnet-case.ts';
import { APP_NAME } from './brand.ts';
import { tokenHeaders } from './headers.ts';
import { html, PAGE_TYPE, pageResponse, type Html } from './html.ts';
import { cost } from '../modules/cost/module.ts';
import { language } from '../visitor.ts';
import { makeContext, pageContext, requestShell, signedIn, type PageContext, type PageDeps, type ShellContext } from './context.ts';
import { layout } from './layout/index.ts';

export function errorBody(ctx: PageContext): Html {
    const { t, THtml } = ctx.texts;
    const id = ctx.shell.trace;
    const sheet = html`
<div class="il-sheet il-said">
    <i class="bi bi-exclamation-triangle-fill" aria-hidden="true"></i>
    <h1>${t('Something went wrong')}</h1>
    <p>${t('An unexpected error occurred. Please try again or contact your administrator.')}</p>
    ${id === '' ? '' : html`<p class="small">${THtml('Request ID: <code>{0}</code>', id)}</p>`}
    <div class="il-said-go"><a href="/" class="btn il-btn il-btn-go">${t('Go to Dashboard')}</a></div>
</div>
`;
    // Without a sign-in no bar above says which app this is; the name does, without the cat (docs/brand.md)
    return ctx.shell.user !== null ? sheet : html`
<div class="il-gate">
    <p class="il-gate-name">${APP_NAME}</p>${sheet}</div>
`;
}

/** The path .NET's exception handler runs the error page under (UseExceptionHandler("/Error"); the app has no PathBase). */
export const ERROR_PATH = '/Error';

/**
 * The shell of the error page: .NET runs /Error with the failing request's query, so the language links return to
 * /Error and that query, not to the page that failed.
 */
export function errorShell(shell: ShellContext): ShellContext {
    const typed = unescapeDataString(shell.returnUrl);
    const rest = typed.startsWith(shell.path) ? typed.slice(shell.path.length) : '';
    const query = rest.startsWith('?') ? rest : '';
    return { ...shell, path: ERROR_PATH, returnUrl: escapeDataString(ERROR_PATH + query) };
}

/**
 * The headers .NET's exception handler gives every error page (ClearCacheHeaders), signed in or not; it writes them
 * last, over those of a page with a token (headers.ts tokenHeaders).
 */
export const ERROR_CACHE: Readonly<Record<string, string>> = { 'Cache-Control': 'no-cache,no-store', Pragma: 'no-cache', Expires: '-1' };

/**
 * The answer of a failed page: a new response, so nothing the handler set before it failed goes out (as .NET clears the
 * response before its error page). The signed-in frame holds tokens, so it gets X-Frame-Options.
 */
export function errorPage(failed: PageContext, status: 500 | 503 = 500): Response {
    const ctx: PageContext = { ...failed, shell: errorShell(failed.shell) };
    const page = layout(ctx, { title: ctx.texts.t('Error'), active: null, body: errorBody(ctx) });
    const frame = ctx.shell.user === null ? {} : { 'X-Frame-Options': 'SAMEORIGIN' };
    return new Response(page.toString(), { status, headers: { ...frame, ...ERROR_CACHE, 'Content-Type': PAGE_TYPE } });
}

/** GET /Error, the page asked for by its own address: with status 200, for anyone (#65 step 12, PR 12b-1). */
export function registerErrorPage(app: Hono, deps: PageDeps): void {
    app.get(ERROR_PATH, (c) => {
        markPage(c, (failed) => pageContext(failed, deps));
        const ctx = pageContext(c, deps);
        if (signedIn(ctx)) tokenHeaders(c);
        return pageResponse(c, layout(ctx, { title: ctx.texts.t('Error'), active: null, body: errorBody(ctx) }));
    });
}

// The page routes mark their requests, so the app's error handler answers them with the error page (app.ts); every other
// route keeps the empty 500.
const pageRequests = new WeakMap<Request, (c: Context) => PageContext>();

/** Called by a page route before its handler runs: how to build the context should the handler fail. */
export const markPage = (c: Context, context: (c: Context) => PageContext): void => void pageRequests.set(c.req.raw, context);

/**
 * The error page for a marked page GET or HEAD and the request id it shows, or null (then the empty 500). Hono runs a
 * HEAD through the GET handler but keeps its method, and drops the body itself; .NET ran a HEAD as HEAD /Error, with the
 * same headers. While the database is away (503) the frame of a signed-in visitor cannot be read, and the guard of a module fails before
 * the page marks the request: a request to a page, which alone brings a shell, then gets the page without that frame. It never throws.
 */
export function errorAnswer(c: Context, status: 500 | 503 = 500, deps: Pick<PageDeps, 'texts' | 'assets'> | null = null): { readonly page: Response; readonly requestId: string } | null {
    const context = pageRequests.get(c.req.raw);
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return null;
    const answer = (failed: PageContext) => ({ page: errorPage(failed, status), requestId: failed.shell.trace });
    if (context !== undefined) try { return answer(context(c)); } catch { /* the next one needs no database */ }
    if (status !== 503 || deps === null) return null;
    try {
        return answer(makeContext(deps, { lang: language(c), roles: [], shell: { ...requestShell(c), user: null }, modules: {}, currency: cost.form.currency.default }));
    } catch {
        return null;
    }
}
