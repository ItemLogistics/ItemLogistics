// A server that can be updated in the browser (#103) for updates-*.test.ts and certificates-routes.test.ts: the inbox of a test root
// (update-web.ts), signed packages, the routes on a real database file, and a clock that a test moves on.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Hono } from 'hono';
import type { SpaceProbe } from '../src/db/backup.ts';
import { frontSteps } from '../src/front/steps.ts';
import type { HostState } from '../src/hosting/host-state.ts';
import type { UpdaterState } from '../src/hosting/updater.ts';
import type { DbAccess } from '../src/lib/db-access.ts';
import { registerUpdateRoutes } from '../src/modules/updates/routes.ts';
import { Uploads } from '../src/modules/updates/state.ts';
import { NO_HOST } from '../src/modules/settings/index.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { createSessionStore } from '../src/signin/store.ts';
import type { Answer } from '../src/update/web-files.ts';
import { accessTo, type At } from './any-db.ts';
import { tempFolder } from './db-helpers.ts';
import { serveFront } from './front-helpers.ts';
import { cookieOf, pageToken, signIn } from './front-call-helpers.ts';
import { shell, texts } from './pages-helpers.ts';
import { ALEX, NOW, signinDb } from './signin-helpers.ts';
import { justSent, longer, setting, sql } from './step7-helpers.ts';
import { newKey, trust } from './update-helpers.ts';
import { makeRoot, NEW, NEWER, OLD, writeSignedPackage, type Built } from './update-root.ts';
import { makeInbox } from './update-web.ts';

type Test = { after(fn: () => Promise<void> | void): void };
export const MINUTE = 60_000, HOUR = 60 * MINUTE;
export const KEY = newKey('test-o6');

export interface Status {
    version: string;
    here: { state: string; secure: boolean };
    upload: Record<string, unknown> | null;
    waiting: boolean;
    until: string | null;
    last: Record<string, unknown> | null;
    run: Record<string, unknown> | null;
}

export interface Ask {
    readonly method?: 'GET' | 'POST';
    readonly body?: Uint8Array | string | ReadableStream<Uint8Array>;
    readonly headers?: Record<string, string>;
    readonly role?: string | null;
    readonly name?: string;
    readonly lang?: string;
    readonly client?: string;
    readonly https?: boolean;
}

export interface Options {
    readonly statfs?: SpaceProbe;
    readonly proxy?: boolean;
    readonly wrap?: (db: DbAccess) => DbAccess;
    readonly file?: At;
    /** More of the server, as its certificate */
    readonly host?: Partial<HostState>;
}

export function updateServer(t: Test, options: Options = {}) {
    const dir = tempFolder(t), { l } = makeRoot(dir), file = options.file ?? signinDb(t), time = { now: NOW };
    makeInbox(l);
    setting(file, 'module.audit.enabled', 'true');
    const good = writeSignedPackage(join(dir, 'stick'), NEW, KEY), newer = writeSignedPackage(join(dir, 'stick'), NEWER, KEY);
    const lines: Record<string, unknown>[] = [];
    const log = (level: string, msg: string, fields = {}): void => void lines.push({ level, msg, ...fields });
    let state: UpdaterState = 'ready';
    /** The uploads of a server that starts now; the one before is as good as gone. */
    const start = (): Uploads => new Uploads({ root: l.root, here: () => state, log, now: () => time.now });
    const make = (uploads: Uploads) => {
        const db = (options.wrap ?? ((d) => d))(longer(accessTo(file)));
        const host: HostState = { app: { ...NO_HOST.app, version: OLD, proxy: { enabled: options.proxy === true, redirectToTls: false } }, updates: () => state, uploads, ...options.host };
        const app = new Hono(), sessions = createSessionStore(file, { now: () => NOW });
        registerUpdateRoutes(app, { db, sessions, texts, host, log, now: () => time.now, keys: trust([KEY, 'test']), ...(options.statfs && { statfs: options.statfs }) });
        const ask = async (path: string, o: Ask = {}): Promise<Response> => {
            const context = { ...shell({ user: {}, path }), client: o.client ?? '127.0.0.1', https: o.https === true };
            return app.request(`http://node${path.startsWith('/') ? path : `/api/updates/${path}`}`, {
                method: o.method ?? 'POST', ...(o.body === undefined ? {} : { body: o.body as RequestInit['body'], duplex: 'half' }),
                headers: {
                    'X-Internal-Culture': o.lang ?? 'en', [SHELL_HEADER]: encodeShell(context), ...justSent(),
                    'X-Internal-User': Buffer.from(JSON.stringify({ id: 1, username: o.name ?? 'alex', account: '1-1' })).toString('base64url'),
                    ...(o.role === null ? {} : { 'X-Internal-Roles': o.role ?? 'Admin' }), ...o.headers,
                },
            } as RequestInit);
        };
        return { app, sessions, db, ask };
    };
    const uploads = start(), served = make(uploads);
    const { ask } = served;
    const says = async (answer: Promise<Response>): Promise<[number, string]> => {
        const res = await answer, text = await res.text();
        return [res.status, text === '' ? '' : (JSON.parse(text) as { error?: string }).error ?? text];
    };
    const status = async (o: Ask = {}): Promise<Status> => (await ask('status', { method: 'GET', ...o })).json() as Promise<Status>;
    /** The signature file; the id. */
    const sign = async (built: Built = good, o: Ask = {}): Promise<string> => {
        const res = await ask('signature', { body: readFileSync(built.sigPath), ...o });
        const { id } = await res.json() as { id?: string };
        if (res.status !== 200 || id === undefined) throw new Error(`the signature file was not taken: ${res.status}`);
        return id;
    };
    /** Both files; the id. */
    const upload = async (built: Built = good, o: Ask = {}): Promise<string> => {
        const id = await sign(built, o), res = await ask(`package/${id}`, { body: readFileSync(built.path), ...o });
        if (res.status !== 200) throw new Error(`the package was not taken: ${res.status} ${await res.text()}`);
        return id;
    };
    return {
        ...served, l, dir, file, time, good, newer, lines, uploads, start, make, says, status, sign, upload,
        setState: (next: UpdaterState): void => void (state = next),
        inbox: (): string[] => readdirSync(l.inbox).sort(),
        inInbox: (name: string): string => join(l.inbox, name),
        hasRequest: (): boolean => existsSync(join(l.inbox, 'request')),
        read: (name: string): string => readFileSync(join(l.inbox, name), 'utf8'),
        mode: (name: string): number => statSync(join(l.inbox, name)).mode & 0o777,
        /** web.json as root writes it: the running or finished answer to a request */
        answered: (id: string, fields: Partial<Answer> = {}): void => writeFileSync(l.webFile, `${JSON.stringify({
            format: 1, id, kind: 'update', state: 'done', stopped: false, result: 'refused', code: 'busy', from: OLD, to: NEW, needMb: null, freeMb: null,
            next: null, message: 'x', started: new Date(time.now).toISOString(), finished: new Date(time.now).toISOString(), ...fields,
        })}\n`),
    };
}

/** The routes behind the real steps of the front, on a port of its own, with the sign-in and the token of an account. */
export async function behindFront(t: Test, s: ReturnType<typeof updateServer>, role = 'Admin') {
    sql(s.file, 'UPDATE Users SET Role = ? WHERE Id = 1', { Admin: 0, Manager: 1, Viewer: 2, Staff: 3 }[role]!);
    const sessions = createSessionStore(s.file, { now: () => NOW }), db = accessTo(s.file);
    const front = await serveFront(t, frontSteps({ portRedirect: () => null, statics: () => null, docs: () => null }), (request) => s.app.fetch(request), { sessions, db });
    const token = signIn(s.file, ALEX), user = sessions.check(token);
    if (user === null || typeof user !== 'object') throw new Error('not signed in');
    return { ...front, cookie: cookieOf(token), token: pageToken(user as Parameters<typeof pageToken>[0]) };
}
