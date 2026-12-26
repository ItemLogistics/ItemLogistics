// Compares the contents of two release packages: the one that CI built and one built from the same commit on the maintainer's
// computer (docs/update-signing.md, section 4). Nothing is signed before they are equal: it is the only protection against a
// runner that somebody changed.
//
//   node tools/compare-packages.mjs <package of CI> <own package>       0: equal, 1: they differ or cannot be read
//
// What counts for each entry: its name, kind, mode, owner, size, the SHA-256 of its content, and where a link leads. Times, the
// order of the entries and the headers of the archive do not count, as another version of tar or gzip writes them in its own
// way. So two different checksums of the archives mean nothing. A package that this tool cannot read to its last byte is
// refused, also one with an entry twice: another program could unpack something else from it than what was compared.
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';

const BLOCK = 512;
const MAX_UNPACKED = 2 * 1024 ** 3 - 1;
const KINDS = { 0: 'file', '\0': 'file', 1: 'hard link', 2: 'symbolic link', 5: 'folder' };
/** What a header before an entry may set. Everything else, such as another owner, is refused. */
const PAX_KEYS = new Set(['path', 'linkpath', 'size', 'mtime', 'atime', 'ctime']);

const fail = (message) => {
    throw new Error(message);
};
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const utf8 = new TextDecoder('utf-8', { fatal: true });

function text(bytes) {
    const end = bytes.indexOf(0);
    try {
        return utf8.decode(end < 0 ? bytes : bytes.subarray(0, end));
    } catch {
        return fail('a name that is not UTF-8');
    }
}

function number(header, at, length, what) {
    const m = /^ *([0-7]+)[ \0]*$|^\0+$/.exec(header.toString('latin1', at, at + length)) ?? fail(`a ${what} that is no octal number`);
    return Number.parseInt(m[1] ?? '0', 8);
}

/** The records "<length> <key>=<value>\n" of a pax header. */
function paxRecords(data) {
    const records = new Map();
    for (let at = 0; at < data.length;) {
        const m = /^([1-9]\d{0,5}) ([^=\n]+)=/.exec(data.toString('latin1', at, at + 200)) ?? fail('a broken pax header');
        const end = at + Number(m[1]);
        if (end > data.length || data[end - 1] !== 0x0a || at + m[0].length > end - 1) fail('a broken pax header');
        if (!PAX_KEYS.has(m[2]) || records.has(m[2])) fail(`a pax header with ${JSON.stringify(m[2])}${records.has(m[2]) ? ' twice' : ''}`);
        const value = data.subarray(at + m[0].length, end - 1);
        if (value.includes(0)) fail('a pax header with a NUL');
        records.set(m[2], text(value));
        at = end;
    }
    return records;
}

function unzip(packed) {
    let result;
    try {
        result = gunzipSync(packed, { info: true, maxOutputLength: MAX_UNPACKED });
    } catch (error) {
        return fail(`it is not a complete gzip file (${error.code ?? error.message})`);
    }
    if (result.engine.bytesWritten !== packed.length) fail('it has data after its end');
    return result.buffer;
}

/** The entries of a .tar.gz by name: { kind, mode, owner, size, sha256, link, data }. */
export function readPackage(packed) {
    const tar = unzip(packed);
    const entries = new Map();
    let next = new Map(); // what the headers before an entry say about it
    let at = 0;
    const take = (length) => {
        if (at + length > tar.length) fail('it ends too early');
        at += length;
        return tar.subarray(at - length, at);
    };
    for (;;) {
        const header = take(BLOCK);
        if (header.every((byte) => byte === 0)) {
            if (next.size > 0) fail('its last header has no entry');
            if (!take(BLOCK).every((byte) => byte === 0) || !tar.subarray(at).every((byte) => byte === 0)) fail('it has data after its end');
            break;
        }
        const sum = header.reduce((total, byte, i) => total + (i >= 148 && i < 156 ? 0x20 : byte), 0);
        if (sum !== number(header, 148, 8, 'checksum')) fail('a header with a wrong checksum');
        const type = String.fromCharCode(header[156]);
        const magic = header.toString('latin1', 257, 265);
        if (magic !== 'ustar\x0000' && magic !== 'ustar  \0') fail('it is no tar archive of a known kind');
        const size = next.has('size') && 'xLK'.includes(type) === false ? Number(next.get('size')) : number(header, 124, 12, 'size');
        if (!Number.isSafeInteger(size) || size < 0) fail('a size that is no number');
        const data = take(size);
        take((BLOCK - (size % BLOCK)) % BLOCK);

        const before = type === 'x' ? paxRecords(data) : type === 'L' ? new Map([['path', text(data)]]) : type === 'K' ? new Map([['linkpath', text(data)]]) : null;
        if (before !== null) {
            for (const [key, value] of before) next.set(key, next.has(key) ? fail(`two headers for ${key}`) : value);
            continue;
        }
        const kind = KINDS[type] ?? fail(`an entry of the kind ${JSON.stringify(type)}`);
        const prefix = magic === 'ustar\x0000' ? text(header.subarray(345, 500)) : '';
        const full = next.get('path') ?? `${prefix === '' ? '' : `${prefix}/`}${text(header.subarray(0, 100))}`;
        const link = next.get('linkpath') ?? text(header.subarray(157, 257));
        next = new Map();
        const name = full.replace(/\/$/, '');
        if (full !== name && kind !== 'folder') fail(`${JSON.stringify(full)} is no folder`);
        if (name === '' || entries.has(name)) fail(`the entry ${JSON.stringify(name)} ${name === '' ? 'has no name' : 'is in it twice'}`);
        if (kind !== 'file' && size !== 0) fail(`the ${kind} ${JSON.stringify(name)} has data`);
        entries.set(name, {
            kind, mode: number(header, 100, 8, 'mode').toString(8).padStart(4, '0'),
            owner: `${number(header, 108, 8, 'user')}:${number(header, 116, 8, 'group')} ${text(header.subarray(265, 297))}:${text(header.subarray(297, 329))}`,
            size, sha256: sha256(data), link, data,
        });
    }
    return entries;
}

/** The differences of two packages, one line for each; empty when their contents are equal. */
export function differences(ours, theirs, [first, second] = ['the first', 'the second']) {
    const out = [];
    for (const name of [...new Set([...ours.keys(), ...theirs.keys()])].sort()) {
        const [a, b] = [ours.get(name), theirs.get(name)];
        if (!a || !b) out.push(`${JSON.stringify(name)}: only in ${a ? first : second}`);
        else for (const what of ['kind', 'mode', 'owner', 'link', 'size', 'sha256']) {
            if (a[what] !== b[what]) out.push(`${JSON.stringify(name)}: ${what} ${JSON.stringify(a[what])} in ${first}, ${JSON.stringify(b[what])} in ${second}`);
        }
    }
    return out;
}

function open(path) {
    const packed = readFileSync(path);
    try {
        return { path, sha256: sha256(packed), entries: readPackage(packed) };
    } catch (error) {
        return fail(`${path}: ${error.message}`);
    }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const paths = process.argv.slice(2);
    if (paths.length !== 2) {
        console.error('usage: compare-packages.mjs <package of CI> <own package>');
        process.exit(2);
    }
    try {
        if (realpathSync(paths[0]) === realpathSync(paths[1])) fail('these are the same file; the second one must be built on this computer');
        const [ci, own] = paths.map(open);
        for (const { path, sha256: sum } of [ci, own]) console.log(`${sum}  ${path}`);
        const found = differences(ci.entries, own.entries, ['the package of CI', 'the own package']);
        for (const line of found.slice(0, 50)) console.error(line);
        if (found.length > 0) fail(`${found.length} differences. Sign nothing until the reason is known.`);
        const files = [...ci.entries.values()].filter((entry) => entry.kind === 'file');
        console.log(`equal: ${ci.entries.size} entries, ${files.length} files with ${files.reduce((sum, { size }) => sum + size, 0)} bytes`);
    } catch (error) {
        console.error(`compare-packages: ${error.message}`);
        process.exit(1);
    }
}
