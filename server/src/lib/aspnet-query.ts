// A query value read the way ASP.NET Core binds `string? name` in a minimal API (QueryHelpers): names ignore case and
// are decoded too, '+' is a space, %XX sequences are decoded as UTF-8, and a sequence that is not valid UTF-8 stays as
// it was written. Several values are joined with commas, empty ones left out (StringValues.ToString).

const fatal = new TextDecoder('utf-8', { fatal: true });

function isHexPair(text: string, at: number): boolean {
    return /^%[0-9A-Fa-f]{2}$/.test(text.slice(at, at + 3));
}

// The number of bytes a UTF-8 sequence with this first byte has; 0 for a byte that cannot start one.
function sequenceLength(lead: number): number {
    if (lead < 0x80) return 1;
    if (lead >= 0xc2 && lead <= 0xdf) return 2;
    if (lead >= 0xe0 && lead <= 0xef) return 3;
    if (lead >= 0xf0 && lead <= 0xf4) return 4;
    return 0;
}

// Decodes a run of %XX sequences that starts at `at`; returns the text and where the run ends.
function decodeRun(text: string, at: number): [string, number] {
    const starts: number[] = [];
    for (let i = at; isHexPair(text, i); i += 3) starts.push(i);
    const bytes = starts.map((i) => parseInt(text.slice(i + 1, i + 3), 16));
    let out = '';
    for (let b = 0; b < bytes.length; ) {
        const length = sequenceLength(bytes[b]!);
        const sequence = bytes.slice(b, b + length);
        let decoded: string | undefined;
        if (length > 0 && sequence.length === length && sequence.slice(1).every((x) => (x & 0xc0) === 0x80)) {
            try {
                decoded = fatal.decode(Uint8Array.from(sequence));
            } catch {
                decoded = undefined; // an overlong form, a surrogate or beyond U+10FFFF
            }
        }
        if (decoded === undefined) {
            out += text.slice(starts[b]!, starts[b]! + 3);
            b += 1;
        } else {
            out += decoded;
            b += length;
        }
    }
    return [out, at + starts.length * 3];
}

export function decodeQueryPart(raw: string): string {
    const text = raw.replace(/\+/g, ' ');
    let out = '';
    for (let i = 0; i < text.length; ) {
        if (isHexPair(text, i)) {
            const [decoded, end] = decodeRun(text, i);
            out += decoded;
            i = end;
        } else {
            out += text[i];
            i += 1;
        }
    }
    return out;
}

// undefined when the query has no such name, as a missing parameter is null in .NET.
export function queryValue(url: string, name: string): string | undefined {
    const start = url.indexOf('?');
    if (start < 0) return undefined;
    const end = url.indexOf('#', start);
    const wanted = name.toLowerCase();
    let found = false;
    const values: string[] = [];
    for (const pair of url.slice(start + 1, end < 0 ? undefined : end).split('&')) {
        if (pair === '') continue;
        const at = pair.indexOf('=');
        if (decodeQueryPart(at < 0 ? pair : pair.slice(0, at)).toLowerCase() !== wanted) continue;
        found = true;
        const value = at < 0 ? '' : decodeQueryPart(pair.slice(at + 1));
        if (value !== '') values.push(value);
    }
    return found ? values.join(',') : undefined;
}
