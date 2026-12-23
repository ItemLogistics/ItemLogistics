// A small DER writer and reader for the two certificate templates and the PKCS#12 file of the local CA
// (docs/offline-updates.md, section 7.1; docs/https-local-ca.md). It runs as root inside the updater bundle, so it
// uses Node's own modules only (section 8.1). The writer covers the types those templates use; the reader is strict
// DER (definite, minimal lengths, low tag numbers) and serves the certificate tool, the self test and the tests.

const concat = (parts: readonly Buffer[]): Buffer => Buffer.concat(parts);

function lengthBytes(length: number): Buffer {
    if (length < 0x80) return Buffer.from([length]);
    const bytes: number[] = [];
    for (let n = length; n > 0; n = Math.floor(n / 256)) bytes.unshift(n % 256);
    return Buffer.from([0x80 | bytes.length, ...bytes]);
}

/** One element: tag, length, content. */
export const tlv = (tag: number, content: Buffer): Buffer => concat([Buffer.from([tag]), lengthBytes(content.length), content]);

export const seq = (...items: readonly Buffer[]): Buffer => tlv(0x30, concat(items));

/** SET OF: DER sorts the encoded elements. */
export const set = (...items: readonly Buffer[]): Buffer => tlv(0x31, concat([...items].sort(Buffer.compare)));

/** A non-negative INTEGER from a number, a bigint or the unsigned big-endian bytes of the value. */
export function int(value: number | bigint | Buffer): Buffer {
    let bytes: Buffer;
    if (Buffer.isBuffer(value)) {
        bytes = value;
    } else {
        let n = BigInt(value);
        if (n < 0n) throw new Error('only non-negative integers');
        const out: number[] = [];
        do {
            out.unshift(Number(n & 0xffn));
            n >>= 8n;
        } while (n > 0n);
        bytes = Buffer.from(out);
    }
    let start = 0;
    while (start < bytes.length - 1 && bytes[start] === 0) start++;
    bytes = bytes.subarray(start);
    if (bytes.length === 0) bytes = Buffer.from([0]);
    return tlv(0x02, (bytes[0]! & 0x80) !== 0 ? concat([Buffer.from([0]), bytes]) : bytes);
}

export function oid(dotted: string): Buffer {
    const parts = dotted.split('.').map((p) => {
        if (!/^(0|[1-9]\d*)$/.test(p)) throw new Error(`not an object identifier: ${dotted}`);
        return BigInt(p);
    });
    if (parts.length < 2 || parts[0]! > 2n || (parts[0]! < 2n && parts[1]! > 39n)) throw new Error(`not an object identifier: ${dotted}`);
    const out: number[] = [];
    for (const arc of [parts[0]! * 40n + parts[1]!, ...parts.slice(2)]) {
        const group: number[] = [Number(arc & 0x7fn)];
        for (let n = arc >> 7n; n > 0n; n >>= 7n) group.unshift(Number(n & 0x7fn) | 0x80);
        out.push(...group);
    }
    return tlv(0x06, Buffer.from(out));
}

export const bool = (value: boolean): Buffer => tlv(0x01, Buffer.from([value ? 0xff : 0]));
export const nul = (): Buffer => Buffer.from([0x05, 0x00]);
export const octets = (bytes: Buffer): Buffer => tlv(0x04, bytes);
/** A BIT STRING of whole bytes, or of a named bit list whose last unusedBits bits are zero. */
export function bits(bytes: Buffer, unusedBits = 0): Buffer {
    if (!Number.isInteger(unusedBits) || unusedBits < 0 || unusedBits > 7 || (bytes.length === 0 && unusedBits !== 0)) {
        throw new Error(`DER: ${unusedBits} unused bits`);
    }
    if (unusedBits > 0 && (bytes[bytes.length - 1]! & ((1 << unusedBits) - 1)) !== 0) throw new Error('DER: unused bits must be zero');
    return tlv(0x03, concat([Buffer.from([unusedBits]), bytes]));
}
export const utf8 = (text: string): Buffer => tlv(0x0c, Buffer.from(text, 'utf8'));

/**
 * A certificate time as RFC 5280 wants it: UTCTime (YYMMDDHHMMSSZ) for 1950-2049, GeneralizedTime (YYYYMMDDHHMMSSZ)
 * from 2050, whole seconds, always Z.
 */
export function time(date: Date): Buffer {
    const iso = new Date(Math.floor(date.getTime() / 1000) * 1000).toISOString();
    const digits = iso.slice(0, 19).replace(/[-T:]/g, '');
    const year = date.getUTCFullYear();
    if (year < 1950 || year > 9999) throw new Error(`a certificate time cannot hold the year ${year}`);
    return year < 2050 ? tlv(0x17, Buffer.from(`${digits.slice(2)}Z`, 'latin1')) : tlv(0x18, Buffer.from(`${digits}Z`, 'latin1'));
}

/** [n] EXPLICIT: a constructed context tag around a whole element. */
export const explicit = (n: number, element: Buffer): Buffer => tlv(0xa0 | n, element);
/** [n] IMPLICIT: the content of an element under a context tag (constructed when the replaced type was). */
export const implicit = (n: number, content: Buffer, constructed = false): Buffer => tlv((constructed ? 0xa0 : 0x80) | n, content);

// ---- reader ----

export interface Node {
    readonly tag: number;
    /** The whole element: tag, length and content. */
    readonly bytes: Buffer;
    readonly content: Buffer;
}

/** The element that starts at offset; strict DER. */
export function readAt(buffer: Buffer, offset: number): Node {
    const tag = buffer[offset];
    if (tag === undefined) throw new Error('DER: unexpected end');
    if ((tag & 0x1f) === 0x1f) throw new Error('DER: high tag numbers are not used here');
    const first = buffer[offset + 1];
    if (first === undefined) throw new Error('DER: unexpected end');
    let length = first;
    let header = 2;
    if (first & 0x80) {
        const count = first & 0x7f;
        if (count === 0) throw new Error('DER: indefinite length');
        if (count > 4) throw new Error('DER: length too large');
        length = 0;
        for (let i = 0; i < count; i++) {
            const b = buffer[offset + 2 + i];
            if (b === undefined) throw new Error('DER: unexpected end');
            length = length * 256 + b;
        }
        header += count;
        if (length < 0x80 || buffer[offset + 2] === 0) throw new Error('DER: length not minimal');
    }
    const end = offset + header + length;
    if (end > buffer.length) throw new Error('DER: element longer than its input');
    return { tag, bytes: buffer.subarray(offset, end), content: buffer.subarray(offset + header, end) };
}

/** The one element that fills buffer. */
export function read(buffer: Buffer): Node {
    const node = readAt(buffer, 0);
    if (node.bytes.length !== buffer.length) throw new Error('DER: bytes after the element');
    return node;
}

/** The elements inside a constructed element. */
export function children(node: Node): Node[] {
    if ((node.tag & 0x20) === 0) throw new Error(`DER: tag 0x${node.tag.toString(16)} is not constructed`);
    const out: Node[] = [];
    for (let offset = 0; offset < node.content.length;) {
        const child = readAt(node.content, offset);
        out.push(child);
        offset += child.bytes.length;
    }
    return out;
}

/** No object identifier in use is near it. The work for one long arc grows with the square of its length. */
const MAX_OID_BYTES = 64;

/** The dotted text of an OBJECT IDENTIFIER element. */
export function oidText(node: Node): string {
    if (node.tag !== 0x06 || node.content.length === 0) throw new Error('DER: not an object identifier');
    if (node.content.length > MAX_OID_BYTES) throw new Error('DER: object identifier too long');
    const arcs: bigint[] = [];
    let value = 0n;
    let start = true;
    for (const b of node.content) {
        if (start && b === 0x80) throw new Error('DER: object identifier arc not minimal');
        start = (b & 0x80) === 0;
        value = (value << 7n) | BigInt(b & 0x7f);
        if ((b & 0x80) === 0) {
            arcs.push(value);
            value = 0n;
        }
    }
    if ((node.content[node.content.length - 1]! & 0x80) !== 0) throw new Error('DER: object identifier cut off');
    const first = arcs.shift()!;
    const head = first < 80n ? [first / 40n, first % 40n] : [2n, first - 80n];
    return [...head, ...arcs].join('.');
}

/** The child at index, which must have the tag given. */
export function child(node: Node, index: number, tag?: number): Node {
    const found = children(node)[index];
    if (!found) throw new Error(`DER: no element ${index}`);
    if (tag !== undefined && found.tag !== tag) throw new Error(`DER: element ${index} has tag 0x${found.tag.toString(16)}, not 0x${tag.toString(16)}`);
    return found;
}
