// The GETs of the online lookups (#65 step 7: barcode sources and PubChem), with the rules of the step 7 brief, 9.4.
// Each hop goes as http.ts sends it (fetch, the proxy of the environment, the system's CAs, node:http for a port fetch
// refuses).
//
// - Hosts: one fixed origin per service. The first hop goes there only: a path that would move it ("@10.0.0.5/",
//   ".other.example/", ":8080/") is refused as invalid-url, so a value in a path never picks the host. A redirect is
//   followed at most 5 times, only to https and only to the service's domain or a subdomain of it (*.openlibrary.org,
//   *.upcitemdb.com, *.openfoodfacts.org, *.ncbi.nlm.nih.gov); any other is refused, so a redirect into the LAN or to
//   Node's own port never goes out.
// - Budget: the request's one signal (budget(): 10 s), shared by its calls; it is the only timer.
// - Body: at most 4 MiB after decompression, else the call fails (too-big). JSON is parsed with a try: an answer that is
//   no JSON is answered without data, as .NET's JsonDocument.Parse threw into its catch.
// - Status: 2xx with its JSON; 404 and other 4xx are answered without data (a miss); 429 and 5xx give no data and
//   are not cached ('status'), and leave the down state as it is: no strike, no strike cleared, a down service not
//   brought up.
// - In flight: at most 3 calls in the process; a 4th waits inside its budget. A call the budget ended keeps its slot
//   LOOKUP_HOLD_S (60 s) more: an aborted fetch rejects at once, but a hanging getaddrinfo keeps its libuv thread.
//   A call to a suspect service (a strike within 5 minutes, or down) that waited and gets its slot with less than 5 s
//   of its budget left does not go out ('budget') and hands the slot on: it could never count, and its hold would end
//   just as the next waiter's budget does, so back-to-back lookups of a service that drops every packet would never
//   mark it down (seen in the container check of #65 step 7i). A call to any other service goes out as before: a
//   healthy source answers well inside what is left.
// - Down state, per service and in memory: dns, refused, unreachable and bad-port mark it down at once; reset, tls and
//   timeout twice in a row within 5 minutes. timeout is the budget ending a call that had been in flight 5 s or more
//   when it ended (its abort event); the budget ending one in flight for less, or one still waiting for a slot, is
//   'budget' and never counts. A down service is not called for 5 minutes ('down'), except by one probe at a time (a
//   refresh; a probe the budget ended counts as one until its slot is freed); after the window the next call probes.
//   A down service that fails again in a way that counts (a probe, or the first call after the window) stays down 5
//   minutes more, one timeout enough. Any answer but 429 and 5xx brings it up again. One warn line per change of state.
// - Logs: service, outcome and milliseconds only; never a URL, barcode or chemical name.
// - The loopback guard of the tests (ITEMLOGISTICS_NODE_OUTBOUND=loopback) lets a hop through only when the TCP peer is
//   loopback: a loopback URL, or any URL through a loopback proxy (the fake upstream of the contract run).
import { LOOKUP_HOLD_S, type ErrorCode } from '../../notify/rules.ts';
import type { Log } from '../../signin/store.ts';
import { allowed, errorCode, hop, parseUrl, REDIRECTS, resolveLocation, type Outbound } from './http.ts';
import { proxyHost } from './proxy.ts';

export type Service = 'openlibrary' | 'upcitemdb' | 'openfoodfacts' | 'pubchem';

export interface ServiceHost {
    /** Where its calls go: scheme, host and port. */
    readonly origin: string;
    /** Redirects may go to this domain and its subdomains, over https. */
    readonly domain: string;
}

export const SERVICES: Readonly<Record<Service, ServiceHost>> = {
    openlibrary: { origin: 'https://openlibrary.org', domain: 'openlibrary.org' },
    upcitemdb: { origin: 'https://api.upcitemdb.com', domain: 'upcitemdb.com' },
    openfoodfacts: { origin: 'https://world.openfoodfacts.org', domain: 'openfoodfacts.org' },
    pubchem: { origin: 'https://pubchem.ncbi.nlm.nih.gov', domain: 'ncbi.nlm.nih.gov' },
};

/** Why a call gave no answer. */
export type Failure = ErrorCode | 'budget' | 'down' | 'status' | 'too-big' | 'redirect';

export type Got =
    /** The service answered: its JSON, or undefined for an answer without data (a miss, or no JSON). */
    | { readonly answered: true; readonly status: number; readonly json: unknown }
    | { readonly answered: false; readonly failure: Failure };

export interface GetOptions {
    readonly headers?: Readonly<Record<string, string>>;
    /** A refresh: may call a service that is down, one such call per service at a time. */
    readonly probe?: boolean;
    /** JSON.parse's reviver for the answer; its context has the source text of a number (its lexeme). */
    readonly reviver?: Reviver;
}

export type Reviver = (key: string, value: unknown, context: { readonly source?: string }) => unknown;

export interface Lookups {
    /** The budget of one request, shared by its calls. */
    budget(): AbortSignal;
    /** GET of a path (with its query) of a service. Never rejects. */
    get(service: Service, path: string, signal: AbortSignal, options?: GetOptions): Promise<Got>;
    isDown(service: Service): boolean;
    /** The milliseconds its budgets and windows are counted on: what a request measures beside its budget reads them too. */
    now(): number;
    /** Milliseconds per second of its rules (1000; shorter in the tests): the writes of a lookup request follow it. */
    readonly second: number;
}

export interface LookupsOptions {
    readonly log: Log;
    readonly outbound?: Outbound;
    /** Milliseconds per second of the rules: 1000; the tests make the windows short. */
    readonly second?: number;
    /** Other origins for the tests. */
    readonly services?: Readonly<Record<Service, ServiceHost>>;
    /** The clock of the budgets and windows: performance.now; the tests set their own, which stands until they move it. */
    readonly now?: () => number;
    /** A signal that aborts after ms (the budget): AbortSignal.timeout, or the tests' clock. */
    readonly timeout?: (ms: number) => AbortSignal;
    /** Calls fn after ms (the end of a hold): a timer that does not keep the process alive, or the tests' clock. */
    readonly after?: (ms: number, fn: () => void) => void;
}

export const BUDGET_S = 10;
export const TIMEOUT_AFTER_S = 5;
export const DOWN_S = 300;
export const MAX_BODY_BYTES = 4 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const IN_FLIGHT = 3;
const AT_ONCE: ReadonlySet<Failure> = new Set(['dns', 'refused', 'unreachable', 'bad-port']);
const TWICE: ReadonlySet<Failure> = new Set(['reset', 'tls', 'timeout']);

/** At most n holders; a wait ends with the signal. */
class Slots {
    private free: number;
    private readonly waiting: (() => void)[] = [];
    constructor(n: number) {
        this.free = n;
    }
    /** Resolves with true when it had to wait for a freed slot. */
    acquire(signal: AbortSignal): Promise<boolean> {
        if (signal.aborted) return Promise.reject(signal.reason);
        if (this.free > 0) {
            this.free--;
            return Promise.resolve(false);
        }
        return new Promise((resolve, reject) => {
            const take = (): void => {
                signal.removeEventListener('abort', abort);
                resolve(true);
            };
            const abort = (): void => {
                this.waiting.splice(this.waiting.indexOf(take), 1);
                reject(signal.reason);
            };
            this.waiting.push(take);
            signal.addEventListener('abort', abort, { once: true });
        });
    }
    release(): void {
        const next = this.waiting.shift();
        if (next === undefined) this.free++;
        else next();
    }
}

interface State {
    down: boolean;
    downUntil: number;
    strikes: number;
    lastStrikeAt: number;
    probing: boolean;
}

/** A call this module ends itself: a redirect or a body it refuses, or the loopback guard. */
class Refused extends Error {
    readonly failure: Failure;
    constructor(failure: Failure) {
        super(failure);
        this.failure = failure;
    }
}

const inDomain = (host: string, domain: string): boolean => host === domain || host.endsWith(`.${domain}`);

export function createLookups(o: LookupsOptions): Lookups {
    const second = o.second ?? 1000;
    const outbound = o.outbound ?? 'any';
    const services = o.services ?? SERVICES;
    const slots = new Slots(IN_FLIGHT);
    const states = new Map<Service, State>();
    // When each budget() ends, for a call that waited for its slot
    const deadlines = new WeakMap<AbortSignal, number>();
    const state = (s: Service): State => {
        let st = states.get(s);
        if (st === undefined) states.set(s, (st = { down: false, downUntil: 0, strikes: 0, lastStrikeAt: -Infinity, probing: false }));
        return st;
    };
    const now = o.now ?? ((): number => performance.now());
    const timeout = o.timeout ?? ((ms: number): AbortSignal => AbortSignal.timeout(ms));
    const after = o.after ?? ((ms: number, fn: () => void): void => void setTimeout(fn, ms).unref());
    /** Its last counted call failed: a strike within 5 minutes, or down (also after the window, until an answer). */
    const suspect = (st: State): boolean => st.down || (st.strikes >= 1 && now() - st.lastStrikeAt <= DOWN_S * second);

    /** The loopback guard: the URL is loopback, or the hop goes through a loopback proxy. */
    const passes = (url: URL): boolean => {
        if (allowed(url, outbound)) return true;
        const proxy = proxyHost(url);
        return proxy !== null && allowed(new URL(`http://${proxy}/`), outbound);
    };

    async function call(service: Service, first: URL, signal: AbortSignal, headers: Record<string, string>, reviver?: Reviver): Promise<Got> {
        let url = first;
        for (let hops = 0; ; hops++) {
            if (!passes(url)) throw new Refused('blocked (test)');
            const res = await hop(url, { method: 'GET', headers, body: undefined, signal });
            if (REDIRECTS.has(res.status) && res.header('location') !== null) {
                res.discard();
                const next = resolveLocation(res.header('location')!, url);
                if (next === null || hops >= MAX_REDIRECTS || next.protocol !== 'https:' || !inDomain(next.hostname, services[service].domain))
                    throw new Refused('redirect');
                url = next;
                continue;
            }
            if (res.status < 200 || res.status > 299) {
                res.discard();
                // 429 and 5xx: no data and not cached, a failure that does not count (count() skips it)
                if (res.status === 429 || res.status >= 500) return { answered: false, failure: 'status' };
                return { answered: true, status: res.status, json: undefined };
            }
            const bytes = await res.bytes(MAX_BODY_BYTES);
            if (bytes === null) throw new Refused('too-big');
            let json: unknown;
            try {
                json = (JSON.parse as (text: string, reviver?: Reviver) => unknown)(new TextDecoder('utf-8').decode(bytes), reviver);
            } catch {
                json = undefined;
            }
            return { answered: true, status: res.status, json };
        }
    }

    function count(service: Service, st: State, got: Got): void {
        const at = now();
        if (got.answered) {
            st.strikes = 0;
            if (st.down) {
                st.down = false;
                o.log('warn', 'lookup service up', { event: 'lookup-up', service });
            }
            return;
        }
        const strike = TWICE.has(got.failure);
        if (!AT_ONCE.has(got.failure) && !strike) return;
        // A down service that fails again (a probe, or the first call after the window): 5 minutes more at once
        if (st.down) {
            st.strikes = 0;
            st.downUntil = at + DOWN_S * second;
            return;
        }
        if (strike && !(st.strikes >= 1 && at - st.lastStrikeAt <= DOWN_S * second)) {
            st.strikes = 1;
            st.lastStrikeAt = at;
            return;
        }
        st.strikes = 0;
        st.downUntil = at + DOWN_S * second;
        st.down = true;
        o.log('warn', 'lookup service down', { event: 'lookup-down', service, outcome: got.failure });
    }

    async function get(service: Service, path: string, signal: AbortSignal, options: GetOptions = {}): Promise<Got> {
        const started = now();
        const st = state(service);
        const done = (got: Got): Got => {
            const outcome = got.answered ? (got.json === undefined ? 'miss' : 'ok') : got.failure;
            o.log(outcome === 'down' ? 'debug' : 'info', 'lookup', { event: 'lookup', service, outcome, ms: Math.round(now() - started) });
            return got;
        };
        const url = parseUrl(`${services[service].origin}${path}`);
        if (url === null || url.origin !== new URL(services[service].origin).origin) return done({ answered: false, failure: 'invalid-url' });
        const probing = st.down && now() < st.downUntil;
        if (probing && (options.probe !== true || st.probing)) return done({ answered: false, failure: 'down' });
        if (probing) st.probing = true;
        // A probe the budget ended stays the probe until its slot is freed (the release timer clears the mark)
        let heldProbe = false;
        try {
            let waited: boolean;
            try {
                waited = await slots.acquire(signal);
            } catch {
                return done({ answered: false, failure: 'budget' });
            }
            const deadline = deadlines.get(signal);
            if (waited && suspect(st) && deadline !== undefined && deadline - now() < TIMEOUT_AFTER_S * second) {
                slots.release();
                return done({ answered: false, failure: 'budget' });
            }
            const inFlight = now();
            // When the budget ended the call: its abort event, not the later moment its rejection arrives here
            let ended: number | undefined;
            const end = (): void => void (ended = now());
            signal.addEventListener('abort', end, { once: true });
            let hold = false;
            let got: Got;
            try {
                got = await call(service, url, signal, { ...options.headers }, options.reviver);
            } catch (error) {
                if (error instanceof Refused) got = { answered: false, failure: error.failure };
                else if (signal.aborted) {
                    hold = true;
                    got = { answered: false, failure: (ended ?? now()) - inFlight >= TIMEOUT_AFTER_S * second ? 'timeout' : 'budget' };
                } else got = { answered: false, failure: errorCode(error) };
            } finally {
                signal.removeEventListener('abort', end);
                if (hold) {
                    heldProbe = probing;
                    after(LOOKUP_HOLD_S * second, () => {
                        slots.release();
                        if (heldProbe) st.probing = false;
                    });
                } else slots.release();
            }
            count(service, st, got);
            return done(got);
        } finally {
            if (probing && !heldProbe) st.probing = false;
        }
    }

    return {
        budget: () => {
            const signal = timeout(BUDGET_S * second);
            deadlines.set(signal, now() + BUDGET_S * second);
            return signal;
        },
        get,
        isDown: (service) => state(service).down && now() < state(service).downUntil,
        now,
        second,
    };
}
