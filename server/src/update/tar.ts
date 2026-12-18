// The updater's own tar reader (docs/offline-updates.md, section 4.4, step 2): it reads the subset that
// package-linux.sh writes (POSIX pax: ustar headers, pax "x" headers for long names) and enforces its rules while it
// extracts, so nothing that breaks them is ever written: only regular files and folders, all below app/; no "..", ".",
// absolute path, empty name part, control character or NUL; no link, device, FIFO or other kind; no setuid, setgid
// or sticky bit; no name twice; no global pax header, GNU long name or other pax key than path, size and mtime; and
// not more bytes than the signed manifest's unpackedSize. Files are created O_EXCL|O_NOFOLLOW with mode 0755 or
// 0644, folders 0755, each below a folder the archive created before. Everything else is refused (check 6).
import { chmod, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createGunzip } from 'node:zlib';
import type { Readable } from 'node:stream';
import { createNew } from './files.ts';
import { UpdateRefused } from './verify.ts';

const BLOCK = 512;
const MAX_ENTRIES = 100_000;
const MAX_PAX = 64 * 1024;
const MAX_PATH = 1024;
const MAX_PART = 255;
const MAX_TRAILING = 1024 * 1024;
const PAX_KEYS = new Set(['path', 'size', 'mtime']);

const refuse = (message: string): never => {
    throw new UpdateRefused(6, `the package ${message}`);
};

/** Reads exact byte counts from a stream of chunks. */
class Reader {
    private readonly chunks: Buffer[] = [];
    private have = 0;
    private ended = false;
    private readonly source: AsyncIterator<Buffer>;

    constructor(source: AsyncIterable<Buffer>) {
        this.source = source[Symbol.asyncIterator]();
    }

    private async fill(n: number): Promise<void> {
        while (this.have < n && !this.ended) {
            let next: IteratorResult<Buffer>;
            try {
                next = await this.source.next();
            } catch {
                return refuse('is not a valid gzip file');
            }
            if (next.done) this.ended = true;
            else if (next.value.length > 0) {
                this.chunks.push(next.value);
                this.have += next.value.length;
            }
        }
    }

    /** Up to n bytes as they come (at least one), or null at the end. */
    async some(n: number): Promise<Buffer | null> {
        await this.fill(1);
        if (this.have === 0) return null;
        const first = this.chunks[0]!;
        const take = Math.min(n, first.length);
        const part = first.subarray(0, take);
        if (take === first.length) this.chunks.shift();
        else this.chunks[0] = first.subarray(take);
        this.have -= take;
        return part;
    }

    /** Exactly n bytes, or null when the stream ended before the first of them. */
    async exact(n: number): Promise<Buffer | null> {
        await this.fill(n);
        if (this.have === 0) return null;
        if (this.have < n) return refuse('ends in the middle of an entry (truncated)');
        const all = Buffer.concat(this.chunks);
        this.chunks.length = 0;
        const part = all.subarray(0, n);
        if (all.length > n) this.chunks.push(all.subarray(n));
        this.have = all.length - n;
        return part;
    }
}

const isZero = (buffer: Buffer): boolean => buffer.every((b) => b === 0);

const OCTAL = /^ *([0-7]+)[ \0]*$/;

/** A header's octal number field: digits, then NUL or space; base-256 and anything else refused. */
function octal(header: Buffer, offset: number, length: number, what: string): number {
    const field = header.subarray(offset, offset + length).toString('latin1');
    const m = field.match(OCTAL) ?? (/^\0+$/.test(field) ? ['', '0'] : null);
    if (!m) return refuse(`has an entry whose ${what} field is not an octal number`);
    const value = Number.parseInt(m[1]!, 8);
    if (!Number.isSafeInteger(value)) return refuse(`has an entry whose ${what} is too big`);
    return value;
}

const cString = (header: Buffer, offset: number, length: number): Buffer => {
    const field = header.subarray(offset, offset + length);
    const end = field.indexOf(0);
    return end < 0 ? field : field.subarray(0, end);
};

const utf8 = new TextDecoder('utf-8', { fatal: true });
const decodeName = (bytes: Buffer): string => {
    try {
        return utf8.decode(bytes);
    } catch {
        return refuse('has a name that is not UTF-8');
    }
};

function checksumOk(header: Buffer): boolean {
    let sum = 0;
    for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : header[i]!;
    return octal(header, 148, 8, 'checksum') === sum;
}

const shown = (name: string): string => JSON.stringify(name);

/** The parts of a name below app/, after every rule on names; [] is app/ itself. */
export function entryParts(name: string): string[] {
    if (name.length === 0) refuse('has an entry without a name');
    if (Buffer.byteLength(name) > MAX_PATH) refuse(`has a name longer than ${MAX_PATH} bytes`);
    if (/[\u0000-\u001f\u007f\\]/.test(name)) refuse(`has a name with a control character or backslash: ${shown(name)}`);
    if (name.startsWith('/')) refuse(`has an absolute path: ${shown(name)}`);
    const parts = name.endsWith('/') ? name.slice(0, -1).split('/') : name.split('/');
    for (const part of parts) {
        if (part === '..') refuse(`has a path that leads out with "..": ${shown(name)}`);
        if (part === '' || part === '.') refuse(`has a name with an empty or "." part: ${shown(name)}`);
        if (Buffer.byteLength(part) > MAX_PART) refuse(`has a name part longer than ${MAX_PART} bytes`);
    }
    if (parts[0] !== 'app') refuse(`has an entry outside app/: ${shown(name)}`);
    return parts.slice(1);
}

const plain = (text: string): string => text.replace(/[^\x20-\x7e]/g, '?');

/** The records of a pax "x" header: "<length> <key>=<value>\n" each; only path, size and mtime, each at most once. */
export function paxRecords(data: Buffer): Map<string, string> {
    const records = new Map<string, string>();
    let pos = 0;
    while (pos < data.length) {
        const space = data.indexOf(0x20, pos);
        const lengthText = space < 0 ? '' : data.subarray(pos, space).toString('latin1');
        if (!/^[1-9]\d{0,5}$/.test(lengthText)) refuse('has a broken pax header');
        const length = Number(lengthText);
        const record = data.subarray(pos, pos + length);
        if (record.length !== length || record[length - 1] !== 0x0a) refuse('has a broken pax header');
        const body = record.subarray(space - pos + 1, length - 1);
        const eq = body.indexOf(0x3d);
        if (eq <= 0) refuse('has a broken pax header');
        const key = body.subarray(0, eq).toString('latin1');
        if (!PAX_KEYS.has(key)) refuse(`has a pax header with the key "${plain(key)}", which is not allowed`);
        if (records.has(key)) refuse(`has a pax header with "${key}" twice`);
        const value = body.subarray(eq + 1);
        if (value.includes(0)) refuse('has a pax value with a NUL byte');
        records.set(key, key === 'path' ? decodeName(value) : value.toString('latin1'));
        pos += length;
    }
    return records;
}

export interface Extracted {
    readonly files: number;
    readonly folders: number;
    readonly bytes: number;
}

export interface ExtractOptions {
    /** The manifest's unpackedSize: more bytes in regular files are refused while reading. */
    readonly maxBytes: number;
    /** Also refuse fewer bytes: the manifest names the exact sum (section 3.1). */
    readonly exact?: boolean;
}

/** The kinds of entry tar knows besides files and folders, each refused with its own words. */
const REFUSED_KINDS: Record<string, string> = {
    g: 'a global pax header', L: 'a GNU long name', K: 'a GNU long link name', 1: 'a hard link', 2: 'a symbolic link',
    3: 'a character device', 4: 'a block device', 6: 'a FIFO', 7: 'a contiguous file',
};

/**
 * Extracts the tar stream (already gunzipped) into dest, an existing empty folder that stands for app/. Refuses
 * (UpdateRefused, check 6) at the first entry that breaks a rule; what was written before stays for the caller to
 * remove with the whole folder.
 */
export async function extractTar(source: AsyncIterable<Buffer>, dest: string, options: ExtractOptions): Promise<Extracted> {
    const reader = new Reader(source);
    const seen = new Set<string>();
    const folders = new Set<string>(['']);
    let pax: Map<string, string> | null = null;
    let entries = 0;
    let files = 0;
    let bytes = 0;

    for (;;) {
        const header = await reader.exact(BLOCK);
        if (header === null) return refuse('ends without the two empty blocks that close a tar archive (truncated)');
        if (isZero(header)) {
            const second = await reader.exact(BLOCK);
            if (second === null || !isZero(second)) refuse('has an empty block in the middle');
            if (pax) refuse('ends after a pax header without its entry');
            // Only zeros may follow (tar pads to whole records, GNU tar to 10 KiB), and not without end.
            let trailing = 0;
            for (let rest = await reader.some(64 * 1024); rest !== null; rest = await reader.some(64 * 1024)) {
                if (!isZero(rest)) refuse('has data after its end');
                trailing += rest.length;
                if (trailing > MAX_TRAILING) refuse(`has more than ${MAX_TRAILING} bytes of padding after its end`);
            }
            break;
        }
        if (!checksumOk(header)) refuse('has a header with a wrong checksum (not a tar archive, or damaged)');
        if (header.toString('latin1', 257, 263) !== 'ustar\0' || header.toString('latin1', 263, 265) !== '00') {
            refuse('is not a POSIX (ustar/pax) tar archive');
        }
        if (++entries > MAX_ENTRIES) refuse(`has more than ${MAX_ENTRIES} entries`);
        const type = String.fromCharCode(header[156]!);
        let size = octal(header, 124, 12, 'size');

        if (type === 'x') {
            if (pax) refuse('has two pax headers in a row');
            if (size > MAX_PAX) refuse('has a pax header that is too big');
            const data = (await reader.exact(Math.ceil(size / BLOCK) * BLOCK)) ?? refuse('ends inside a pax header');
            pax = paxRecords(data.subarray(0, size));
            continue;
        }
        if (type in REFUSED_KINDS) refuse(`has ${REFUSED_KINDS[type]}, which is not allowed`);
        if (type !== '0' && type !== '\0' && type !== '5') refuse(`has an entry of the kind "${plain(type)}", which is not allowed`);

        const prefix = cString(header, 345, 155);
        const short = cString(header, 0, 100);
        let name = decodeName(prefix.length > 0 ? Buffer.concat([prefix, Buffer.from('/'), short]) : short);
        if (pax?.has('path')) name = pax.get('path')!;
        if (pax?.has('size')) {
            const text = pax.get('size')!;
            if (!/^\d{1,15}$/.test(text)) refuse('has a pax size that is not a number');
            size = Number(text);
        }
        if (pax?.has('mtime') && !/^-?\d{1,15}(\.\d{1,9})?$/.test(pax.get('mtime')!)) refuse('has a pax mtime that is not a time');
        pax = null;

        const mode = octal(header, 100, 8, 'mode');
        if (mode & 0o7000) refuse(`has a setuid, setgid or sticky bit on ${shown(name)}`);
        const parts = entryParts(name);
        const key = parts.join('/');
        if (seen.has(key)) refuse(`has ${shown(name)} twice`);
        seen.add(key);
        const parent = parts.slice(0, -1).join('/');
        if (parts.length > 0 && !folders.has(parent)) refuse(`has ${shown(name)} before its folder`);
        const target = join(dest, ...parts);

        if (type === '5') {
            if (size !== 0) refuse(`has a folder with data: ${shown(name)}`);
            if (parts.length > 0) {
                await mkdir(target, { mode: 0o755 });
                // mkdir's mode passes through the umask; the app's user must be able to read every folder.
                await chmod(target, 0o755);
            }
            folders.add(key);
            continue;
        }
        if (parts.length === 0) refuse('has a file named app');
        bytes += size;
        if (bytes > options.maxBytes) refuse(`unpacks to more than the ${options.maxBytes} bytes its manifest names`);
        const out = await createNew(target, 0o600);
        try {
            let left = size;
            while (left > 0) {
                const chunk = (await reader.some(Math.min(left, 1024 * 1024))) ?? refuse(`ends inside ${shown(name)} (truncated)`);
                await out.write(chunk, 0, chunk.length, null);
                left -= chunk.length;
            }
            await out.chmod(mode & 0o111 ? 0o755 : 0o644);
            await out.sync();
        } finally {
            await out.close();
        }
        const padding = (BLOCK - (size % BLOCK)) % BLOCK;
        if (padding > 0) (await reader.exact(padding)) ?? refuse('ends inside an entry (truncated)');
        files++;
    }
    if (options.exact && bytes !== options.maxBytes) {
        refuse(`unpacks to ${bytes} bytes, but its manifest names ${options.maxBytes}`);
    }
    return { files, folders: folders.size - 1, bytes };
}

/** extractTar for a gzip stream, as the package file is. */
export async function extractTarGz(input: Readable, dest: string, options: ExtractOptions): Promise<Extracted> {
    const gunzip = createGunzip();
    input.on('error', (error) => gunzip.destroy(error));
    try {
        return await extractTar(input.pipe(gunzip), dest, options);
    } finally {
        input.destroy();
        gunzip.destroy();
    }
}
