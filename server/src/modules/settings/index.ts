// GET and POST /Settings (alias /Settings/Index, HEAD by Hono), the Settings page (#65 step 11; Pages/Settings before): for
// Admin, Manager and Viewer. The front checks the sign-in, the role of the page and a POST's token first.
//
// ?handler= names a handler (handlers.ts), compared ignoring case, the first value of several. Without one, or with a name the
// method does not have, the page answers: for a GET with the tab of ?tab= and the messages of the address, for a POST with the
// first tab, as Razor did (which left out the links of numbers and vendors there). A tab the visitor does not get, or that does
// not exist, is the page with nothing in its place.
//
// A handler, in this order: its own roles; its module (off: an empty 404, lib/module-guard.ts); the form (over 64 KB: 413; not
// for body: 'raw'); run. Its writes go through r.write, one transaction each, which waits no longer than the request may still
// take (lib/guard.ts bookingTime, counted when the write begins). No turn for a hash or no lock in time: 503 with the text of
// the sign-in pages, nothing written. Once something was saved, no error is answered that way: it is a failure like any other
// (500), and the log says that the change is saved.
//
// The page reads in one read transaction, only what its tab shows, and is rendered after it (pages/html.ts renderParts).
import type { Context, Hono } from 'hono';
import { whoOf } from '../../audit/who.ts';
import type { Db } from '../../db/db.ts';
import { openDb } from '../../db/open.ts';
import type { HostState } from '../../hosting/host-state.ts';
import { empty } from '../../lib/answers.ts';
import { queryValues } from '../../lib/aspnet-query.ts';
import { READ_TIMEOUT_MS, type DbAccess } from '../../lib/db-access.ts';
import { bookingTime, refused } from '../../lib/guard.ts';
import { moduleRefused } from '../../lib/module-guard.ts';
import { isBlank } from '../../lib/dotnet-case.ts';
import { errorText } from '../../log.ts';
import { ASSETS, type AssetPath } from '../../pages/assets.ts';
import { pageContext, type PageContext } from '../../pages/context.ts';
import { markPage } from '../../pages/error-page.ts';
import { pageHandler } from '../../pages/handlers.ts';
import { tokenHeaders } from '../../pages/headers.ts';
import { html, join, localUrl, partsResponse, renderParts, type Html } from '../../pages/html.ts';
import { layout } from '../../pages/layout/index.ts';
import { requestRaw } from '../../signin/csrf.ts';
import { NoTurn } from '../../signin/hash-turns.ts';
import { NO_FORM, readForm } from '../../signin/logout.ts';
import { isBusy } from '../../signin/store.ts';
import { stopWith } from '../../stock/items.ts';
import { language, roles, user } from '../../visitor.ts';
import { forbidden, jsonAnswer } from './answer.ts';
import { GET_HANDLERS, POST_HANDLERS, READERS } from './handlers.ts';
import { SETTINGS_END, settingsHead, type NavState } from './nav.ts';
import { DEFAULT_TAB, TABS } from './tabs.ts';
import type { Handler, Request, Script, SettingsDeps, Tab, Visitor } from './types.ts';

/** A server that was told nothing about itself (the tests, npm start). */
export const NO_HOST: HostState = {
    app: { version: 'dev', proxy: { enabled: false, redirectToTls: false }, httpPort: 5050, supervised: false },
};

const isAsset = (path: string): path is AssetPath => (ASSETS as readonly string[]).includes(path);
/** The address of a script; one of ours that is not in ASSETS throws there. */
const address = (ctx: PageContext, script: Script): string =>
    (script.startsWith('/lib/') && !isAsset(script) ? script : ctx.assets.asset(script as AssetPath));
const scriptTags = (ctx: PageContext, scripts: readonly Script[]): Html => join(scripts.map((script) => html`
<script src="${localUrl(address(ctx, script))}"></script>`));

/** A `string?` of the page's query: the first value, one that is empty or only blanks as null. */
function query(c: Context, name: string): string | null | undefined {
    const value = queryValues(c.req.url, name)[0];
    return value === undefined ? undefined : isBlank(value) ? null : value;
}

interface Asked extends NavState {
    readonly section: string | null;
}
const askedOf = (c: Context): Asked => {
    const tab = query(c, 'tab');
    return {
        tab: tab === undefined ? DEFAULT_TAB : tab, success: query(c, 'success') ?? null, error: query(c, 'error') ?? null,
        section: query(c, 'section') ?? null,
    };
};
/** Of a POST without a handler */
const PLAIN: Asked = { tab: DEFAULT_TAB, success: null, error: null, section: null };

// The pieces of a tab: one, or a row each. Markup is a String object, whose own iterator would give its characters.
const isMarkup = (content: Html | Iterable<Html>): content is Html => typeof content === 'string' || content instanceof String;

/** In place of a tab that does not exist, whose module is off, or that the visitor does not get */
const noTab = ({ texts: { t } }: PageContext): Html => html`
    <div class="alert alert-warning">${t('There is nothing to set here. The page does not exist, its module is off, or it needs another role.')}</div>`;

function* pageBody(ctx: PageContext, visitor: Visitor, asked: Asked, content: Html | Iterable<Html> | null): Generator<Html> {
    yield settingsHead(ctx, visitor, asked);
    if (content !== null && isMarkup(content)) yield content;
    else if (content !== null) yield* content;
    yield SETTINGS_END;
}

async function page(c: Context, deps: SettingsDeps, access: DbAccess, tabs: readonly Tab[], visitor: Visitor, asked: Asked): Promise<Response> {
    markPage(c, (failed) => pageContext(failed, deps));
    const ctx = pageContext(c, deps);
    const { signal } = c.req.raw;
    const tab = tabs.find(({ key, shown }) => key === asked.tab && shown(visitor, ctx.modules));
    const { content, scripts } = tab === undefined ? { content: noTab(ctx), scripts: [] } : await access.readPaged(async (db) => {
        stopWith(db, signal);
        const view = { ctx, db, visitor, section: asked.section, raw: requestRaw(c, ctx.shell), now: deps.now(), deps };
        return {
            content: await tab.body(view),
            scripts: typeof tab.scripts === 'function' ? tab.scripts(view) : tab.scripts ?? [],
        };
    });
    const frame = (body: Html): Html =>
        layout(ctx, { title: ctx.texts.t('Settings'), active: 'Settings', body, scripts: scriptTags(ctx, scripts) });
    const parts = await renderParts(frame, pageBody(ctx, visitor, asked, content), signal);
    tokenHeaders(c);
    return partsResponse(c, parts);
}

/** The answer of a handler the visitor does not have the role for. */
const refusal = (c: Context, deps: SettingsDeps, handler: Handler): Response => (handler.refusal === 'json'
    ? jsonAnswer({ success: false, error: deps.texts.translator(language(c))('Insufficient permissions.') }, 403) : forbidden());

/** Runs a handler as above. pages/account.ts has one too, the own password for every role. */
export async function answer(c: Context, deps: SettingsDeps, access: DbAccess, visitor: Visitor, name: string, handler: Handler): Promise<Response> {
    if (!visitor.roles.some((role) => handler.roles.includes(role))) return refusal(c, deps, handler);
    const lang = language(c);
    const t = deps.texts.translator(lang);
    /** The 503 for no turn or no lock in time; any other error is thrown on. */
    const busy = (error: unknown): Response => {
        if (!(error instanceof NoTurn) && !isBusy(error)) throw error;
        deps.log('warn', 'a change of the settings was not made in time: 503, nothing was written', { event: 'settings-busy', handler: name, error: errorText(error) });
        return c.body(t('Signing in is not possible just now. Try again in a minute.'), 503, { 'Content-Type': 'text/plain; charset=utf-8' });
    };
    if (handler.module !== undefined) {
        try {
            const off = moduleRefused(c, access, handler.module);
            if (off !== null) return off;
        } catch (error) {
            return busy(error);
        }
    }
    const form = c.req.method !== 'POST' || handler.body === 'raw' ? NO_FORM : await readForm(c);
    if (form === null) return empty(c, 413);
    // Opened when the handler first reads: a restore works also while the file cannot be read
    let db: Db | null = null;
    // Whether anything was saved, also by a function that takes deps.db (stock/change.ts bookStock)
    let saved = false;
    const tracked: DbAccess = {
        ...access,
        write: async (who, body, options) => {
            const result = await access.write(who, body, options);
            saved = true;
            return result;
        },
    };
    const request: Request = {
        c, visitor, form, t, tn: deps.texts.plural(lang), deps: { ...deps, db: tracked },
        get db() {
            return db ??= openDb(access.place, { readOnly: true, timeoutMs: READ_TIMEOUT_MS });
        },
        write: (body) => tracked.write(whoOf(c), body, bookingTime(c)),
        saved: () => void (saved = true),
    };
    try {
        return await handler.run(request);
    } catch (error) {
        if (saved) {
            deps.log('error', 'a change of the settings is saved, but what came after it failed', { event: 'settings-after-save', handler: name, error: errorText(error) });
            // Not as an error of PostgreSQL, which app.ts answers with "Try again": the change would be made twice
            throw new Error(errorText(error), { cause: error });
        }
        return busy(error);
    } finally {
        (db as Db | null)?.close();
    }
}

type Handlers = Readonly<Record<string, Handler>>;
/** What the page is made of; the tests give parts of their own. */
export interface SettingsTables {
    readonly tabs: readonly Tab[];
    readonly get: Handlers;
    readonly post: Handlers;
}
const TABLES: SettingsTables = { tabs: TABS, get: GET_HANDLERS, post: POST_HANDLERS };

export function registerSettings(app: Hono, deps: SettingsDeps, { tabs, get, post }: SettingsTables = TABLES): void {
    const route = (handlers: Handlers, asked: (c: Context) => Asked) => {
        const names = Object.keys(handlers);
        return async (c: Context): Promise<Response> => {
            const no = refused(c, deps.db, READERS);
            if (no !== null) return no;
            const account = user(c);
            if (account === null) {
                deps.log('error', 'the settings were asked for without a readable user', { path: c.req.path });
                return empty(c, 503);
            }
            const visitor: Visitor = { ...account, roles: roles(c) ?? [] };
            const name = pageHandler(c, names);
            return name === null ? page(c, deps, deps.db!, tabs, visitor, asked(c)) : answer(c, deps, deps.db!, visitor, name, handlers[name]!);
        };
    };
    app.get('/Settings', route(get, askedOf));
    app.post('/Settings', route(post, () => PLAIN));
}
