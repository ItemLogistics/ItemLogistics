// The network address the sign-in brake counts a try under (#65 step 8h, brake.ts): the client's address as the .NET
// app saw it after its forwarded-headers step (the shell context's "client"), in one form per client:
//   - the zone the .NET app writes after a link-local address (fe80::1%2) is cut off first;
//   - an IPv4 address counts by itself, also when it comes as an IPv4-mapped IPv6 address (::ffff:192.0.2.1);
//   - an IPv6 address of the local network counts by its full address: link-local (fe80::/10), unique local
//     (fc00::/7) and every address inside one of the server's own IPv6 prefixes (its interfaces, read at most once a
//     minute). On a LAN every client shares the LAN's /64, so the /64 there would make the whole office one client;
//   - any other IPv6 address counts by its /64, as one home or host on the internet has a whole /64 to rotate through;
//   - an empty or unreadable value counts as the one key "unknown", with a warning at most once an hour.
import { isIPv4, isIPv6 } from 'node:net';
import { networkInterfaces } from 'node:os';
import type { Log } from './store.ts';

export const UNKNOWN = 'unknown';

/** An address of one of the server's interfaces with its prefix length ("fe80::1/64"), as os.networkInterfaces gives it. */
export type Interfaces = () => readonly string[];

/** Every IPv6 address of the server's interfaces with its prefix length. */
export const ownInterfaces: Interfaces = () => Object.values(networkInterfaces()).flatMap((list) =>
    (list ?? []).filter((a) => a.family === 'IPv6' && a.cidr !== null).map((a) => a.cidr!));

/** The 16 bytes of an IPv6 address (a dotted IPv4 tail allowed), or null. */
export function ipv6Bytes(text: string): Uint8Array | null {
    if (!isIPv6(text)) return null;
    let rest = text;
    const tail: number[] = [];
    const dotted = rest.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
    if (dotted !== null) {
        rest = dotted[1]!.endsWith('::') ? dotted[1]! : dotted[1]!.slice(0, -1);
        for (const part of dotted[2]!.split('.')) tail.push(Number(part));
    }
    const [head, after] = rest.includes('::') ? rest.split('::') as [string, string] : [rest, null];
    const groups = (s: string): number[] => (s === '' ? [] : s.split(':').map((g) => parseInt(g, 16)));
    const front = groups(head);
    const back = after === null ? [] : groups(after);
    const words = 8 - tail.length / 2;
    const all = after === null ? front : [...front, ...new Array<number>(words - front.length - back.length).fill(0), ...back];
    if (all.length !== words) return null;
    const bytes = new Uint8Array(16);
    all.forEach((w, i) => { bytes[2 * i] = w >> 8; bytes[2 * i + 1] = w & 0xff; });
    tail.forEach((b, i) => { bytes[2 * words + i] = b; });
    return bytes;
}

const hex = (bytes: Uint8Array, words: number): string =>
    Array.from({ length: words }, (_, i) => ((bytes[2 * i]! << 8) | bytes[2 * i + 1]!).toString(16)).join(':');
/** The short form of an IPv6 address (RFC 5952, as the URL parser writes it: "2001:db8::9"), for the log line. */
const short = (full: string): string => new URL(`http://[${full}]/`).hostname.slice(1, -1);

/** Whether the first `bits` bits of two addresses are equal. */
function samePrefix(a: Uint8Array, b: Uint8Array, bits: number): boolean {
    for (let i = 0; i < 16 && bits > 0; i++, bits -= 8) {
        const mask = bits >= 8 ? 0xff : (0xff << (8 - bits)) & 0xff;
        if ((a[i]! & mask) !== (b[i]! & mask)) return false;
    }
    return true;
}

export interface Client {
    /** What the brake counts under: "192.0.2.1", "2001:db8:1:2::/64", the full IPv6 address, or "unknown" */
    readonly key: string;
    /** The address alone, for the log line: the client's address (IPv6 in its short form), or "unknown" */
    readonly address: string;
}

/** Turns the shell context's client address into the brake's key, with the server's own prefixes cached a minute. */
export class ClientAddresses {
    private prefixes: { bytes: Uint8Array; bits: number }[] = [];
    private readAt = -Infinity;

    private unknownWarned = -Infinity;

    private readonly options: { readonly interfaces?: Interfaces; readonly now?: () => number; readonly log?: Log };

    constructor(options: { readonly interfaces?: Interfaces; readonly now?: () => number; readonly log?: Log } = {}) {
        this.options = options;
    }

    private clock(): number {
        return (this.options.now ?? performance.now.bind(performance))();
    }

    private own(): { bytes: Uint8Array; bits: number }[] {
        const now = this.clock();
        if (now - this.readAt >= 60_000) {
            this.readAt = now;
            this.prefixes = (this.options.interfaces ?? ownInterfaces)().flatMap((cidr) => {
                const [address, bits] = cidr.split('/');
                const bytes = ipv6Bytes((address ?? '').split('%')[0]!);
                const n = Number(bits);
                return bytes === null || !Number.isInteger(n) || n < 0 || n > 128 ? [] : [{ bytes, bits: n }];
            });
        }
        return this.prefixes;
    }

    of(client: string): Client {
        const text = client.split('%')[0]!.trim().toLowerCase();
        if (isIPv4(text)) return { key: text, address: text };
        const bytes = ipv6Bytes(text);
        if (bytes === null) {
            const now = this.clock();
            if (now - this.unknownWarned >= 3_600_000) {
                this.unknownWarned = now;
                this.options.log?.('warn', 'sign-in brake: a request came without a readable client address; such requests share one count',
                    { event: 'signin-brake-address' });
            }
            return { key: UNKNOWN, address: UNKNOWN };
        }
        if (bytes.slice(0, 10).every((b) => b === 0) && bytes[10] === 0xff && bytes[11] === 0xff) {
            const v4 = Array.from(bytes.slice(12)).join('.');
            return { key: v4, address: v4 };
        }
        const full = hex(bytes, 8);
        const local = (bytes[0] === 0xfe && (bytes[1]! & 0xc0) === 0x80) || (bytes[0]! & 0xfe) === 0xfc
            || this.own().some((p) => samePrefix(bytes, p.bytes, p.bits));
        return { key: local ? full : `${hex(bytes, 4)}::/64`, address: short(full) };
    }
}
