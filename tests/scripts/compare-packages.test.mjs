// Tests for tools/compare-packages.mjs with packages that GNU tar makes, and for tools/source-archive.mjs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import { readPackage } from '../../tools/compare-packages.mjs';
import { archive, NAME, PARTS, sourceArchive } from '../../tools/source-archive.mjs';

const tool = fileURLToPath(new URL('../../tools/compare-packages.mjs', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'compare-packages-'));
after(() => rmSync(work, { recursive: true, force: true }));
const sha256 = (data) => createHash('sha256').update(data).digest('hex');
let next = 0;

// More than 100 characters: each kind of archive writes such a name in its own way
const LONG = `${'a-long-name-'.repeat(10)}ü.js`;
const tree = join(work, 'tree');
mkdirSync(join(tree, 'app/node'), { recursive: true });
writeFileSync(join(tree, 'app/VERSION'), '1.0.0\n');
writeFileSync(join(tree, 'app/node/node'), Buffer.alloc(3000, 7), { mode: 0o755 });
writeFileSync(join(tree, 'app/node', LONG), 'x');

/** Packs a copy of the tree after change(app), with these options of tar. */
function pack(change = () => {}, options = ['--format=pax'], gzip = {}) {
    const copy = join(work, `copy-${next++}`);
    cpSync(tree, copy, { recursive: true });
    change(join(copy, 'app'));
    const tar = spawnSync('tar', ['-C', copy, '--sort=name', '--mtime=@1700000000', '--owner=0', '--group=0', '--numeric-owner', ...options, '-cf', '-', 'app'], { maxBuffer: 1e8 });
    assert.equal(tar.status, 0, String(tar.stderr));
    return save(gzipSync(tar.stdout, gzip));
}
function save(data) {
    const path = join(work, `package-${next++}.tar.gz`);
    writeFileSync(path, data);
    return path;
}
const compare = (...paths) => spawnSync(process.execPath, [tool, ...paths], { encoding: 'utf8' });
const first = pack();

test('equal files in archives of two kinds, with other times, order and compression, are equal', () => {
    for (const other of [pack(), pack(undefined, ['--format=gnu', '--mtime=@1600000000'], { level: 1 }), pack(undefined, ['--format=pax', '--sort=none'])]) {
        const result = compare(first, other);
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stdout, /^equal: 5 entries, 3 files with 3007 bytes$/m);
        assert.ok(result.stdout.includes(sha256(readFileSync(first))), 'the checksum of the compared package is shown');
    }
    assert.notEqual(sha256(readFileSync(first)), sha256(readFileSync(pack(undefined, ['--format=gnu']))));
});

test('one byte, a mode, an owner, a file more, a file less, a link in place of a file: each is a difference', () => {
    const cases = [
        [pack((app) => writeFileSync(join(app, 'VERSION'), '1.0.1\n')), /"app\/VERSION": sha256/],
        [pack((app) => writeFileSync(join(app, 'VERSION'), '1.0.0\n\n')), /"app\/VERSION": size 6 in the package of CI, 7 in the own package/],
        [pack((app) => chmodSync(join(app, 'node/node'), 0o644)), /"app\/node\/node": mode "0755" in the package of CI, "0644"/],
        [pack((app) => chmodSync(join(app, 'node/node'), 0o4755)), /"app\/node\/node": mode "0755" in the package of CI, "4755"/],
        [pack(undefined, ['--format=pax', '--owner=1']), /"app": owner "0:0 :" in the package of CI, "1:0 :"/],
        [pack((app) => writeFileSync(join(app, 'more'), '')), /"app\/more": only in the own package/],
        [pack((app) => mkdirSync(join(app, 'empty'))), /"app\/empty": only in the own package/],
        [pack((app) => rmSync(join(app, 'node', LONG))), /ü\.js": only in the package of CI/],
        [pack((app) => { rmSync(join(app, 'VERSION')); symlinkSync('/etc/passwd', join(app, 'VERSION')); }), /"app\/VERSION": kind "file" in the package of CI, "symbolic link"/],
    ];
    for (const [other, reason] of cases) {
        const result = compare(first, other);
        assert.equal(result.status, 1);
        assert.match(result.stderr, reason);
        assert.match(result.stderr, /Sign nothing until the reason is known/);
        assert.doesNotMatch(result.stdout, /equal/);
    }
});

test('a package that cannot be read to its last byte, or has an entry twice, is refused', () => {
    const packed = readFileSync(first);
    const tar = gunzipSync(packed);
    const end = tar.length - 1024;
    const twice = join(work, 'twice.tar');
    assert.equal(spawnSync('tar', ['-C', tree, '-cf', twice, 'app/VERSION', 'app/VERSION', '--hard-dereference']).status, 0);
    const changed = (at, text) => {
        const copy = Buffer.from(tar);
        copy.write(text, at, 'latin1');
        return gzipSync(copy);
    };
    const cases = [
        [gzipSync(readFileSync(twice)), /"app\/VERSION" is in it twice/],
        [packed.subarray(0, packed.length - 20), /not a complete gzip file/],
        [Buffer.concat([packed, Buffer.alloc(3)]), /data after its end/],
        [Buffer.concat([packed, Buffer.from('more')]), /not a complete gzip file|data after its end/],
        [Buffer.concat([packed, gzipSync(Buffer.from('more'))]), /data after its end/],
        [gzipSync(tar.subarray(0, 512)), /ends too early/],
        [changed(end, 'hidden'), /data after its end/],
        [changed(tar.length - 5, 'x'), /data after its end/],
        [changed(0, 'b'), /wrong checksum/],
        [Buffer.from('no package'), /not a complete gzip file/],
    ];
    for (const [data, reason] of cases) {
        const result = compare(save(data), first);
        assert.equal(result.status, 1);
        assert.match(result.stderr, reason);
    }
    assert.match(compare(first, first).stderr, /the same file/);
    assert.equal(compare(first).status, 2);
});

test('an owner in a header that tar allows, but nobody reads here, is refused', () => {
    const other = pack(undefined, ['--format=pax', '--pax-option=uid:=5']);
    assert.match(compare(first, other).stderr, /a pax header with "uid"/);
    assert.match(compare(first, pack(undefined, ['--format=pax', '--pax-option=comment=x'])).stderr, /an entry of the kind "g"/);
});

test('the source archive: the same files always give the same bytes, which tar and gzip read', () => {
    const files = [{ name: 'one', data: Buffer.from('1') }, { name: 'two', data: Buffer.alloc(200_000, 2) }];
    const made = archive('sources', files);
    // Not from this computer, its time or its Node: a fixed value
    assert.equal(sha256(made), '87119521cdefb6dc05af5ee11a437c423bd14c9ec8f55358d520c4fc10a65c53');
    const out = join(work, 'sources');
    mkdirSync(out);
    const path = save(made);
    const unpacked = spawnSync('tar', ['-xzf', path, '-C', out], { encoding: 'utf8' });
    assert.equal(unpacked.status, 0, unpacked.stderr);
    assert.deepEqual(readdirSync(join(out, 'sources')), ['one', 'two']);
    assert.ok(readFileSync(join(out, 'sources/two')).equals(files[1].data));
    assert.deepEqual([...readPackage(made).keys()], ['sources', 'sources/one', 'sources/two']);
});

test('the source archive is made of the two archives with their known checksums only', () => {
    const from = join(work, 'parts');
    const parts = PARTS.map((part) => ({ ...part, sha256: sha256(part.from) }));
    for (const { from: name } of parts) {
        mkdirSync(join(from, name, '..'), { recursive: true });
        writeFileSync(join(from, name), name);
    }
    const folder = NAME.replace('.tar.gz', '');
    assert.deepEqual([...readPackage(sourceArchive(from, parts)).keys()], [folder, `${folder}/README`, `${folder}/zbar-wasm-0.11.0.tar.gz`, `${folder}/zbar-0.23.90.tar.gz`]);
    assert.throws(() => sourceArchive(from), /zbar-wasm-0\.11\.0\.tar\.gz has the SHA-256/);
});
