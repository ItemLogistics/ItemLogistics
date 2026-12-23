// The GETs of the tunnels (#65 step 12, PR 12f): the program cloudflared and the answer of localtunnel.me. Each hop goes
// through the proxy of the environment or direct, as those of lib/outbound/http.ts, but with node:http(s), whose name lookup
// can go through the gate (lib/outbound/names.ts).
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { allowed, REDIRECTS, resolveLocation, type Outbound } from '../../lib/outbound/http.ts';
import { known, type Names } from '../../lib/outbound/names.ts';
import { proxyHost, via } from '../../lib/outbound/proxy.ts';

const MAX_REDIRECTS = 10;

export interface GetOptions {
    readonly names: Names;
    /** The loopback guard of the tests: nothing but this computer, or a proxy on it */
    readonly outbound: Outbound;
    /** Ends the request, also while its body is read */
    readonly signal: AbortSignal;
}

/** The server answered, but not with what was asked for. */
export class WrongAnswer extends Error {}

async function hop(url: URL, { names, outbound, signal }: GetOptions): Promise<IncomingMessage> {
    const proxy = proxyHost(url);
    if (!allowed(url, outbound) && !(proxy !== null && allowed(new URL(`http://${proxy}/`), outbound))) throw new Error('blocked (test)');
    // Through a proxy only the proxy's name is looked up here; its agent then asks for it once more
    const addresses = await names.resolve(proxy ?? url.hostname, signal);
    const { agent } = via(url);
    return new Promise((resolve, reject) => {
        const request = (url.protocol === 'https:' ? httpsRequest : httpRequest)(url,
            { headers: { 'User-Agent': 'InventoryStore/1.0' }, ...(agent === undefined ? { lookup: known(addresses) } : { agent }) });
        // A request that still waits for its proxy says nothing when it is destroyed
        const abort = (): void => {
            request.destroy(signal.reason as Error);
            reject(signal.reason);
        };
        signal.addEventListener('abort', abort, { once: true });
        request.once('close', () => signal.removeEventListener('abort', abort));
        request.on('error', reject).once('response', resolve).end();
        if (signal.aborted) abort();
    });
}

/** The answer of a GET, its body still unread; it follows redirects, but never from https to http. */
export async function get(address: string, options: GetOptions): Promise<IncomingMessage> {
    let url = new URL(address);
    for (let hops = 0; ; hops++) {
        const answer = await hop(url, options);
        const status = answer.statusCode ?? 0;
        if (status >= 200 && status <= 299) return answer;
        answer.destroy();
        const next = REDIRECTS.has(status) && answer.headers.location !== undefined ? resolveLocation(answer.headers.location, url) : null;
        if (next === null || hops >= MAX_REDIRECTS || (url.protocol === 'https:' && next.protocol === 'http:'))
            throw new WrongAnswer(`${url.host} answered ${status}`);
        url = next;
    }
}
