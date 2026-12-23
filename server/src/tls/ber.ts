// The BER forms that PKCS#12 files of some programs use (Firefox and other NSS programs, Bouncy Castle) as DER for the strict
// reader (der.ts): an indefinite length becomes a definite one, an OCTET STRING in pieces becomes one. What lies inside an
// OCTET STRING stays as it is. Node's own modules only.
import { read, tlv, type Node } from './der.ts';

/** Deeper than any real file: each level copies its content once. */
const MAX_DEPTH = 32;

/** The element at offset as DER, and where the next one begins. */
function element(ber: Buffer, offset: number, depth: number): { der: Buffer; next: number } {
    if (depth > MAX_DEPTH) throw new Error('BER: nested too deeply');
    const tag = ber[offset], first = ber[offset + 1];
    if (tag === undefined || first === undefined) throw new Error('BER: unexpected end');
    if ((tag & 0x1f) === 0x1f) throw new Error('BER: high tag numbers are not used here');
    const constructed = (tag & 0x20) !== 0, open = first === 0x80;
    let start = offset + 2, end = ber.length;
    if (open) {
        if (!constructed) throw new Error('BER: indefinite length of a plain value');
    } else {
        let length = first;
        if (first > 0x80) {
            const count = first & 0x7f;
            if (count > 4 || start + count > ber.length) throw new Error('BER: length too large');
            length = ber.readUIntBE(start, count);
            start += count;
        }
        end = start + length;
        if (end > ber.length) throw new Error('BER: element longer than its input');
    }
    if (!constructed) return { der: tlv(tag, ber.subarray(start, end)), next: end };
    const parts: Buffer[] = [];
    let at = start;
    for (;;) {
        if (open ? ber[at] === 0 && ber[at + 1] === 0 : at === end) break;
        const inner = element(ber.subarray(0, end), at, depth + 1);
        parts.push(inner.der);
        at = inner.next;
    }
    const next = open ? at + 2 : end;
    if (tag !== 0x24) return { der: tlv(tag, Buffer.concat(parts)), next };
    return { der: tlv(0x04, joined(parts.map(read))), next };
}

/** The text of an OCTET STRING in pieces, from its pieces. */
export function joined(pieces: readonly Node[]): Buffer {
    if (pieces.some(({ tag }) => tag !== 0x04)) throw new Error('BER: a piece that is no OCTET STRING');
    return Buffer.concat(pieces.map(({ content }) => content));
}

/** The one element that fills the buffer, read as DER, else as BER. The error of a file that is neither is the one of DER. */
export function readBer(buffer: Buffer): Node {
    let der = buffer;
    try {
        const { der: made, next } = element(buffer, 0, 0);
        if (next === buffer.length) der = made;
    } catch {
        // The strict reader says what is wrong
    }
    return read(der);
}
