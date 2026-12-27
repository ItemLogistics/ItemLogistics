// The Settings page (modules/settings, #65 step 11) for its tests: a database file with every module on, registerSettings on an
// app of its own, and requests with the headers of the front. A test
// of one tab gives its part of the tables, or none for the real ones.
import { Hono } from 'hono';
import { CULTURE_HEADER, ROLES_HEADER } from '../src/app.ts';
import type { HostState } from '../src/hosting/host-state.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { timeZones, type TimeZones } from '../src/lib/time-zones.ts';
import { errorAnswer } from '../src/pages/error-page.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { MODULES } from '../src/modules/registry.ts';
import { NO_HOST, registerSettings, type SettingsTables } from '../src/modules/settings/index.ts';
import { signInParts, type SignInParts } from '../src/signin/pages/login.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { accessTo, type At } from './any-db.ts';
import { assets, shell, texts, type ShellOptions } from './pages-helpers.ts';
import { ALEX, NOW, signinDb } from './signin-helpers.ts';
import { setting } from './notify-helpers.ts';
import { justSent, longer } from './step7-helpers.ts';

export const ZONES = timeZones(null, [{ id: 'Europe/Berlin', display: '(UTC+01:00) Berlin' }, { id: 'Etc/UTC', display: '(UTC) UTC' }]);

export interface Ask {
    readonly roles?: string | null;
    readonly lang?: string;
    /** null: no header */
    readonly user?: { readonly id: number; readonly username: string; readonly account: string } | null;
    readonly shell?: ShellOptions;
    /** A POST with this form; body sends something else */
    readonly form?: Record<string, string> | URLSearchParams;
    readonly body?: string | FormData;
    readonly method?: string;
    readonly headers?: Record<string, string>;
    /** The request's signal (a client that leaves) */
    readonly signal?: AbortSignal;
}

export interface SettingsOptions {
    /** The data folder, which a place of PostgreSQL does not name */
    readonly dataDir?: string;
    readonly tables?: SettingsTables;
    readonly signIn?: Partial<SignInParts>;
    readonly host?: HostState;
    readonly zones?: TimeZones;
    /** Modules that are off */
    readonly off?: readonly string[];
    /** Of the server, for the entry a history begins with */
    readonly version?: string;
}

export function settingsApp(t: { after(fn: () => void): void }, o: SettingsOptions = {}) {
    const file = signinDb(t);
    for (const { key } of MODULES) setting(file, `module.${key}.enabled`, o.off?.includes(key) === true ? 'false' : 'true');
    return settingsOn(file, o);
}

/** The same on a file as it is. */
export function settingsOn(file: At, o: SettingsOptions = {}) {
    const lines: { level: string; msg: string; [field: string]: unknown }[] = [];
    const log = (level: string, msg: string, fields = {}): void => void lines.push({ level, msg, ...fields });
    const host = o.host ?? NO_HOST;
    const db = longer(o.dataDir === undefined ? accessTo(file, o.version) : dbAccess(file, o.version, o.dataDir));
    const app = new Hono();
    registerSettings(app, {
        texts, assets, db, sessions: createSessionStore(file, { now: () => NOW }), signIn: signInParts(log, o.signIn), zones: o.zones ?? ZONES,
        app: host.app, host, log, now: () => NOW,
    }, o.tables);
    app.onError((error, c) => {
        lines.push({ level: 'error', msg: String(error) });
        return errorAnswer(c)?.page ?? c.body(null, 500);
    });
    /** query: "?tab=users"; a POST with form or body, else a GET */
    const request = (query = '', a: Ask = {}): Request => {
        const headers: Record<string, string> = {
            [CULTURE_HEADER]: a.lang ?? 'en', ...justSent(),
            [SHELL_HEADER]: encodeShell(shell({ user: {}, path: '/Settings', returnUrl: '%2FSettings', ...a.shell })), ...a.headers,
        };
        if (a.roles !== null) headers[ROLES_HEADER] = a.roles ?? 'Admin';
        const who = a.user === undefined ? { id: ALEX.id, username: ALEX.username, account: '1:1' } : a.user;
        if (who !== null) headers[USER_HEADER] = Buffer.from(JSON.stringify(who)).toString('base64url');
        const body = a.body ?? (a.form === undefined ? undefined : new URLSearchParams(a.form));
        return new Request(`http://node/Settings${query}`, { method: a.method ?? (body === undefined ? 'GET' : 'POST'), headers, signal: a.signal ?? null, ...(body === undefined ? {} : { body }) });
    };
    const ask = async (query?: string, a?: Ask): Promise<Response> => app.request(request(query, a));
    return { file, app, ask, request, lines };
}
