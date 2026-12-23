// What the parts of the Settings page (#65 step 11) are made of: a tab gives the markup of its place on the page, a handler
// answers one ?handler= of it. index.ts reads the request and calls them, tabs.ts and handlers.ts list them.
import type { Context } from 'hono';
import type { Db } from '../../db/sqlite.ts';
import type { HostState } from '../../hosting/host-state.ts';
import type { AppInfo } from '../../lib/app-info.ts';
import type { TimeZones } from '../../lib/time-zones.ts';
import type { AssetPath } from '../../pages/assets.ts';
import type { PageContext, PageDeps } from '../../pages/context.ts';
import type { Html } from '../../pages/html.ts';
import type { Form } from '../../signin/logout.ts';
import type { SignInParts } from '../../signin/pages/login.ts';
import type { Log, SessionStore } from '../../signin/store.ts';
import type { Visitor as Account } from '../../visitor.ts';
import type { ModuleMap } from '../registry.ts';
import type { Translate, TranslatePlural } from '../texts/catalog.ts';

export interface SettingsDeps extends PageDeps {
    readonly sessions: SessionStore | null;
    readonly signIn: SignInParts;
    readonly zones: TimeZones;
    readonly app: AppInfo;
    readonly host: HostState;
    readonly log: Log;
    readonly now: () => number;
}

/** The signed-in account, as the front names it (visitor.ts), with its roles. */
export interface Visitor extends Account {
    readonly roles: readonly string[];
}

/** What a tab is made from. */
export interface View {
    /** The texts (ctx.texts), the modules that are on, the shell, the versions of the scripts */
    readonly ctx: PageContext;
    /** One read transaction for the whole page. It ends when body has answered: rows made later read nothing any more. */
    readonly db: Db;
    readonly visitor: Visitor;
    /** ?section= of the tab "modules"; null without one */
    readonly section: string | null;
    /** The sign-in's token: tokenField(v.raw) is the last field of every form */
    readonly raw: Uint8Array | null;
    /** The clock, ms since 1970 */
    readonly now: number;
    readonly deps: SettingsDeps;
}

/** A script of a page: one of ours, linked with its version, or one of wwwroot/lib as it is. */
export type Script = AssetPath | `/lib/${string}`;

/** What the file of a tab gives. */
export interface TabContent {
    /** The markup, or for a tab with many rows its pieces (a row each), which are written in parts of 500. */
    readonly body: (v: View) => Html | Iterable<Html> | Promise<Html | Iterable<Html>>;
    /** Loaded after the scripts of the frame, in this order */
    readonly scripts?: readonly Script[] | ((v: View) => readonly Script[]);
}

export interface Tab extends TabContent {
    /** ?tab=, compared exactly */
    readonly key: string;
    /** Who gets it; anybody else sees the page with its navigation and nothing in it. */
    readonly shown: (visitor: Visitor, modules: ModuleMap) => boolean;
}

/** What a handler answers. */
export interface Request {
    readonly c: Context;
    /** A connection that only reads, open until the handler has answered. It sees what write has written. */
    readonly db: Db;
    readonly visitor: Visitor;
    /** The fields of the form; none for a GET and for body: 'raw' */
    readonly form: Form;
    readonly t: Translate;
    readonly tn: TranslatePlural;
    readonly deps: SettingsDeps;
    /**
     * The one way for a handler to write: one transaction, all or nothing. It waits for the lock no longer than the request
     * may still take, counted from now on, so a slow hash comes before it. Not in time: the busy error, which index.ts answers with 503.
     * body may run more than once, so it changes only the database.
     *
     * After it, an error is no 503 any more but a 500, as the change is saved. So a handler that goes on with the sign-in
     * catches the busy error itself: when sessions.keep cannot write, the answer is signInAgain, as when it says false.
     */
    write<T>(body: (db: Db) => T): Promise<T>;
    /** To be called after a change that was saved without write or deps.db (a restore): from then on, as after write. */
    saved(): void;
}

export type Run = (r: Request) => Promise<Response> | Response;

export interface Handler {
    readonly roles: readonly string[];
    readonly run: Run;
    /** The module the handler belongs to: while it is off, the handler is an empty 404, before the form is read. */
    readonly module?: string;
    /** 'raw': the handler reads the body itself (a file). */
    readonly body?: 'form' | 'raw';
    /** What another role gets: the way to the sign-in page, or for a script 403 with a text. */
    readonly refusal?: 'json';
}
