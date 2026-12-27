// Tests for .forgejo/scripts/fetch-node.sh, without network: the pins are well-formed, CI runs the pinned Node, and a
// file with a wrong hash is refused, from a local mirror and from the cache.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const script = fileURLToPath(new URL('../../.forgejo/scripts/fetch-node.sh', import.meta.url));
const source = readFileSync(script, 'utf8');
const pin = (name) => source.match(new RegExp(`^${name}=(\\S+)$`, 'm'))?.[1];
const version = pin('NODE_VERSION');
const hashes = ['SHA256_LINUX_X64_TAR_GZ', 'SHA256_LINUX_X64_TAR_XZ'];

function run(args, env) {
    return spawnSync('sh', [script, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
}

test('the Node pin is a version and two SHA256 values', () => {
    assert.match(version ?? '', /^\d+\.\d+\.\d+$/);
    const values = hashes.map(pin);
    for (const [i, value] of values.entries()) assert.match(value ?? '', /^[0-9a-f]{64}$/, hashes[i]);
    assert.equal(new Set(values).size, values.length, 'two files with the same hash');
    assert.ok(source.includes(`https://nodejs.org/dist/v${version}/SHASUMS256.txt`), 'the comment names another release');
});

test('the server jobs of CI, the browser test job and the release job run on the pinned Node', () => {
    for (const name of ['ci.yml', 'postgres-15.yml', 'e2e.yml', 'e2e-postgres.yml', 'release.yml']) {
        const workflow = readFileSync(new URL(`../../.forgejo/workflows/${name}`, import.meta.url), 'utf8');
        const images = [...workflow.matchAll(/image:\s*node:(\S+)/g)].map((m) => m[1]);
        assert.ok(images.length > 0, `no node image in ${name}`);
        for (const image of images) assert.match(image, new RegExp(`^${version.replaceAll('.', '\\.')}-`), `${name}: ${image}`);
    }
});

test('an unknown file name is refused', () => {
    const result = run(['linux-arm64.tar.gz'], {});
    assert.equal(result.status, 2);
    assert.match(result.stderr, /usage/);
});

test('a download with a wrong hash is refused and not kept', (t) => {
    const work = mkdtempSync(join(tmpdir(), 'fetch-node-'));
    t.after(() => rmSync(work, { recursive: true, force: true }));
    mkdirSync(join(work, 'mirror', `v${version}`), { recursive: true });
    writeFileSync(join(work, 'mirror', `v${version}`, `node-v${version}-linux-x64.tar.gz`), 'not node');
    const env = { NODE_CACHE_DIR: join(work, 'cache'), NODE_DIST_MIRROR: pathToFileURL(join(work, 'mirror')).href };

    const result = run(['linux-x64.tar.gz'], env);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /SHA256 mismatch/);
    assert.equal(result.stdout, '');
    const kept = join(work, 'cache', `v${version}`, `node-v${version}-linux-x64.tar.gz`);
    assert.equal(existsSync(kept), false);
    assert.deepEqual(readdirSync(join(work, 'cache', `v${version}`)), [], 'a partial download was left');

    // A cached file with a wrong hash is thrown away, downloaded again, and still refused.
    writeFileSync(kept, 'also not node');
    const again = run(['linux-x64.tar.gz'], env);
    assert.equal(again.status, 1);
    assert.match(again.stderr, /wrong SHA256, downloading it again/);
    assert.equal(existsSync(kept), false);
});

