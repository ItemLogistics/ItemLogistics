// Whether a host name or address names this computer (#65 step 8i), the port of OwnAddress.cs, which the forgot page
// asks as before when no public base URL is set in Settings. matches() gets Uri.Host of net-uri.ts.
//   - An IP address (brackets trimmed, a zone such as %eth0 ignored, an IPv4-mapped IPv6 address as its IPv4 address)
//     counts when it is a loopback address or equal to an address of one of the computer's interfaces.
//   - A name counts when it is "localhost", the machine name, the machine name with ".local", or the machine name with
//     a domain of the computer (each without its outer dots); the case is ignored, as StringComparer.OrdinalIgnoreCase.
// The inputs, read on every call as .NET read them (NetworkInterface, IPGlobalProperties, Environment.MachineName on Linux):
//   - the machine name: the host name up to its first dot;
//   - the domains: the DNS suffix of /etc/resolv.conf (resolvSuffix, once for the interfaces, as each interface has
//     the same) and the NIS domain name of /proc/sys/kernel/domainname, "(none)" read as none;
//   - the addresses: every address of every interface, without its zone.
import { readFileSync } from 'node:fs';
import { isIPv6 } from 'node:net';
import { hostname, networkInterfaces } from 'node:os';
import { ipv6Bytes } from '../signin/address.ts';
import { isBlank } from '../signin/rules.ts';
import { ipv4Number } from './net-uri.ts';

const zoneless = (text: string): string => (text.includes('%') ? text.slice(0, text.indexOf('%')) : text);

/** The bytes of an IP address as IPAddress.TryParse reads one (an IPv4 address in any of its forms), or null. */
export function ipBytes(text: string): Uint8Array | null {
    const v4 = ipv4Number(text);
    if (v4 !== null) return Uint8Array.of(v4 >>> 24, (v4 >>> 16) & 0xff, (v4 >>> 8) & 0xff, v4 & 0xff);
    const v6 = zoneless(text);
    return isIPv6(v6) ? ipv6Bytes(v6) : null;
}

// IPAddress.IsLoopback: 127.0.0.0/8, or ::1
const isLoopback = (b: Uint8Array): boolean => (b.length === 4 ? b[0] === 127 : b.every((x, i) => x === (i === 15 ? 1 : 0)));
const isMapped = (b: Uint8Array): boolean => b.length === 16 && b.slice(0, 10).every((x) => x === 0) && b[10] === 0xff && b[11] === 0xff;
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

// String.Trim(char[]) and OrdinalIgnoreCase (each UTF-16 unit by its simple upper case)
const trimChars = (text: string, chars: string): string => {
    let start = 0;
    let end = text.length;
    while (start < end && chars.includes(text[start]!)) start++;
    while (end > start && chars.includes(text[end - 1]!)) end--;
    return text.slice(start, end);
};
const upper = (text: string): string => Array.from(text, (ch) => (ch.length === 1 && ch.toUpperCase().length === 1 ? ch.toUpperCase() : ch)).join('');

/** OwnAddress.Matches: names count only as the computer's name, alone or with a domain of its own. */
export function matches(host: string, machineName: string, domains: readonly (string | null)[], addresses: readonly Uint8Array[]): boolean {
    const bare = trimChars(host, '[]');
    let ip = ipBytes(bare);
    if (ip !== null) {
        if (isMapped(ip)) ip = ip.slice(12);
        return isLoopback(ip) || addresses.some((own) => same(own, ip!));
    }
    const names = [...domains.filter((d): d is string => d !== null && !isBlank(d)).map((d) => `${machineName}.${trimChars(d, '.')}`),
        'localhost', machineName, `${machineName}.local`];
    return names.some((name) => upper(name) === upper(bare));
}

/** Environment.MachineName on Linux: the host name up to its first dot. */
export const machineName = (name = hostname()): string => (name.includes('.') ? name.slice(0, name.indexOf('.')) : name);

/**
 * The DNS suffix .NET reads from /etc/resolv.conf (StringParsingHelpers.ParseDnsSuffixFromResolvConfFile, measured
 * with dotnet fsi): the first line that starts with "search" and a space or a tab; of the rest of that line up to its
 * end ("\n"; a "\r" stays), what follows its last tab, without a tab its last space. So of several search domains the
 * last one counts. A "domain" line is not read. No such line, or nothing after it: none.
 */
export function resolvSuffix(text: string): string {
    const start = text.search(/(^|\n)search[ \t]/);
    if (start < 0) return '';
    const from = (text[start] === '\n' ? start + 1 : start) + 'search '.length;
    const newline = text.indexOf('\n', from);
    const value = text.slice(from, newline < 0 ? text.length : newline);
    const tab = value.lastIndexOf('\t');
    return value.slice((tab >= 0 ? tab : value.lastIndexOf(' ')) + 1);
}

/** IPGlobalProperties.DomainName on Linux: the NIS domain name, "(none)" read as none. */
export function domainName(text: string): string {
    const value = text.replace(/\n$/, '');
    return value === '(none)' ? '' : value;
}

const readOr = (file: string): string => {
    try {
        return readFileSync(file, 'utf8');
    } catch {
        return '';
    }
};

/**
 * OwnAddress.IsThisComputer: the inputs read now, then matches(). When the interfaces cannot be read (a service without
 * netlink access), only the machine name and loopback count, as .NET's catch of NetworkInformationException did.
 */
export function isThisComputer(host: string, readInterfaces: typeof networkInterfaces = networkInterfaces): boolean {
    let found: ReturnType<typeof networkInterfaces>;
    try {
        found = readInterfaces();
    } catch {
        return matches(host, machineName(), [], []);
    }
    const interfaces = Object.values(found).flatMap((list) => list ?? []);
    const domains = [...(interfaces.length > 0 ? [resolvSuffix(readOr('/etc/resolv.conf'))] : []), domainName(readOr('/proc/sys/kernel/domainname'))];
    const addresses = interfaces.map((a) => ipBytes(a.address)).filter((b): b is Uint8Array => b !== null);
    return matches(host, machineName(), domains, addresses);
}
