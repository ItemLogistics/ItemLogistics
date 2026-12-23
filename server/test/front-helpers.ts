// Helpers of the front's tests (front-*.test.ts, #65 step 12): steps of their own, so that they test the pipeline, the
// start and the stop alone; a front on 127.0.0.1 with an app that says what reached it; raw requests on a socket.
import { connect } from 'node:net';
import type { HttpBindings } from '@hono/node-server';
import { matcher, type Matcher } from '../src/front/match.ts';
import { createFront, type FrontParts, type Steps } from '../src/front/pipeline.ts';
import { requestAddress } from '../src/front/addresses.ts';
import { openListeners, type Listeners } from '../src/hosting/listen.ts';
import type { Level } from '../src/log.ts';
import { FORWARDED } from '../src/routes/forwarded.ts';
import { HOSTING, type Hosting } from '../src/routes/hosting.ts';
import { PATIENT_MS } from './helpers.ts';
import { texts } from './pages-helpers.ts';

type Test = { after(fn: () => Promise<void> | void): void };

const literal = (text: string): string => text.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
const expression = (pattern: string): RegExp => new RegExp(`^${pattern.split(/(\{[^}]+\})/)
    .map((part) => (!part.startsWith('{') ? literal(part) : part.startsWith('{**') ? '.*' : part.includes(':int') ? '-?\\d+' : '[^/]+')).join('')}$`);

/** A simple matcher: a pattern exactly as it is written, the path passed on as it came. */
export function plainMatcher(table: readonly Hosting[] = [...FORWARDED, ...HOSTING]): Matcher {
    const routes = table.map((entry) => ({ entry, at: expression(entry.pattern) }));
    return (method, path) => {
        const known = routes.filter((r) => r.at.test(path));
        const hit = known.find((r) => r.entry.method === method || (method === 'HEAD' && r.entry.page === true && r.entry.method === 'GET'));
        if (hit !== undefined) return { kind: 'route', entry: hit.entry, path };
        return known.length === 0 ? { kind: 'none' } : { kind: 'method', allow: [...new Set(known.map((r) => r.entry.method))].sort().join(', ') };
    };
}

/** Steps that let every request through; a test puts in its own. */
export const openSteps = (own: Partial<Steps> = {}): Steps => ({
    challenge: () => null, address: requestAddress, tlsRedirect: () => null, portRedirect: () => null, statics: () => null,
    language: () => null, match: matcher([]), visitor: () => null, token: () => null, docs: () => null, firstRun: () => null,
    visitorHeaders: () => ({}), limits: (_call, body, send) => send(body), ...own,
});

export interface LogLine { readonly level: Level; readonly msg: string; readonly [field: string]: unknown }

export interface TestFront { readonly port: number; readonly base: string; readonly lines: LogLine[]; readonly listeners: Listeners }

export const KEY = 'front-test-'.padEnd(43, 'k');

/** A front on a free port of 127.0.0.1 with the steps and the app of a test; own: what the steps get instead of nothing. */
export async function serveFront(t: Test, steps: Steps, app: FrontParts['app'], own: Partial<FrontParts> = {}): Promise<TestFront> {
    const lines: LogLine[] = [];
    const log: FrontParts['log'] = (level, msg, fields = {}) => void lines.push({ level, msg, ...fields });
    const parts: FrontParts = {
        info: { version: 'test', repository: '', proxy: { enabled: false, redirectToTls: false }, httpPort: 0, supervised: false },
        sessions: null, db: null, texts, log, proxy: { enabled: false, redirectToTls: false, trusted: [] }, commit: '', app, key: KEY, ...own,
    };
    const listeners = await openListeners(createFront(parts, steps), { httpPort: 0, addresses: ['127.0.0.1'] }, log);
    t.after(async () => {
        const closed = listeners.close();
        listeners.closeAllConnections();
        await closed;
    });
    return { port: listeners.httpPort, base: `http://127.0.0.1:${listeners.httpPort}`, lines, listeners };
}

export interface Seen { method: string; path: string; query: string; headers: Record<string, string>; body: string }

/** An app that answers what reached it, as JSON. */
export const echo = async (request: Request, _env: HttpBindings): Promise<Response> => {
    const url = new URL(request.url);
    const seen: Seen = { method: request.method, path: url.pathname, query: url.search, headers: Object.fromEntries(request.headers), body: await request.text() };
    return Response.json(seen);
};

/** Sends the text as it is and gives what comes back until the server closes, at most PATIENT_MS. */
export function raw(port: number, text: string): Promise<string> {
    return new Promise((resolve, reject) => {
        let got = '';
        const socket = connect(port, '127.0.0.1', () => socket.write(text));
        socket.setTimeout(PATIENT_MS, () => socket.destroy(new Error(`no end within ${PATIENT_MS} ms: ${got}`)));
        socket.setEncoding('latin1').on('data', (s: string) => (got += s)).on('error', reject).on('close', () => resolve(got));
    });
}
