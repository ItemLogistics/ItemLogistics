// A minimal tar writer for the self test and the tests of the tar reader: ustar headers as GNU tar writes them with
// --format=pax, pax "x" headers, and the two empty blocks at the end. It writes what it is told, also what the reader
// must refuse; nothing in the updater's apply path uses it.

export interface TarEntry {
    readonly name: string;
    /** "0" file (default), "5" folder, "x" pax header, or any other type byte. */
    readonly type?: string;
    readonly data?: Buffer | string;
    readonly mode?: number;
    /** Overrides the size field (the data written stays as given). */
    readonly size?: number;
    readonly linkname?: string;
    readonly prefix?: string;
    readonly magic?: string;
}

const field = (buffer: Buffer, offset: number, length: number, value: string): void => {
    buffer.write(value, offset, length, 'utf8');
};
const octalField = (value: number, length: number): string => `${value.toString(8).padStart(length - 1, '0')}\0`;

/** One 512-byte header, checksum included. */
export function tarHeader(entry: TarEntry & { size: number }): Buffer {
    const h = Buffer.alloc(512);
    field(h, 0, 100, entry.name);
    field(h, 100, 8, octalField(entry.mode ?? (entry.type === '5' ? 0o755 : 0o644), 8));
    field(h, 108, 8, octalField(0, 8));
    field(h, 116, 8, octalField(0, 8));
    field(h, 124, 12, octalField(entry.size, 12));
    field(h, 136, 12, octalField(0, 12));
    field(h, 148, 8, '        ');
    field(h, 156, 1, entry.type ?? '0');
    field(h, 157, 100, entry.linkname ?? '');
    field(h, 257, 8, entry.magic ?? 'ustar\u000000');
    field(h, 345, 155, entry.prefix ?? '');
    let sum = 0;
    for (const b of h) sum += b;
    field(h, 148, 8, `${sum.toString(8).padStart(6, '0')}\0 `);
    return h;
}

/** The data of a pax "x" header for the records given. */
export function paxData(records: Record<string, string>): Buffer {
    const lines = Object.entries(records).map(([key, value]) => {
        const body = ` ${key}=${value}\n`;
        let length = Buffer.byteLength(body) + 1;
        while (String(length).length + Buffer.byteLength(body) !== length) length++;
        return `${length}${body}`;
    });
    return Buffer.from(lines.join(''), 'utf8');
}

/** A whole archive: each entry's header and data padded to 512 bytes, then two empty blocks. */
export function tarArchive(entries: readonly TarEntry[], { end = true } = {}): Buffer {
    const parts: Buffer[] = [];
    for (const entry of entries) {
        const data = typeof entry.data === 'string' ? Buffer.from(entry.data) : entry.data ?? Buffer.alloc(0);
        parts.push(tarHeader({ ...entry, size: entry.size ?? data.length }), data, Buffer.alloc((512 - (data.length % 512)) % 512));
    }
    if (end) parts.push(Buffer.alloc(1024));
    return Buffer.concat(parts);
}
