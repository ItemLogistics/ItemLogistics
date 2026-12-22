// The address, scheme and host of a request (#65 step 12, PR 12b-2).
import type { IncomingMessage } from 'node:http';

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

/** What the connection itself says; the forwarded headers of a proxy are not read yet. */
export function requestAddress(incoming: IncomingMessage, _proxy: ProxySettings): RequestAddress {
    return {
        remote: incoming.socket.remoteAddress ?? '',
        scheme: 'encrypted' in incoming.socket ? 'https' : 'http',
        host: incoming.headers.host ?? '',
    };
}
