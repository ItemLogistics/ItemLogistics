// The lookup routes of #65 step 7f against loopback sources: one plain HTTP server on 127.0.0.1 answers as the three
// barcode sources would (by path: /api/books, /prod/trial/lookup, /api/v2/product/), each source its own origin on it,
// so nothing leaves the machine (the loopback guard is on). Seconds are real (the budget is 10 s), so a slow machine
// does not drop a source; the tests of the budget, the down state and the slots pass SECOND (100 ms, a budget of 1 s).
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { createLookups, type Lookups, type Service, type ServiceHost } from '../src/lib/outbound/get.ts';
import type { Log } from '../src/signin/store.ts';
import { stepApp, stepDb } from './step7-helpers.ts';

export const SECOND = 100;
export const BARCODE_UA = 'InventoryStore/1.0 (barcode-lookup)';
export const FIELDS = '?fields=product_name,brands,categories_tags,image_url,ingredients_text,quantity';

type T = { after(fn: () => Promise<void> | void): void };
/** An answer: [status, body] (a body that is not a string is sent as JSON), or 'hang' (never answered). */
export type Reply = readonly [number, unknown] | 'hang';
export type Replies = Partial<Record<'openlibrary' | 'upcitemdb' | 'openfoodfacts', (barcode: string, req: IncomingMessage) => Reply | Promise<Reply>>>;

export interface LogLine {
    readonly level: string;
    readonly msg: string;
    readonly fields: Record<string, unknown>;
}

export interface Sources {
    /** Every request: "<service> <path with query>". */
    readonly got: string[];
    readonly agents: string[];
    readonly services: Record<Service, ServiceHost>;
    readonly lookups: Lookups;
    readonly lines: LogLine[];
    readonly log: Log;
}

const SERVICE_OF = (path: string): ['openlibrary' | 'upcitemdb' | 'openfoodfacts', string] | null => {
    let m = path.match(/^\/api\/books\?bibkeys=ISBN:(.*)&format=json&jscmd=data$/);
    if (m !== null) return ['openlibrary', decodeURIComponent(m[1]!)];
    m = path.match(/^\/prod\/trial\/lookup\?upc=(.*)$/);
    if (m !== null) return ['upcitemdb', decodeURIComponent(m[1]!)];
    m = path.match(/^\/api\/v2\/product\/([^?]*)\?fields=/);
    return m === null ? null : ['openfoodfacts', decodeURIComponent(m[1]!)];
};

/**
 * The origin of a service that refuses every call: loopback port 1. No test and no service of the suites listens there,
 * and unlike a freed ephemeral port, no other test picks it by chance between the setup and the calls. Nothing else
 * keeps it free: a root runner, or a container that lets any user bind low ports, could listen there, and then these
 * sources would answer. fetch does not send to it ("bad port"), so http.ts sends the call by node:http, which ends as
 * refused; refused and bad-port are both connection failures. The offline test checks that the outcome is refused.
 */
const REFUSED = 'http://127.0.0.1:1';

/** The sources: each request answered by its service's reply (missing: 404); a service in `closed` refuses every call. */
export async function sources(t: T, replies: Replies, second = 1000, closed: readonly Service[] = []): Promise<Sources> {
    const got: string[] = [];
    const agents: string[] = [];
    const sockets = new Set<Socket>();
    const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
        const which = SERVICE_OF(req.url!);
        got.push(`${which?.[0] ?? '?'} ${req.url}`);
        agents.push(String(req.headers['user-agent']));
        const reply = which === null ? ([404, {}] as const) : await (replies[which[0]] ?? (() => [404, {}] as const))(which[1], req);
        if (reply === 'hang') return;
        const [status, body] = reply;
        res.writeHead(status, { 'Content-Type': 'application/json' }).end(typeof body === 'string' ? body : JSON.stringify(body));
    });
    server.on('connection', (s: Socket) => sockets.add(s));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    t.after(() => new Promise<void>((resolve) => {
        for (const s of sockets) s.destroy();
        server.close(() => resolve());
    }));
    const services = Object.fromEntries((['openlibrary', 'upcitemdb', 'openfoodfacts', 'pubchem'] as const)
        .map((s) => [s, { origin: closed.includes(s) ? REFUSED : origin, domain: `${s}.invalid` }])) as Record<Service, ServiceHost>;
    const lines: LogLine[] = [];
    const log: Log = (level, msg, fields = {}) => void lines.push({ level, msg, fields });
    return { got, agents, services, lookups: createLookups({ log, outbound: 'loopback', second, services }), lines, log };
}

/** A database with the lookup module as it comes (on), and the app with the sources' lookups. */
export async function lookupApp(t: T & { after(fn: () => void): void }, replies: Replies, second = 1000, closed: readonly Service[] = []) {
    const file = stepDb(t, 'lookup', false);
    const src = await sources(t, replies, second, closed);
    const app = stepApp(file, undefined, undefined, { outbound: src.lookups, log: src.log });
    const lookUp = (barcode: string, roles = 'Staff', culture = 'en') =>
        app.call(`/api/barcode-lookup?barcode=${encodeURIComponent(barcode)}`, { method: 'POST', roles, type: null, culture });
    return { file, ...src, ...app, lookUp };
}

/** The answers of the sources for a product each, as their APIs send it. */
export const BOOK = (barcode: string, title: unknown = 'The Contract Handbook') => ({
    [`ISBN:${barcode}`]: {
        title, description: { type: '/type/text', value: 'How to record what a server does.' }, number_of_pages: 312,
        weight: '1.2 pounds', publishers: [{ name: 'Example Press' }], subjects: [{ name: 'Software testing' }, { name: 'Records' }],
        cover: { small: 'https://covers.openlibrary.org/b/id/1-S.jpg', large: 'https://covers.openlibrary.org/b/id/1-L.jpg' },
    },
});
export const UPC = (title: unknown = 'Example Hand Torch') => ({
    code: 'OK', items: [{ title, description: 'A small torch.', brand: 'Example Tools', size: '', weight: '0.3 lb',
        category: 'Hardware > Tools', images: ['https://images.example.com/torch-1.jpg'] }],
});
export const FOOD = (name: unknown = 'Example Cocoa Bar') => ({
    status: 1, product: { product_name: name, brands: 'Example Foods', categories_tags: ['en:snacks', 'en:sweet-snacks'],
        image_url: 'https://images.openfoodfacts.org/front.jpg', ingredients_text: 'Sugar, cocoa butter', quantity: '100 g' },
});
