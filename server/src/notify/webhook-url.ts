// Which webhook addresses can be saved (#80, moved from WebhookUrl.cs in #65 step 6d): a webhook goes out as an HTTP
// POST, so only absolute http and https addresses. The .NET app decided it with Uri.TryCreate(url.Trim(),
// UriKind.Absolute) on Linux and then the scheme, and the answer said which of the two failed. This file restates the
// parts of .NET 11's Uri parser that decide that (Uri.cs PrivateParseMinimal and CheckAuthorityHelper, DomainNameHelper,
// UncNameHelper, IPv6AddressHelper; test/notify-webhook-url.test.ts holds inputs with .NET's results):
//   - a text that starts with "/" is a Unix path, and one that starts with two slashes or backslashes a UNC path (more
//     slashes, then a server name): a file URL, so the scheme is refused; "C:\" and "C:/" are DOS paths, also file URLs;
//   - otherwise a scheme (a letter, then letters, digits, "+", "-", "."; at most 1024) and ":" must start it;
//   - each scheme .NET knows has its syntax (which parts it must or may have); any other scheme has the lenient one;
//   - the server part [user info@]host[:port] ends at "/", "?", "#" or "\"; the host is a domain name (labels that
//     start with a letter, a digit or a character from U+00A0, separated by ".", U+3002, U+FF0E or U+FF61, each at most
//     63 counted as .NET counts them; U+FFFE fails), else a UNC name (letters, digits, "-", "_", at most 256), or an IPv6 address in
//     brackets; the port digits only, at most 65535, and may be empty.
// What comes after the server part is not checked, as .NET escapes it.
import { isBlank, trimNet } from './render.ts';

/** Why an address cannot be saved: not an absolute address, or not http or https; null when it can be saved. */
export type UrlRefusal = 'not-absolute' | 'not-http' | null;

/** The UriSyntaxFlags of a scheme that the server part depends on. */
interface Syntax {
    /** MustHaveAuthority: "//" (or backslashes) after the colon. */
    readonly authority: boolean;
    readonly userInfo: boolean;
    readonly port: boolean;
    readonly emptyHost: boolean;
    readonly unc: boolean;
    /** V1_UnknownUri: a scheme .NET does not know. */
    readonly v1: boolean;
    /** FileLikeUri: file and vsmacros, where a backslash ends a server part too. */
    readonly file: boolean;
}
const HTTP: Syntax = { authority: true, userInfo: true, port: true, emptyHost: false, unc: true, v1: false, file: false };
const NET_TCP: Syntax = { ...HTTP, userInfo: false, unc: false };
const FILE: Syntax = { ...HTTP, userInfo: false, port: false, emptyHost: true, file: true };
const SYNTAX = new Map<string, Syntax>([
    ...['http', 'https', 'ws', 'wss', 'ftp', 'gopher', 'nntp', 'telnet'].map((s) => [s, HTTP] as const),
    ['ldap', { ...HTTP, emptyHost: true }], ['net.tcp', NET_TCP], ['net.pipe', { ...NET_TCP, port: false }],
    ['mailto', { ...HTTP, authority: false, emptyHost: true }], ['file', FILE], ['vsmacros', FILE],
]);
const UNKNOWN: Syntax = { ...HTTP, authority: false, emptyHost: true, v1: true };

const SCHEME = /^([A-Za-z][A-Za-z0-9+.-]*):/;
const TWO_SLASHES = /^[/\\]{2}/;
const MAX_SCHEME = 1024;
const MAX_UNC = 256;
const MAX_LABEL = 63;
// The ASCII and C1 characters a domain name of an IRI cannot have (DomainNameHelper.s_iriInvalidChars)
const IRI_INVALID = /[\x00-\x20!"#$%&'()*+,/:;<=>?@[\\\]^`{|}~\x7f-\x9f]/;
const IRI_DOT = /[.\u3002\uff0e\uff61]/;
const END = '/\\:?#';
const isDigit = (c: string | undefined): boolean => c !== undefined && c >= '0' && c <= '9';
// char.IsLetter of one UTF-16 unit (a lone surrogate is none)
const isLetter = (c: string): boolean => /^\p{L}$/u.test(c);

/** WebhookUrl.Refusal of the .NET app, as which of its two texts it answered. */
export function urlRefusal(url: string | null | undefined): UrlRefusal {
    if (url === null || url === undefined || isBlank(url)) return 'not-absolute';
    const scheme = schemeOf(trimNet(url));
    return scheme === null ? 'not-absolute' : scheme === 'http' || scheme === 'https' ? null : 'not-http';
}

/** The scheme in lower case of the address .NET makes of the text, or null when it makes none. */
function schemeOf(text: string): string | null {
    if (TWO_SLASHES.test(text)) return unc(text.slice(2)) ? 'file' : null;
    if (text.startsWith('/')) return 'file';
    if (/^[A-Za-z]:/.test(text)) return /^[A-Za-z]:[/\\]/.test(text) ? 'file' : null;
    const m = text.match(SCHEME);
    if (m === null || m[1]!.length > MAX_SCHEME) return null;
    const scheme = m[1]!.toLowerCase();
    const rest = text.slice(m[0].length);
    if (scheme === 'news' || scheme === 'uuid') return scheme; // no server part
    return afterScheme(rest, SYNTAX.get(scheme) ?? UNKNOWN) ? scheme : null;
}

/** PrivateParseMinimal after "scheme:": where the server part starts, if there is one, and whether it is valid. */
function afterScheme(rest: string, x: Syntax): boolean {
    // Less than two characters: mailto checks them as its server part, the others need none or fail
    if (rest.length < 2) return x.v1 || (!x.authority && server(rest, x));
    const slashes = rest.match(/^[/\\]*/)![0].length;
    const after = rest.slice(slashes);
    if (x.v1) {
        // A DOS path ("c:/", also after up to three slashes) has no server part; two or three slashes start one
        if (slashes <= 3 && /^[A-Za-z][:|][/\\]/.test(after)) return true;
        return (slashes >= 2 && slashes <= 3) || rest.startsWith('//') ? server(rest.slice(2), x) : true;
    }
    if (x.file) {
        // After any number of slashes: a DOS path must be rooted; two or more but not three start a UNC server part,
        // three slashes a Unix path
        if (/^[A-Za-z][:|]/.test(after)) return /^..[/\\]/.test(after);
        if (slashes >= 2 && slashes !== 3 && after !== '' && after[0] !== '?' && after[0] !== '#') return server(after, x);
        if (slashes === 3 && rest[2] === '/') return true;
    }
    if (x.authority) return TWO_SLASHES.test(rest) && server(rest.slice(2), x);
    return server(rest, x); // mailto: the server part right after the colon
}

/** CheckAuthorityHelper for a scheme given in the text: the server part and what ends it. */
function server(s: string, x: Syntax): boolean {
    let ch = s[0];
    if (ch === undefined || ch === '/' || ch === '?' || ch === '#' || (ch === '\\' && x.file)) return x.emptyHost;
    let i = 0;
    if (x.userInfo) {
        const end = s.search(/[@?#\\/]/);
        if (end >= 0 && s[end] === '@' && end + 1 < s.length) [i, ch] = [end + 1, s[end + 1]];
    }
    const host = s.slice(i);
    let length: number;
    if (ch === '[') {
        length = ipv6Length(host);
        if (length > 0 && length < host.length && !'/\\:?#'.includes(host[length]!)) return false;
    } else {
        length = domainLength(host);
        // A domain name is normalized (NFC), which fails for U+FFFE
        if (length > 0 && host.slice(0, length).includes('\ufffe')) return false;
        if (length === 0 && x.unc) length = uncLength(host);
    }
    // No host: an unknown scheme takes "." or ".." as one, the others fail
    if (length === 0) return x.v1 && /^\.\.?(?:[/?#]|$)/.test(host);
    const end = host[length];
    if (end === '\\') return x.file;
    if (end !== ':') return true;
    if (!x.port) return false;
    const port = host.slice(length + 1).split(/[/?#]/, 1)[0]!;
    return /^[0-9]*$/.test(port) && (port === '' || Number(port) <= 0xffff);
}

/** DomainNameHelper.IsValid for an IRI host followed by a server part's end: the host's length, 0 when it is none. */
function domainLength(s: string): number {
    const bad = s.search(IRI_INVALID);
    if (bad >= 0 && !END.includes(s[bad]!)) return 0;
    const host = bad >= 0 ? s.slice(0, bad) : s;
    for (let rest = host; rest !== '';) {
        if (rest.charCodeAt(0) < 0xa0 && !/[A-Za-z0-9]/.test(rest[0]!)) return 0;
        const dot = rest.search(IRI_DOT);
        const label = dot < 0 ? rest : rest.slice(0, dot);
        let length = label.length;
        // A label with a character beyond ASCII: its ACE prefix, and each character beyond U+00FF counts twice
        if (/[^\x00-\x7f]/.test(label)) {
            length += 4;
            for (let k = 0; k < label.length; k++) if (label.charCodeAt(k) > 0xff) length++;
        }
        if (length < 1 || length > MAX_LABEL) return 0;
        if (dot < 0) break;
        rest = rest.slice(dot + 1);
    }
    return host.length;
}

/** UncNameHelper.IsValid followed by a server part's end, at most 256 characters: the name's length, or 0. */
function uncLength(s: string): number {
    // The first segment may be only "-" or "_", but not only digits
    let valid = false, i = 0;
    for (; i < s.length; i++) {
        const c = s[i]!;
        if (isLetter(c) || c === '-' || c === '_') valid = true;
        else if (END.includes(c)) break;
        else if (c === '.') {
            i++;
            break;
        } else if (!isDigit(c)) return 0;
    }
    if (!valid) return 0;
    // Each later segment starts with a letter or a digit
    for (; i < s.length; i++) {
        const c = s[i]!;
        if (END.includes(c)) break;
        if (c === '.') {
            if (!valid || s[i - 1] === '.') return 0;
            valid = false;
        } else if (c === '-' || c === '_') {
            if (!valid) return 0;
        } else if (isLetter(c) || isDigit(c)) valid = true;
        else return 0;
    }
    if (!valid && s[i - 1] !== '.') return 0;
    return i <= MAX_UNC ? i : 0;
}

/** IPv6AddressHelper.IsValid of a text that starts with "[": the length up to and with "]", or 0. */
function ipv6Length(s: string): number {
    if (s.length < 3 || (s[1] === ':' && s[2] !== ':')) return 0;
    let sequences = 0, digits = 0, compressor = false, ipv4 = false, expectingNumber = true, last = 1;
    for (let i = 1; i < s.length; i++) {
        const c = s[i]!;
        if (/[0-9A-Fa-f]/.test(c)) {
            digits++;
            expectingNumber = false;
            continue;
        }
        if (digits > 4) return 0;
        if (digits !== 0) [sequences, last] = [sequences + 1, i - digits];
        if (c === '%') {
            // A zone: unreserved characters and "%"
            for (i++; s[i] !== ']'; i++) if (i === s.length || !/[A-Za-z0-9\-._~%]/.test(s[i]!)) return 0;
        }
        if (c === '%' || c === ']') return !expectingNumber && (compressor ? sequences < 8 : sequences === 8) ? i + 1 : 0;
        if (c === ':') {
            if (s[i - 1] !== ':') expectingNumber = true;
            else if (compressor) return 0;
            else [compressor, expectingNumber] = [true, false];
        } else if (c === '.') {
            // A dotted IPv4 address ends it, counted as two sequences
            const end = ipv4Length(s.slice(last));
            if (ipv4 || end === 0) return 0;
            [i, sequences, ipv4] = [last + end - 1, sequences + 1, true];
        } else return 0;
        digits = 0;
    }
    return 0;
}

/** IPv4AddressHelper.IsValidCanonical inside an IPv6 address: four decimal numbers up to 255, no leading zero. */
function ipv4Length(s: string): number {
    let dots = 0, number = 0, haveNumber = false, i = 0;
    for (; i < s.length && !']/%'.includes(s[i]!); i++) {
        const c = s[i]!;
        if (isDigit(c)) {
            if (!haveNumber && c === '0' && isDigit(s[i + 1])) return 0;
            [haveNumber, number] = [true, number * 10 + Number(c)];
            if (number > 255) return 0;
        } else if (c === '.' && haveNumber) [dots, haveNumber, number] = [dots + 1, false, 0];
        else return 0;
    }
    return dots === 3 && haveNumber ? i : 0;
}

/** A UNC path after its two slashes: more slashes, then a server name without port or user info up to the next slash
 * or backslash. */
function unc(rest: string): boolean {
    const host = rest.replace(/^[/\\]+/, '').split(/[/\\]/, 1)[0]!;
    if (host === '') return false;
    if (host.startsWith('[')) return ipv6Length(host) === host.length;
    return (domainLength(host) === host.length && !host.includes('\ufffe')) || uncLength(host) === host.length;
}
