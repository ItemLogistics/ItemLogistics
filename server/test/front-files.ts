// A small server of its own for the two steps of the front that answer from files (front/static.ts, front/api-docs.ts),
// and the cases of the front door records (tests/contract/hosting.mjs) they answer. Every other request gets what the
// rest of the front says to an unknown path, 404, and /Auth/Login a page with a token, which some cases send.
import { getRequestListener } from '@hono/node-server';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FrontCall, FrontParts, Step } from '../src/front/pipeline.ts';
import { contract } from './contract-records.ts';

interface Case { readonly key: string; readonly name: string; readonly group: string; readonly identity: string; readonly target: string }

/** The path of a target without its query and its dot segments, which the front takes away before its steps. */
function pathOf(target: string): string {
    const kept: string[] = [];
    const parts = target.split('?')[0]!.split('/').slice(1);
    parts.forEach((part, i) => {
        const plain = part.replace(/%2e/gi, '.');
        if (plain !== '.' && plain !== '..') return void kept.push(part);
        if (plain === '..') kept.pop();
        if (i === parts.length - 1) kept.push('');
    });
    return `/${kept.join('/')}`;
}

/** A step on a request that never went over a connection. */
export const ask = (step: Step, path: string, headers: Record<string, string> = {}, method = 'GET'): Response | null | Promise<Response | null> =>
    step({ request: new Request('http://front.test/', { method, headers }), path: pathOf(path) } as unknown as FrontCall, {} as FrontParts);

/** Serves the steps on a free port of 127.0.0.1 and gives that port. */
export async function serveSteps(t: { after(fn: () => unknown): void }, steps: readonly Step[]): Promise<number> {
    const targets = new WeakMap<object, string>();
    const listener = getRequestListener(async (request, env) => {
        const path = pathOf(targets.get(env.incoming)!);
        for (const step of steps) {
            const answer = await step({ request, env, path } as unknown as FrontCall, {} as FrontParts);
            if (answer !== null) return answer;
        }
        if (path === '/Auth/Login')
            return new Response('<input name="__RequestVerificationToken" value="token">', { headers: { 'Content-Type': 'text/html' } });
        return new Response(null, { status: 404, headers: request.method === 'HEAD' ? {} : { 'Content-Length': '0' } });
    });
    const server = createServer((incoming, outgoing) => {
        // The listener refuses some targets that are cases here
        targets.set(incoming, incoming.url!);
        incoming.url = '/';
        void listener(incoming, outgoing);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => { server.closeAllConnections(); return new Promise((resolve) => server.close(resolve)); });
    return (server.address() as AddressInfo).port;
}

/**
 * Sends the recorded cases of a start that `mine` picks and gives [key, answer, record] of each. A signed-in visitor is
 * sent without a sign-in: the steps do not know who asks, so the same answer has to match the record of each.
 */
export async function hostingAnswers(port: number, start: string, mine: (c: Case) => boolean): Promise<[string, unknown, unknown][]> {
    const { runsOf, selection } = await contract('hosting.mjs');
    const { runHosting, staticFiles } = await contract('lib/hosting-run.mjs');
    const { hostingExpected } = await contract('lib/hosting-changes.mjs');
    const { readExpected } = await contract('lib/cases.mjs');
    const entries = (await contract('changes-hosting.mjs')).default;
    const files = [...staticFiles().keys()];
    // The cases HOSTING_SKIP=static leaves out are those of this part of the front
    const others = new Set((selection({ HOSTING_SKIP: 'static' }, files).runs(start) as Case[]).map((c) => c.key));
    const cases = (runsOf(start, files) as Case[]).filter((c) => !others.has(c.key) && mine(c)).map((c) => ({ ...c, identity: 'anonymous' }));
    const answers = (await runHosting({ port, dataDir: '', logFile: '', tlsPort: 0 }, cases)) as Map<string, unknown>;
    const expected = readExpected('hosting') as Record<string, unknown>;
    return [...answers].map(([key, answer]) => {
        if (answer instanceof Error) throw answer;
        return [key, answer, hostingExpected(entries, key, expected[key], answer)];
    });
}
