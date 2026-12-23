// The address, scheme and host of a request (#65 step 12, PR 12b-2), and which of its headers the app gets.
//
// Behind a proxy X-Forwarded-For, -Proto and -Host count, as ASP.NET's forwarded headers step read them:
//   - Only the last entry of each, and only when the sender's address is in the list of trusted ones, or that list has
//     no address. A sender whose address is not known is not in the list. The three need not have the same number of
//     entries.
//   - An entry is what stands between two commas outside quotes; empty ones do not count, one pair of quotes goes.
//   - An address may have a port ("192.0.2.1:4711", "[2001:db8::9]:4711"). When it cannot be read, scheme and host do
//     not count either; when there is none, they do.
//   - A scheme or host that is not well formed does not count.
//   - A scheme other than https, whatever it is, counts as http.
import type { IncomingMessage } from 'node:http';
import type { Socket } from 'node:net';
import { networkInterfaces } from 'node:os';
import { dottedIpv4, formatIpv6, ipv4Number } from '../lib/net-uri.ts';
import { ipv6Bytes } from '../signin/address.ts';
import { shownPath } from './match.ts';
import type { Step } from './pipeline.ts';

export interface ProxySettings {
    readonly enabled: boolean;
    readonly redirectToTls: boolean;
    /** The senders whose forwarded headers count; empty: every sender */
    readonly trusted: readonly string[];
}

export interface RequestAddress {
    /** The client's address, "" when the connection has none */
    readonly remote: string;
    readonly scheme: 'http' | 'https';
    /** The Host header, with its port */
    readonly host: string;
}

/** An address in one form, or null: an IPv4 address dotted, also a mapped one; an IPv6 address with its zone (%eth0 or %2), if any. */
function plainAddress(text: string): string | null {
    const v4 = ipv4Number(text);
    if (v4 !== null) return dottedIpv4(v4);
    const inner = /^\[(.*)\]$/.exec(text)?.[1] ?? text;
    const zone = /%[A-Za-z0-9._-]*$/.exec(inner)?.[0] ?? '';
    const bytes = ipv6Bytes(inner.slice(0, inner.length - zone.length));
    return bytes === null ? null : formatIpv6(bytes).replace(/^::ffff:(?=\d+\.)/, '') + zone;
}

// The zone of a sender is the name of an interface; in the list it may also be the number of that interface
function withZoneNumber(address: string, interfaces: typeof networkInterfaces): string {
    const [ip, zone] = address.split('%') as [string, string?];
    if (zone === undefined) return address;
    const found = Object.entries(interfaces()).find(([name]) => name === zone)?.[1]?.find((a) => a.family === 'IPv6' && a.scopeid > 0);
    const number = found?.family === 'IPv6' ? found.scopeid : /^\d*$/.test(zone) ? Number(zone) : zone;
    return number === 0 ? ip : `${ip}%${number}`;
}

/** An address with or without a port, or null. Its zone goes: it means something on the proxy's computer only. */
function endpoint(text: string): string | null {
    const colon = text.lastIndexOf(':');
    const hasPort = colon > 0 && (text[colon - 1] === ']' || text.indexOf(':') === colon);
    if (hasPort && !(/^\d+$/.test(text.slice(colon + 1)) && Number(text.slice(colon + 1)) <= 65535)) return null;
    return plainAddress(hasPort ? text.slice(0, colon) : text)?.replace(/%.*/, '') ?? null;
}

/** The last entry of a header that may come more than once; "" when it has none. */
function lastEntry(incoming: IncomingMessage, name: string): string {
    const entries = (incoming.headersDistinct[name] ?? []).flatMap((line) => line.match(/(?:"[^"]*"?|[^",])+/g) ?? [])
        .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1')).filter((entry) => entry !== '');
    return entries.at(-1) ?? '';
}

/** Whether a Host value is well formed: a name or an address, with or without a port of digits. "" is not. */
export const isHost = (text: string): boolean => /^(?:[A-Za-z0-9!$&'()\-._~]+|\[[0-9A-Fa-f:.]{3,}\])(?::[0-9]+)?$/.test(text);

/**
 * For the 'connection' event of a server, 'secureConnection' of one with TLS: Node asks the system for the client's
 * address when it is first read, and keeps it. Once the client has reset the connection there is none any more, though its
 * request is still answered.
 */
export const keepAddress = (socket: Socket): void => void socket.remoteAddress;

/** The client's address, the scheme and the host: what the connection says, or what a trusted proxy says instead. */
export function requestAddress(incoming: IncomingMessage, proxy: ProxySettings, interfaces = networkInterfaces): RequestAddress {
    const remote = incoming.socket.remoteAddress ?? '';
    const own: RequestAddress = { remote, scheme: 'encrypted' in incoming.socket ? 'https' : 'http', host: incoming.headers.host ?? '' };
    if (!proxy.enabled) return own;
    const trusted = proxy.trusted.map(plainAddress).filter((a) => a !== null);
    if (trusted.length > 0) {
        const sender = plainAddress(remote);
        if (sender === null || !trusted.some((a) => withZoneNumber(a, interfaces) === withZoneNumber(sender, interfaces))) return own;
    }
    const client = lastEntry(incoming, 'x-forwarded-for');
    const address = endpoint(client);
    if (client !== '' && address === null) return own;
    const scheme = lastEntry(incoming, 'x-forwarded-proto');
    const host = lastEntry(incoming, 'x-forwarded-host');
    return {
        remote: address ?? remote,
        scheme: /^[A-Za-z0-9+\-.]+$/.test(scheme) ? (scheme.toLowerCase() === 'https' ? 'https' : 'http') : own.scheme,
        host: isHost(host) ? host : own.host,
    };
}

/** Behind a proxy that asks for it: what did not come over TLS goes to the same address with https, but for /health. */
export const redirectToTls: Step = ({ address, path, query }, { info }) => {
    if (!info.proxy.enabled || !info.proxy.redirectToTls || address.scheme === 'https') return null;
    const shown = shownPath(path);
    if (shown.toLowerCase() === '/health') return null;
    return new Response(null, { status: 302, headers: { Location: `https://${address.host}${shown}${query}`, 'Content-Length': '0' } });
};

/** An internal header: never taken from a client, never passed on from an answer of the app. */
export const isInternal = (name: string): boolean => /^x[-_]internal[-_]/i.test(name);

/** A header a client may not pass to the app: the front alone sets the internal ones and reads those of a proxy. */
export const isKeptFromApp = (name: string): boolean => isInternal(name) || /^(?:x[-_](?:forwarded|original)[-_]|forwarded$)/i.test(name);

/**
 * The client's headers for the app, from incoming.rawHeaders. A key header that comes more than once is joined with a
 * comma, empty values left out; every other header as Headers joins it.
 */
export function clientHeaders(raw: readonly string[]): Headers {
    const headers = new Headers();
    const keys = new Map<string, string[]>([['x-api-key', []], ['authorization', []]]);
    for (let i = 0; i + 1 < raw.length; i += 2) {
        const name = raw[i]!;
        if (isKeptFromApp(name)) continue;
        headers.append(name, raw[i + 1]!);
        keys.get(name.toLowerCase())?.push(raw[i + 1]!);
    }
    for (const [name, values] of keys) if (values.length > 1) headers.set(name, values.filter((v) => v !== '').join(','));
    return headers;
}
