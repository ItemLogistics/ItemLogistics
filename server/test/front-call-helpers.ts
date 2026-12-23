// A request on its way through the steps of the front (src/front/, #65 step 12) without a server: the call as the steps
// before have filled it in, what the steps work with, and a sign-in on a real database file.
import type { HttpBindings } from '@hono/node-server';
import type { FrontCall, FrontParts } from '../src/front/pipeline.ts';
import type { Match } from '../src/front/match.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { FORWARDED } from '../src/routes/forwarded.ts';
import { HOSTING, type Hosting } from '../src/routes/hosting.ts';
import { mask } from '../src/signin/csrf.ts';
import { csrfToken } from '../src/signin/rules.ts';
import { createSessionStore, type SignedIn } from '../src/signin/store.ts';
import { texts } from './pages-helpers.ts';
import { ALEX, NOW } from './signin-helpers.ts';

export const TABLES: readonly Hosting[] = [...FORWARDED, ...HOSTING];

/** The entry of a route: "POST /api/scan/move". */
export function entry(name: string): Hosting {
    const found = TABLES.find((r) => `${r.method} ${r.pattern}` === name);
    if (found === undefined) throw new Error(`no route ${name}`);
    return found;
}
export const route = (name: string): Match => ({ kind: 'route', entry: entry(name), path: entry(name).pattern });
/** A known path with a method it does not take. */
export const OTHER_METHOD: Match = { kind: 'method', allow: 'GET' };
export const UNKNOWN: Match = { kind: 'none' };

export interface CallOptions {
    readonly method?: string;
    /** The raw path; left out, the pattern of the matched route */
    readonly path?: string;
    readonly query?: string;
    readonly headers?: Record<string, string>;
    readonly body?: string | FormData | Uint8Array<ArrayBuffer> | ReadableStream;
    readonly match?: Match | null;
    readonly user?: SignedIn | null;
    readonly signInUnknown?: boolean;
    readonly language?: string;
    readonly address?: Partial<FrontCall['address']>;
}

export function call(options: CallOptions = {}): FrontCall {
    const { match = UNKNOWN, headers = {}, body } = options;
    const method = options.method ?? (match?.kind === 'route' ? match.entry.method : 'GET');
    return {
        request: new Request('http://shop.test/', { method, headers, ...(body === undefined ? {} : { body, duplex: 'half' }) }),
        env: {} as HttpBindings,
        path: options.path ?? (match?.kind === 'route' ? match.entry.pattern : '/'), query: options.query ?? '',
        address: { remote: '203.0.113.7', scheme: 'http', host: 'shop.test', ...options.address },
        language: options.language ?? 'en', match, user: options.user ?? null, signInUnknown: options.signInUnknown ?? false,
        body: null,
    };
}

export interface LogLine { readonly level: string; readonly msg: string; readonly fields: Readonly<Record<string, unknown>> }

/** What the steps work with, on a database file (signin-helpers.ts signinDb) or without one; its log lines. */
export function parts(file: string | null, given: Partial<FrontParts> = {}): FrontParts & { readonly lines: LogLine[] } {
    const lines: LogLine[] = [];
    return {
        info: { version: '26.1222.0735-il', repository: '', proxy: { enabled: false, redirectToTls: false }, httpPort: 5050, supervised: false },
        sessions: file === null ? null : createSessionStore(file, { now: () => NOW }), db: file === null ? null : dbAccess(file), texts,
        proxy: { enabled: false, redirectToTls: false, trusted: [] }, commit: '0a1b2c3d4e5f', app: () => new Response(null, { status: 500 }), key: '',
        log: (level, msg, fields = {}) => void lines.push({ level, msg, fields }), ...given, lines,
    };
}

/** A sign-in's token on the file: its cookie signs the account in. */
export function signIn(file: string, account: { readonly id: number; readonly username: string } = ALEX): string {
    const token = createSessionStore(file, { now: () => NOW }).start({ userId: account.id, username: account.username, persistent: false, replaces: [] });
    if (token === null) throw new Error('the account cannot sign in');
    return token;
}
export const cookieOf = (token: string): Record<string, string> => ({ Cookie: `inv_session=${token}` });

/** A token the store never made, in the right shape. */
export const NOBODY = 'A'.repeat(43);

/** A sign-in as the store answers it. */
export const signedInAs = (role: string, session = NOBODY): SignedIn => ({
    sid: 'ab12', userId: 7, username: 'sam', name: "sam O'NEIL", role, createdAt: '2026-01-02 03:04:05.1234567', persistent: false, csrf: csrfToken(session),
});
/** The token a page of this sign-in carries, masked anew. */
export const pageToken = (user: SignedIn): string => mask(Buffer.from(user.csrf, 'base64url'));

/** Status, Location and body of an answer; null when the step let the request through. */
export async function seen(answer: Response | null): Promise<{ status: number; location: string | null; body: string } | null> {
    return answer === null ? null : { status: answer.status, location: answer.headers.get('Location'), body: await answer.text() };
}
