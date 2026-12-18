// The updater's tar reader (docs/offline-updates.md, section 4.4, step 2): a good archive comes out byte for byte
// with modes 0755/0644, also one GNU tar packed as package-linux.sh does, and every rule refuses its case with check 6.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { createReadStream } from 'node:fs';
import { extractTar, extractTarGz, paxRecords } from '../src/update/tar.ts';
import { paxData, tarArchive, tarHeader, type TarEntry } from '../src/update/tar-write.ts';
import { UpdateRefused } from '../src/update/verify.ts';
import { workFolder } from './update-helpers.ts';

const dir = workFolder();
let n = 0;
const fresh = (): string => {
    const d = join(dir, `x${n++}`);
    mkdirSync(d);
    return d;
};
const BASE: TarEntry[] = [{ name: 'app/', type: '5' }, { name: 'app/node/', type: '5' }];
const extract = (archive: Buffer, maxBytes = 10_000, exact = false) =>
    extractTar(Readable.from([archive]), fresh(), { maxBytes, exact });

async function refused(archive: Buffer, pattern: RegExp, maxBytes = 10_000, exact = false): Promise<void> {
    const out = fresh();
    await assert.rejects(extractTar(Readable.from([archive]), out, { maxBytes, exact }), (error: unknown) => {
        assert.ok(error instanceof UpdateRefused, String(error));
        assert.equal(error.step, 6);
        assert.match(error.message, pattern);
        return true;
    });
}

test('a good archive comes out byte for byte, files 0755 or 0644, folders 0755', async () => {
    const out = fresh();
    const big = Buffer.alloc(3 * 1024 * 1024 + 7, 7);
    const archive = tarArchive([...BASE,
        { name: 'app/InventoryStore.App', data: '#!/bin/sh\n', mode: 0o750 },
        { name: 'app/node/big.bin', data: big, mode: 0o600 },
        { name: 'app/VERSION', data: '27.0115.0930-plus\n', mode: 0o664 }]);
    // Split into odd chunks, as a gunzip stream hands them over.
    const chunks = [];
    for (let i = 0; i < archive.length; i += 777) chunks.push(archive.subarray(i, i + 777));
    const result = await extractTar(Readable.from(chunks), out, { maxBytes: big.length + 28, exact: true });
    assert.deepEqual(result, { files: 3, folders: 1, bytes: big.length + 28 });
    assert.deepEqual(readFileSync(join(out, 'node/big.bin')), big);
    assert.equal(readFileSync(join(out, 'VERSION'), 'utf8'), '27.0115.0930-plus\n');
    const mode = (p: string) => (lstatSync(join(out, p)).mode & 0o7777).toString(8);
    assert.equal(mode('InventoryStore.App'), '755');
    assert.equal(mode('node/big.bin'), '644');
    assert.equal(mode('VERSION'), '644');
    assert.equal(mode('node'), '755');
});

test('long names through pax path records, and the pax keys GNU tar writes', async () => {
    const long = `app/node/${'d'.repeat(120)}/${'f'.repeat(120)}`;
    const archive = tarArchive([...BASE,
        { name: 'app/node/PaxHeaders/d', type: 'x', data: paxData({ path: `app/node/${'d'.repeat(120)}/` }) },
        { name: 'app/node/ddd', type: '5' },
        { name: 'app/node/PaxHeaders/f', type: 'x', data: paxData({ path: long, mtime: '1700000000', size: '4' }) },
        { name: 'app/node/fff', data: 'long', size: 0 }]);
    // The pax size (4) wins over the header's 0; the data written is 4 bytes.
    const out = fresh();
    await extractTar(Readable.from([archive]), out, { maxBytes: 4, exact: true });
    assert.equal(readFileSync(join(out, long.slice(4)), 'utf8'), 'long');
    assert.deepEqual([...paxRecords(paxData({ path: 'app/ü' })).entries()], [['path', 'app/ü']]);
});

test('an archive GNU tar packs the way package-linux.sh does is read', async (t) => {
    const tree = join(dir, 'gnu/app');
    mkdirSync(join(tree, 'node/texts'), { recursive: true });
    mkdirSync(join(tree, 'x'.repeat(110)), { recursive: true });
    writeFileSync(join(tree, 'InventoryStore.App'), '#!/bin/sh\n', { mode: 0o755 });
    writeFileSync(join(tree, 'node/texts/de.json'), '{"a":"Grüße"}');
    writeFileSync(join(tree, 'x'.repeat(110), 'y'.repeat(120)), 'deep');
    const tarball = join(dir, 'gnu.tar.gz');
    const packed = spawnSync('sh', ['-c', `tar -C "$1" --sort=name --format=pax --pax-option=exthdr.name=%d/PaxHeaders/%f,delete=atime,delete=ctime --mtime=@1700000000 --owner=0 --group=0 --numeric-owner -cf - app | gzip -n > "$2"`, 'sh', join(dir, 'gnu'), tarball], { encoding: 'utf8' });
    if (packed.status !== 0 || /unrecognized|invalid option/.test(packed.stderr)) {
        t.skip(`GNU tar is not here: ${packed.stderr.trim()}`);
        return;
    }
    const out = fresh();
    const result = await extractTarGz(createReadStream(tarball), out, { maxBytes: 28 + 'Grüße'.length + 1, exact: false });
    assert.equal(result.files, 3);
    assert.equal(readFileSync(join(out, 'x'.repeat(110), 'y'.repeat(120)), 'utf8'), 'deep');
    assert.equal(readFileSync(join(out, 'node/texts/de.json'), 'utf8'), '{"a":"Grüße"}');
    assert.deepEqual(readdirSync(out).sort(), ['InventoryStore.App', 'node', 'x'.repeat(110)]);
});

test('names: "..", absolute, outside app/, empty or "." parts, control characters, before their folder, twice', async () => {
    const file = (name: string, extra: Partial<TarEntry> = {}): Buffer => tarArchive([...BASE, { name, data: 'x', ...extra }]);
    await refused(file('app/../etc/passwd'), /leads out with "\.\."/);
    await refused(file('app/node/../../x'), /leads out with "\.\."/);
    await refused(file('/etc/passwd'), /absolute path/);
    await refused(file('other/x'), /outside app\//);
    await refused(file('appx/x'), /outside app\//);
    await refused(file('./app/x'), /empty or "\." part/);
    await refused(file('app//x'), /empty or "\." part/);
    await refused(file('app/a\nb'), /control character/);
    await refused(file('app/a\\b'), /control character or backslash/);
    await refused(file('app/later/x'), /before its folder/);
    await refused(tarArchive([...BASE, { name: 'app/x', data: 'a' }, { name: 'app/x', data: 'b' }]), /"app\/x" twice/);
    await refused(tarArchive([...BASE, { name: 'app/node/', type: '5' }]), /twice/);
    await refused(tarArchive([{ name: 'app', data: 'x' }]), /a file named app/);
    await refused(tarArchive([...BASE, { name: 'app/x', type: 'x', data: paxData({ path: '/etc/shadow' }) }, { name: 'app/x', data: 'x' }]), /absolute path/);
    await refused(tarArchive([...BASE, { name: 'app/x', type: 'x', data: paxData({ path: 'app/../x' }) }, { name: 'app/x', data: 'x' }]), /"\.\."/);
    await refused(tarArchive([...BASE, { name: 'x', prefix: 'app/..' , data: 'x' }]), /"\.\."/);
});

test('links, devices, FIFOs and other kinds are refused', async () => {
    const kind = (type: string, linkname = ''): Buffer => tarArchive([...BASE, { name: 'app/x', type, linkname }]);
    await refused(kind('2', '/etc/shadow'), /a symbolic link/);
    await refused(kind('1', 'app/node'), /a hard link/);
    await refused(kind('3'), /a character device/);
    await refused(kind('4'), /a block device/);
    await refused(kind('6'), /a FIFO/);
    await refused(kind('7'), /a contiguous file/);
    await refused(kind('S'), /kind "S"/);
    await refused(kind('g'), /a global pax header/);
    await refused(kind('L'), /a GNU long name/);
    await refused(kind('K'), /a GNU long link name/);
});

test('setuid, setgid and sticky bits are refused', async () => {
    for (const mode of [0o4755, 0o2755, 0o1755]) {
        await refused(tarArchive([...BASE, { name: 'app/x', data: 'x', mode }]), /setuid, setgid or sticky bit/);
    }
    await refused(tarArchive([...BASE, { name: 'app/d/', type: '5', mode: 0o1777 }]), /sticky/);
});

test('more bytes than the manifest names are refused while reading; with exact also fewer', async () => {
    const archive = tarArchive([...BASE, { name: 'app/a', data: 'x'.repeat(600) }, { name: 'app/b', data: 'y'.repeat(600) }]);
    await refused(archive, /more than the 1000 bytes its manifest names/, 1000);
    await refused(archive, /unpacks to 1200 bytes, but its manifest names 1300/, 1300, true);
    assert.equal((await extract(archive, 1200, true)).bytes, 1200);
    // A header that claims more than the manifest is refused before its data is read.
    await refused(tarArchive([...BASE, { name: 'app/a', data: 'x', size: 50_000 }]), /more than/, 1000);
});

test('broken archives: checksum, magic, base-256 numbers, pax records, truncation, data after the end, not gzip', async () => {
    const good = tarArchive([...BASE, { name: 'app/a', data: 'abc' }]);
    const flipped = Buffer.from(good);
    flipped[1024 + 10]! ^= 1;
    await refused(flipped, /wrong checksum/);
    await refused(tarArchive([...BASE, { name: 'app/a', data: 'x', magic: 'ustar  \0' }]), /not a POSIX/);
    const base256 = tarHeader({ name: 'app/a', size: 1 });
    base256[124] = 0x80;
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 0x20 : base256[i]!;
    base256.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'latin1');
    await refused(Buffer.concat([tarArchive(BASE, { end: false }), base256, Buffer.alloc(1536)]), /size field is not an octal number/);
    const pax = (data: Buffer | string): Buffer => tarArchive([...BASE, { name: 'app/h', type: 'x', data }, { name: 'app/a', data: 'x' }]);
    await refused(pax(paxData({ uid: '0' })), /key "uid", which is not allowed/);
    await refused(pax(paxData({ 'SCHILY.xattr.security.capability': 'x' })), /not allowed/);
    await refused(pax('5 a\n'), /broken pax header/);
    await refused(pax('30 path=app/a\n'), /broken pax header/);
    await refused(pax(`${paxData({ path: 'app/a' }).toString()}${paxData({ path: 'app/b' }).toString()}`), /"path" twice/);
    await refused(pax(paxData({ size: 'x' })), /pax size that is not a number/);
    await refused(tarArchive([...BASE, { name: 'app/h', type: 'x', data: paxData({ mtime: '1' }) }, { name: 'app/h2', type: 'x', data: paxData({ mtime: '1' }) }]), /two pax headers/);
    await refused(tarArchive([...BASE, { name: 'app/h', type: 'x', data: paxData({ mtime: '1' }) }]), /after a pax header without its entry/);
    await refused(good.subarray(0, good.length - 1024), /truncated/);
    await refused(good.subarray(0, 1024 + 512 + 100), /truncated/);
    await refused(Buffer.concat([good, Buffer.from('trailing')]), /data after its end/);
    await refused(Buffer.concat([good, Buffer.alloc(1024 * 1024 + 10240)]), /more than 1048576 bytes of padding after its end/);
    assert.equal((await extract(Buffer.concat([good, Buffer.alloc(1024 * 1024 - 1024)]))).files, 1, 'padding up to 1 MiB is fine');
    await refused(Buffer.concat([tarArchive(BASE, { end: false }), Buffer.alloc(512), tarHeader({ name: 'app/a', size: 0 })]), /empty block in the middle/);
    await refused(tarArchive([...BASE, { name: 'app/d/', type: '5', size: 3, data: 'abc' }]), /folder with data/);

    await assert.rejects(extractTarGz(Readable.from([Buffer.from('not gzip at all')]), fresh(), { maxBytes: 10 }),
        (e: unknown) => e instanceof UpdateRefused && /not a valid gzip/.test(e.message));
    const out = fresh();
    assert.equal((await extractTarGz(Readable.from([gzipSync(good)]), out, { maxBytes: 3 })).files, 1);
});

test('folders come out 0755 also under a strict umask (sudo hands on the caller\'s 027 or 077)', async () => {
    const before = process.umask(0o077);
    let out: string;
    try {
        out = fresh();
        await extractTar(Readable.from([tarArchive([...BASE, { name: 'app/node/deep/', type: '5' },
            { name: 'app/node/deep/f.txt', data: 'x', mode: 0o644 }])]), out, { maxBytes: 1 });
    } finally {
        process.umask(before);
    }
    const mode = (p: string) => (lstatSync(join(out, p)).mode & 0o7777).toString(8);
    assert.deepEqual([mode('node'), mode('node/deep'), mode('node/deep/f.txt')], ['755', '755', '644']);
});
