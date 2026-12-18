// Names for the local CA (docs/offline-updates.md, section 7.2): DNS names and IP addresses as a server certificate
// may carry them, the name constraints of the CA, and the server's own names as defaults.
import { isIPv4, isIPv6 } from 'node:net';

/** A name or address the certificate tool refuses; the message says why, for the admin. */
export class NameRefused extends Error {}

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * A DNS name in the form the certificates carry: lower case, labels of a-z, 0-9 and "-" (not first or last), at most
 * 63 characters each and 253 in all, no wildcard, no final dot, not all digits and dots (that is an address).
 */
export function dnsName(text: string): string {
    const name = text.toLowerCase();
    if (name.includes('*')) throw new NameRefused(`${JSON.stringify(text)}: wildcards are not issued`);
    if (name.length === 0 || name.length > 253) throw new NameRefused(`${JSON.stringify(text)}: a DNS name has 1 to 253 characters`);
    if (!name.split('.').every((label) => LABEL.test(label))) {
        throw new NameRefused(`${JSON.stringify(text)}: each label of a DNS name is 1 to 63 of a-z, 0-9 and "-" (not first or last)`);
    }
    if (/^[0-9.]+$/.test(name)) throw new NameRefused(`${JSON.stringify(text)}: an address, not a DNS name (give it with --ip)`);
    return name;
}

function ipv4Bytes(text: string): Buffer {
    return Buffer.from(text.split('.').map(Number));
}

function ipv6Bytes(text: string): Buffer {
    let head = text;
    let tail = '';
    const gap = text.indexOf('::');
    if (gap >= 0) {
        head = text.slice(0, gap);
        tail = text.slice(gap + 2);
    }
    const words = (part: string): number[] => {
        if (part === '') return [];
        const out: number[] = [];
        for (const word of part.split(':')) {
            if (word.includes('.')) {
                const v4 = ipv4Bytes(word);
                out.push(v4[0]! * 256 + v4[1]!, v4[2]! * 256 + v4[3]!);
            } else out.push(parseInt(word, 16));
        }
        return out;
    };
    const first = words(head);
    const last = words(tail);
    const all = gap >= 0 ? [...first, ...Array<number>(8 - first.length - last.length).fill(0), ...last] : first;
    const bytes = Buffer.alloc(16);
    all.forEach((w, i) => bytes.writeUInt16BE(w, i * 2));
    return bytes;
}

/** The 4 or 16 bytes of an IPv4 or IPv6 address (no zone, no prefix). */
export function ipAddress(text: string): Buffer {
    if (isIPv4(text)) return ipv4Bytes(text);
    if (isIPv6(text) && !text.includes('%')) return ipv6Bytes(text);
    throw new NameRefused(`${JSON.stringify(text)}: not an IPv4 or IPv6 address`);
}

/** An address as text: dotted for IPv4, the shortest RFC 5952 form for IPv6. */
export function ipText(bytes: Buffer): string {
    if (bytes.length === 4) return [...bytes].join('.');
    if (bytes.length !== 16) throw new Error('an address has 4 or 16 bytes');
    const words = Array.from({ length: 8 }, (_, i) => bytes.readUInt16BE(i * 2));
    let best = -1;
    let bestLength = 1;
    for (let i = 0; i < 8;) {
        if (words[i] !== 0) {
            i++;
            continue;
        }
        let j = i;
        while (j < 8 && words[j] === 0) j++;
        if (j - i > bestLength) {
            best = i;
            bestLength = j - i;
        }
        i = j;
    }
    const hex = words.map((w) => w.toString(16));
    if (best < 0) return hex.join(':');
    return `${hex.slice(0, best).join(':')}::${hex.slice(best + bestLength).join(':')}`;
}

/** An address range of the name constraints: the address and the mask, both 4 or 16 bytes. */
export interface IpRange {
    readonly address: Buffer;
    readonly mask: Buffer;
}

function range(text: string): IpRange {
    const [address = '', prefix = ''] = text.split('/');
    const bytes = ipAddress(address);
    const mask = Buffer.alloc(bytes.length);
    for (let bit = 0; bit < Number(prefix); bit++) mask[bit >> 3]! |= 0x80 >> (bit & 7);
    return { address: bytes, mask };
}

/** The private address blocks a local CA may issue for: 10/8, 172.16/12, 192.168/16 and fc00::/7. */
export const PRIVATE_RANGES: readonly IpRange[] = ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', 'fc00::/7'].map(range);

export const rangeText = (r: IpRange): string => {
    let prefix = 0;
    for (const b of r.mask) for (let bit = 7; bit >= 0; bit--) if (b & (1 << bit)) prefix++;
    return `${ipText(r.address)}/${prefix}`;
};

export const inRange = (ip: Buffer, r: IpRange): boolean =>
    ip.length === r.address.length && ip.every((b, i) => (b & r.mask[i]!) === (r.address[i]! & r.mask[i]!));

/** Whether a DNS name lies inside one of the permitted names: the name itself or a name below it. */
export const dnsPermitted = (name: string, permitted: readonly string[]): boolean =>
    permitted.some((p) => name === p || name.endsWith(`.${p}`));

/** The network interfaces as os.networkInterfaces() gives them, reduced to what is used here. */
export type Interfaces = Record<string, readonly { address: string; family: string | number; internal: boolean }[] | undefined>;

/** Container and virtual machine bridges hold no clients (as install.sh's air-gap ranges skip them). */
const BRIDGE = /^(docker[0-9]|br-|veth|virbr)/;

export interface HostFacts {
    /** os.hostname(). */
    readonly hostname: string;
    /** The text of /etc/hosts, or null. */
    readonly hosts: string | null;
    readonly interfaces: Interfaces;
}

export interface DefaultNames {
    /** The short host name (first label). */
    readonly shortName: string | null;
    /** The fully qualified name from /etc/hosts (a name there that starts with the short name and a dot). */
    readonly fqdn: string | null;
    /** The server's addresses outside loopback, link-local and container bridges, as text. */
    readonly addresses: readonly string[];
    /** What was left out, and why. */
    readonly skipped: readonly string[];
}

function valid(text: string): string | null {
    try {
        return dnsName(text);
    } catch {
        return null;
    }
}

/** The server's own names and addresses: what `cert init` and `cert issue` take when no name is given. */
export function defaultNames(host: HostFacts): DefaultNames {
    const skipped: string[] = [];
    const short = valid(host.hostname.split('.')[0] ?? '');
    if (short === null) skipped.push(`host name ${JSON.stringify(host.hostname)} (not a valid DNS label)`);
    let fqdn = host.hostname.includes('.') ? valid(host.hostname) : null;
    if (fqdn === null && short !== null && host.hosts) {
        for (const line of host.hosts.split('\n')) {
            const words = line.replace(/#.*/, '').trim().split(/\s+/).slice(1);
            if (!words.some((w) => w.toLowerCase() === short || w.toLowerCase().startsWith(`${short}.`))) continue;
            fqdn = words.map((w) => valid(w)).find((w): w is string => w !== null && w.startsWith(`${short}.`)) ?? null;
            if (fqdn) break;
        }
    }
    const addresses: string[] = [];
    for (const [name, list] of Object.entries(host.interfaces)) {
        for (const entry of list ?? []) {
            if (entry.internal) continue;
            const address = entry.address.split('%')[0]!;
            let bytes: Buffer;
            try {
                bytes = ipAddress(address);
            } catch {
                continue;
            }
            if (BRIDGE.test(name)) skipped.push(`${address} (${name}: a container or VM bridge)`);
            else if (!PRIVATE_RANGES.some((r) => inRange(bytes, r))) skipped.push(`${address} (${name}: outside the private ranges)`);
            else if (!addresses.includes(ipText(bytes))) addresses.push(ipText(bytes));
        }
    }
    return { shortName: short, fqdn, addresses, skipped };
}
