// Makes the one archive with the source code of the barcode reader, zbar-wasm-0.11.0-source.tar.gz, which lies beside the
// package on the page of each release (NOTICES.md, entry zbar-wasm: the LGPL wants the source at the same place).
//
//   node tools/source-archive.mjs <folder> <out folder>
//
// <folder> holds the two archives below, as their projects publish them; both must have the SHA-256 written here. The same two
// files always give the same bytes, with every version of Node: the order, the times and the owner are fixed, and the gzip
// layer only stores (the two archives in it are compressed already). NOTICES.md names the SHA-256 of the result, and
// tools/publish-release.mjs refuses another file. Later releases take the file from the release before.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { crc32 } from 'node:zlib';

export const NAME = 'zbar-wasm-0.11.0-source.tar.gz';
export const PARTS = [
    { from: 'zbar-wasm/zbar-wasm-0.11.0.tar.gz', sha256: '69eddfeefa65519c9d313e055b7a3041c08becc78f639d1c8890c1cf5c6cffd7' },
    { from: 'zbar/zbar-0.23.90.tar.gz', sha256: 'ff857dd7e3dbe043dac3765b5182c91dfd0477800713a75d15287d797cee60fa' },
];
const README = `The source code of the barcode reader in ItemLogistics
(wwwroot/lib/zbar-wasm of the package: zbar.wasm and index.js)

zbar-wasm-0.11.0.tar.gz
    @undecaf/zbar-wasm 0.11.0 by F. Kasper, commit
    c04ab59682681e27a24b36b36084806437a5d224 of
    https://github.com/undecaf/zbar-wasm
zbar-0.23.90.tar.gz
    ZBar 0.23.90, from
    https://linuxtv.org/downloads/zbar/zbar-0.23.90.tar.gz

Both are unchanged and under the GNU Lesser General Public License,
version 2.1 or later. Its text is in both archives.

To build the files: unpack zbar-wasm-0.11.0.tar.gz, put zbar-0.23.90.tar.gz
into its folder (its Makefile fetches that file otherwise), then run
"npm install" and "make dist" there. The Makefile uses Emscripten 3.1.44 in
a container. The new zbar.wasm and index.js can take the place of the two
files of an installed release.
`;
/** The time of the commit c04ab596 of zbar-wasm, in seconds. */
const TIME = 1716417503;

const sha256 = (data) => createHash('sha256').update(data).digest('hex');
const octal = (value, length) => `${value.toString(8).padStart(length - 1, '0')}\0`;

/** A header of the tar format (ustar) for a file or a folder of the owner 0. */
function header(name, size, folder) {
    const h = Buffer.alloc(512);
    h.write(name, 0, 100, 'latin1');
    h.write(octal(folder ? 0o755 : 0o644, 8) + octal(0, 8) + octal(0, 8) + octal(size, 12) + octal(TIME, 12), 100, 'latin1');
    h.write(`        ${folder ? '5' : '0'}`, 148, 'latin1');
    h.write('ustar\x0000', 257, 'latin1');
    h.write(`${h.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148, 'latin1');
    return h;
}

/** A gzip file that only stores its data, in blocks of at most 65535 bytes. */
function stored(data) {
    const out = [Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 255])];
    for (let at = 0; at < data.length; at += 0xffff) {
        const part = data.subarray(at, at + 0xffff);
        const head = Buffer.alloc(5);
        head[0] = at + part.length === data.length ? 1 : 0;
        head.writeUInt16LE(part.length, 1);
        head.writeUInt16LE(part.length ^ 0xffff, 3);
        out.push(head, part);
    }
    const end = Buffer.alloc(8);
    end.writeUInt32LE(crc32(data), 0);
    end.writeUInt32LE(data.length, 4);
    return Buffer.concat([...out, end]);
}

/** A .tar.gz with one folder and these files in it ({ name, data }), always the same bytes. */
export function archive(folder, files) {
    const out = [header(`${folder}/`, 0, true)];
    for (const { name, data } of files) out.push(header(`${folder}/${name}`, data.length, false), data, Buffer.alloc((512 - (data.length % 512)) % 512));
    return stored(Buffer.concat([...out, Buffer.alloc(1024)]));
}

/** The bytes of the archive, from the folder with the two parts. */
export function sourceArchive(folder, parts = PARTS) {
    const files = parts.map(({ from, sha256: expected }) => {
        const data = readFileSync(join(folder, from));
        if (sha256(data) !== expected) throw new Error(`${join(folder, from)} has the SHA-256 ${sha256(data)}, expected ${expected}`);
        return { name: from.split('/').pop(), data };
    });
    return archive(NAME.replace('.tar.gz', ''), [{ name: 'README', data: Buffer.from(README) }, ...files]);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    const args = process.argv.slice(2);
    if (args.length !== 2) {
        console.error('usage: source-archive.mjs <folder with the two archives> <out folder>');
        process.exit(2);
    }
    try {
        const data = sourceArchive(resolve(args[0]));
        writeFileSync(join(resolve(args[1]), NAME), data, { flag: 'wx' });
        console.log(`${sha256(data)}  ${NAME}`);
    } catch (error) {
        console.error(`source-archive: ${error.message}`);
        process.exit(1);
    }
}
