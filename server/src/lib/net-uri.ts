// The request's own address as the .NET app took it for a reset link (#65 step 8i): Uri.TryCreate($"{scheme}://{host}")
// of the Host value, else http://invalid (ForgotPassword.cshtml.cs before), then GetLeftPart(UriPartial.Authority) for
// the link and Uri.Host for the check of own-address.ts. The parser covers what Kestrel lets through as a Host value
// (HttpUtilities.IsHostHeaderValid: a name of letters, digits and !$&'()-._~, or an IPv6 literal in brackets, each
// with an optional port of digits); anything else counts as a value that does not parse. Measured against System.Uri
// (dotnet fsi, 2026-12-21; the table is in reset-mail.test.ts and own-address.test.ts):
//   - a name is lower-cased and keeps a trailing dot; one with !$&'()~ or an empty label does not parse, nor one whose
//     first label is all digits with a label over 63 characters or starting with - or _;
//   - an IPv4 address in any form .NET's IPv4 parser takes (127.1, 0x7f.0.0.1, 017.0.0.1, 2130706433) is written
//     dotted; a part it refuses (08, 0x, 256 as the last of four) makes the text a name;
//   - an IPv6 literal is written as .NET writes it (lower case, the longest run of two or more zero groups as ::, the
//     first of equal runs, an IPv4 tail for the compatible, mapped, SIIT and ISATAP forms);
//   - the scheme's default port (80, 443) is dropped, a port above 65535 does not parse, leading zeros go.
import { isIPv6 } from 'node:net';
import { ipv6Bytes } from '../signin/address.ts';

export interface Authority {
    /** GetLeftPart(UriPartial.Authority): scheme, host and a port that is not the default */
    readonly left: string;
    /** Uri.Host: a name in lower case, an IPv4 address dotted, an IPv6 address in brackets */
    readonly host: string;
}

/** What the page used when the address did not parse. */
export const INVALID: Authority = { left: 'http://invalid', host: 'invalid' };

const MAX_IPV4 = 0xffffffff;
const DIGIT = /^[0-9]$/;

/**
 * An IPv4 address as .NET reads one (IPv4AddressHelper.ParseNonCanonical, also IPAddress.TryParse): one to four parts,
 * each decimal, octal (leading 0) or hexadecimal (0x); the last part fills the bytes left. null when it is none.
 */
export function ipv4Number(text: string): number | null {
    const parts: number[] = [];
    let i = 0;
    for (;;) {
        let base = 10;
        let digits = 0;
        let value = 0;
        if (text[i] === '0') {
            base = 8;
            i++;
            digits = 1;
            if (text[i] === 'x' || text[i] === 'X') {
                base = 16;
                i++;
                digits = 0;
            }
        }
        for (; i < text.length; i++) {
            const d = parseInt(text[i]!, 16);
            if (Number.isNaN(d) || d >= base || (base !== 16 && !DIGIT.test(text[i]!))) break;
            value = value * base + d;
            if (value > MAX_IPV4) return null;
            digits++;
        }
        if (digits === 0) return null;
        parts.push(value);
        if (i === text.length) break;
        if (text[i] !== '.' || parts.length === 4 || i === text.length - 1) return null;
        i++;
    }
    const last = parts.pop()!;
    if (parts.some((p) => p > 0xff) || last >= 2 ** (8 * (4 - parts.length))) return null;
    return parts.reduce((sum, p, k) => sum + p * 2 ** (24 - 8 * k), last);
}

export const dottedIpv4 = (n: number): string => [24, 16, 8, 0].map((s) => Math.floor(n / 2 ** s) & 0xff).join('.');

// Whether .NET writes the last 32 bits as an IPv4 address (IPv6AddressHelper.ShouldHaveIpv4Embedded)
function ipv4Tail(w: readonly number[]): boolean {
    if (w[0] === 0 && w[1] === 0 && w[2] === 0 && w[3] === 0 && w[6] !== 0) {
        if (w[4] === 0 && (w[5] === 0 || w[5] === 0xffff)) return true;
        if (w[4] === 0xffff && w[5] === 0) return true;
    }
    return w[4] === 0 && w[5] === 0x5efe;
}

/** An IPv6 address (16 bytes) as .NET writes it, without brackets. */
export function formatIpv6(bytes: Uint8Array): string {
    const w = Array.from({ length: 8 }, (_, i) => (bytes[2 * i]! << 8) | bytes[2 * i + 1]!);
    const tail = ipv4Tail(w);
    const count = tail ? 6 : 8;
    let best = { start: -1, length: 0 };
    for (let i = 0; i < count; ) {
        if (w[i] !== 0) {
            i++;
            continue;
        }
        let j = i;
        while (j < count && w[j] === 0) j++;
        if (j - i > 1 && j - i > best.length) best = { start: i, length: j - i };
        i = j;
    }
    const hex = (from: number, to: number): string[] => w.slice(from, to).map((g) => g.toString(16));
    const words = best.start < 0 ? hex(0, count).join(':')
        : `${hex(0, best.start).join(':')}::${hex(best.start + best.length, count).join(':')}`;
    if (!tail) return words;
    const v4 = `${bytes[12]}.${bytes[13]}.${bytes[14]}.${bytes[15]}`;
    return words.endsWith(':') ? `${words}${v4}` : `${words}:${v4}`;
}

const NAME = /^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*\.?$/;
const KESTREL_NAME = /^[A-Za-z0-9!$&'()\-._~]+$/;

// The host part alone, as Uri.Host gives it, or null
function hostOf(text: string): string | null {
    if (text.startsWith('[')) {
        const inner = text.slice(1, -1);
        if (!text.endsWith(']') || inner.includes('%') || !isIPv6(inner)) return null;
        const bytes = ipv6Bytes(inner);
        return bytes === null ? null : `[${formatIpv6(bytes)}]`;
    }
    if (!KESTREL_NAME.test(text)) return null;
    const v4 = ipv4Number(text);
    if (v4 !== null) return dottedIpv4(v4);
    if (!NAME.test(text)) return null;
    // A name whose first label is all digits is held to the stricter rule of a domain name
    const labels = text.split('.').filter((l) => l !== '');
    if (/^[0-9]+$/.test(labels[0]!) && labels.some((l) => l.length > 63 || /^[-_]/.test(l))) return null;
    return text.toLowerCase();
}

/** Uri.TryCreate($"{scheme}://{host}") of the request, or INVALID. host: the Host value as Request.Host gives it. */
export function requestAuthority(https: boolean, host: string): Authority {
    const close = host.startsWith('[') ? host.indexOf(']') : -1;
    const colon = close >= 0 ? (host.length > close + 1 ? close + 1 : -1) : host.indexOf(':');
    const name = colon < 0 ? host : host.slice(0, colon);
    const port = colon < 0 ? null : host.slice(colon + 1);
    if (close >= 0 && colon >= 0 && host[colon] !== ':') return INVALID;
    if (port !== null && (!/^[0-9]+$/.test(port) || Number(port) > 65535)) return INVALID;
    const parsed = hostOf(name);
    if (parsed === null) return INVALID;
    const scheme = https ? 'https' : 'http';
    const number = port === null ? null : Number(port);
    const shown = number === null || number === (https ? 443 : 80) ? '' : `:${number}`;
    return { left: `${scheme}://${parsed}${shown}`, host: parsed };
}
