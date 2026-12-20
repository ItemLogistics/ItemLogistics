// The proxy of the notifications (#65 step 6), read from the environment as .NET's HttpClient read it on Linux
// (HttpEnvironmentProxy): http_proxy, else HTTP_PROXY (under CGI, GATEWAY_INTERFACE set, only http_proxy) for http;
// https_proxy, else HTTPS_PROXY for https; all_proxy, else ALL_PROXY for either one that is missing; no_proxy, else
// NO_PROXY. A value without a scheme counts as http://. A value that does not parse is left out and the next variable
// is read, as HttpClient left out what it could not parse. A SOCKS value (socks4, socks4a, socks5, socks5h) that
// HttpClient could read (a host, a port of 0 to 65535 if any) ends the search for its protocol, as in HttpClient, which
// used it: Node cannot, so that protocol goes direct; one it could not read is left out like any other. A change to
// announce in 6c's release notes: under .NET a SOCKS proxy worked. Each value left out is named in one warning, never
// with its value, which may hold a password.
//
// The choice is made here for each hop (via), not by Node's own proxy of the environment, as HttpClient made it: an
// https request goes through the https proxy or direct (Node's would send it through the http proxy when only that is
// set), and NO_PROXY is matched by bypassed below (undici and Node's core read it in two other ways). node:http and
// node:https get an agent of the proxy, fetch a dispatcher of it when this Node gives one (dispatcherOf); a proxied hop
// without a dispatcher goes through node:http(s) (http.ts), never direct. A direct hop gets neither. Node's --use-env-proxy
// is not used: it stops the whole server before its first line on a value such as "proxy:3128", which HttpClient took
// as http://proxy:3128.
import { Agent as HttpAgent, setGlobalProxyFromEnv } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import { BlockList, isIP } from 'node:net';
import type { Log } from '../../signin/store.ts';

type Env = Readonly<Record<string, string | undefined>>;

/** The proxies read (as URLs), the NO_PROXY value, and the variables left out. */
export interface ProxyEnv {
    readonly env: { HTTP_PROXY?: string; HTTPS_PROXY?: string; NO_PROXY?: string };
    readonly ignored: readonly string[];
}

const SOCKS = /^socks(4|4a|5|5h):\/\//i;

/**
 * Whether HttpClient could read a SOCKS value (HttpEnvironmentProxy.GetUriFromString): after the scheme and the user
 * information (up to the last '@'), a host, and after the last ':' outside an IPv6 address the digits of a port that
 * fits 16 bits (characters after the digits are cut off). A value it could not read did not end the search.
 */
function socksReadable(value: string): boolean {
    const rest = value.replace(SOCKS, '');
    const hostPort = rest.slice(rest.lastIndexOf('@') + 1);
    const colon = hostPort.lastIndexOf(':');
    if (colon < 0 || colon < hostPort.indexOf(']')) return hostPort !== '';
    const digits = hostPort.slice(colon + 1).match(/^[0-9]*/)?.[0] ?? '';
    return colon > 0 && digits !== '' && Number(digits) <= 65535;
}

/** A proxy URL as HttpClient took it: http:// when there is no scheme; null for one it cannot use. */
export function proxyUrl(value: string): string | null {
    const scheme = value.match(/^([A-Za-z][A-Za-z0-9+.-]*):\/\//)?.[1]?.toLowerCase();
    if (scheme !== undefined && scheme !== 'http' && scheme !== 'https') return null;
    const text = scheme === undefined ? `http://${value}` : value;
    if (!URL.canParse(text)) return null;
    const url = new URL(text);
    try {
        // Node decodes the user information of a proxy URL and fails on a bad escape
        decodeURIComponent(url.username);
        decodeURIComponent(url.password);
    } catch {
        return null;
    }
    return url.hostname === '' ? null : url.href;
}

export function proxyEnv(env: Env): ProxyEnv {
    const ignored: string[] = [];
    // The first value that parses; null after a SOCKS value HttpClient could read, which ends the search for its protocol
    const pick = (...names: string[]): string | null | undefined => {
        for (const name of names) {
            const value = env[name];
            if (value === undefined || value === '') continue;
            const url = proxyUrl(value);
            if (url !== null) return url;
            ignored.push(name);
            if (SOCKS.test(value) && socksReadable(value)) return null;
        }
        return undefined;
    };
    const http = pick(...(env['GATEWAY_INTERFACE'] === undefined ? ['http_proxy', 'HTTP_PROXY'] : ['http_proxy']));
    const https = pick('https_proxy', 'HTTPS_PROXY');
    const all = http === undefined || https === undefined ? pick('all_proxy', 'ALL_PROXY') : undefined;
    const forHttp = http === undefined ? all : http;
    const forHttps = https === undefined ? all : https;
    const noProxy = env['no_proxy'] ?? env['NO_PROXY'];
    const out: ProxyEnv['env'] = {};
    if (typeof forHttp === 'string') out.HTTP_PROXY = forHttp;
    if (typeof forHttps === 'string') out.HTTPS_PROXY = forHttps;
    if (noProxy !== undefined) out.NO_PROXY = noProxy;
    return { env: out, ignored };
}

/** NO_PROXY as HttpClient read it: host names and domains in lower case, and address ranges. */
export interface Bypass {
    readonly names: readonly string[];
    readonly ranges: BlockList | null;
}

// An entry "<address>/<prefix length>" is a range, as .NET's IPNetwork.TryParse reads one (bits past the prefix count
// as zero); null for any other entry.
function range(entry: string): { address: string; prefix: number; family: 'ipv4' | 'ipv6' } | null {
    const slash = entry.lastIndexOf('/');
    if (slash < 0) return null;
    const address = entry.slice(0, slash).replace(/^\[(.*)\]$/, '$1');
    const bits = entry.slice(slash + 1);
    const version = isIP(address);
    if (version === 0 || !/^[0-9]+$/.test(bits) || Number(bits) > (version === 4 ? 32 : 128)) return null;
    return { address, prefix: Number(bits), family: version === 4 ? 'ipv4' : 'ipv6' };
}

/** NO_PROXY split at ',' with each entry trimmed, as HttpClient split it. */
export function bypassList(value: string | undefined): Bypass {
    const names: string[] = [];
    let ranges: BlockList | null = null;
    for (const entry of (value ?? '').split(',').map((e) => e.trim()).filter((e) => e !== '')) {
        const r = range(entry);
        if (r === null) {
            names.push(entry.toLowerCase());
            continue;
        }
        ranges ??= new BlockList();
        ranges.addSubnet(r.address, r.prefix, r.family);
    }
    return { names, ranges };
}

/**
 * Whether a host (URL.hostname: lower case, an IPv6 address in brackets) is left out of the proxy, as HttpClient
 * matched it: an entry with a leading '.' matches that domain and every name below it; a range matches an address in
 * it; any other entry matches only the same host. The port plays no part, and an entry with a port ("host:8080") or a
 * wildcard ("*", "*.example.com") matches no host, as in HttpClient.
 */
export function bypassed(host: string, bypass: Bypass): boolean {
    for (const entry of bypass.names) {
        if (entry.startsWith('.') ? host === entry.slice(1) || host.endsWith(entry) : host === entry) return true;
    }
    if (bypass.ranges === null) return false;
    const address = host.replace(/^\[(.*)\]$/, '$1');
    const version = isIP(address);
    return version !== 0 && bypass.ranges.check(address, version === 4 ? 'ipv4' : 'ipv6');
}

/**
 * How one hop goes: through a proxy with its agent (node:http or node:https) and, when this Node gives one, its
 * dispatcher (fetch); direct: neither.
 */
export interface Via {
    readonly dispatcher?: object;
    readonly agent?: HttpAgent;
}

interface Proxied {
    readonly dispatcher?: object;
    readonly agent: HttpAgent;
    /** The proxy's URL, for the loopback guard of the lookups (get.ts); never logged, it may hold a password. */
    readonly proxy: string;
}

interface Routes {
    readonly http: Proxied | null;
    readonly https: Proxied | null;
    readonly bypass: Bypass;
}

const DIRECT: Routes = { http: null, https: null, bypass: bypassList(undefined) };
let routes: Routes = DIRECT;

/** The way of a hop to this URL: through the proxy of its protocol unless NO_PROXY leaves its host out. */
export function via(url: URL): Via {
    const proxied = url.protocol === 'http:' ? routes.http : routes.https;
    return proxied === null || bypassed(url.hostname, routes.bypass) ? {} : { dispatcher: proxied.dispatcher, agent: proxied.agent };
}

/** The host of the proxy a hop to this URL goes through (URL.hostname), or null when it goes direct. */
export function proxyHost(url: URL): string | null {
    const proxied = url.protocol === 'http:' ? routes.http : routes.https;
    return proxied === null || bypassed(url.hostname, routes.bypass) ? null : new URL(proxied.proxy).hostname;
}

// fetch's dispatcher for one proxy, for every protocol and host: the one Node's setGlobalProxyFromEnv makes, taken
// from undici's global slot (Node 26) before the default is put back; undefined when the slot holds none (a later
// Node may keep it elsewhere): the proxy's hops then go through node:http(s), which needs only the agents.
const GLOBAL_DISPATCHER = Symbol.for('undici.globalDispatcher.1');
function dispatcherOf(proxy: string, slot: symbol): object | undefined {
    const restore = setGlobalProxyFromEnv({ HTTP_PROXY: proxy, HTTPS_PROXY: proxy, NO_PROXY: '' });
    try {
        const made = (globalThis as Record<symbol, unknown>)[slot] as { dispatch?: unknown } | undefined;
        return typeof made?.dispatch === 'function' ? made : undefined;
    } finally {
        restore();
    }
}

const NAMES = ['http_proxy', 'HTTP_PROXY', 'https_proxy', 'HTTPS_PROXY', 'all_proxy', 'ALL_PROXY', 'no_proxy', 'NO_PROXY'];

/**
 * Sets the proxy of this process's notifications (env is process.env, whose proxy variables are replaced by what was
 * read, for the programs it starts); a value left out is said once, at warn, and so is a proxy fetch cannot use (slot:
 * where undici keeps its global dispatcher; another one only in the tests).
 */
export function useProxy(env: Record<string, string | undefined>, log: Log, slot: symbol = GLOBAL_DISPATCHER): void {
    const { env: proxy, ignored } = proxyEnv(env);
    for (const variable of ignored) log('warn', 'a proxy variable is left out: it is no http or https URL', { event: 'notify-proxy', variable });
    for (const name of NAMES) delete env[name];
    Object.assign(env, proxy);
    routes = DIRECT;
    try {
        const made = new Map<string, object | undefined>();
        let missing = false;
        const dispatcher = (p: string): { dispatcher?: object } => {
            if (!made.has(p)) made.set(p, dispatcherOf(p, slot));
            const d = made.get(p);
            missing ||= d === undefined;
            return d === undefined ? {} : { dispatcher: d };
        };
        // Without Node's time limit of 5 s on an idle socket: the send's own time limit counts (http.ts)
        const options = { keepAlive: true, scheduling: 'lifo' } as const;
        const http = proxy.HTTP_PROXY, https = proxy.HTTPS_PROXY;
        routes = {
            http: http === undefined ? null : { ...dispatcher(http), agent: new HttpAgent({ ...options, proxyEnv: { HTTP_PROXY: http } }), proxy: http },
            https: https === undefined ? null : { ...dispatcher(https), agent: new HttpsAgent({ ...options, proxyEnv: { HTTPS_PROXY: https } }), proxy: https },
            bypass: bypassList(proxy.NO_PROXY),
        };
        if (missing) log('warn', 'fetch cannot use the proxy: its requests go through node:http(s)', { event: 'notify-proxy', error: 'ERR_PROXY_DISPATCHER' });
    } catch (error) {
        // The message could name the proxy with its password: only the code
        routes = DIRECT;
        log('warn', 'the proxy is not used', { event: 'notify-proxy', error: String((error as { code?: unknown }).code ?? 'error') });
    }
}
