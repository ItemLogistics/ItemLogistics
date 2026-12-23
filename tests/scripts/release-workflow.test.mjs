// Tests for the release path of phase P0 (docs/offline-updates.md): release.yml runs for release tags only and
// publishes nothing but a draft; package-linux.sh packs the product package without the test instance's deploy/ files
// and both archives reproducibly; publish-release.mjs against a stand-in for the Forgejo API on 127.0.0.1.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { publishDraft } from '../../.forgejo/scripts/publish-release.mjs';

const read = (path) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');
const workflow = read('.forgejo/workflows/release.yml');
const pack = read('.forgejo/scripts/package-linux.sh');

test('release.yml runs on a pushed release tag only, never for a branch, a pull request or by hand', () => {
    const on = workflow.match(/^on:\n((?:[ #].*\n|\n)*?)(?=^\S)/m)?.[1];
    assert.ok(on, 'no on: block');
    const keys = on.split('\n').filter((line) => /^\s*[a-z_]+:/.test(line)).map((line) => line.trim());
    assert.deepEqual(keys, ['push:', 'tags:']);
    assert.match(workflow, /^\s+if: startsWith\(github\.ref, 'refs\/tags\/v'\)$/m);
    for (const word of ['branches', 'pull_request', 'workflow_dispatch', 'schedule', 'paths-ignore']) {
        assert.ok(!on.includes(word), word);
    }
    // The checks that stop a wrong tag come before the build and the upload.
    // The signing keys are checked before the build (a real key is committed) and after it (the packed updater trusts
    // exactly that key, no test key).
    const order = ['rev-list --first-parent origin/master', '[ "v${version}" = "$tag" ]',
        'run: node .forgejo/scripts/check-trusted-keys.mjs\n', 'csharp-lines.sh', 'dotnet test',
        'node --test tests/scripts/*.test.mjs tests/contract/*.test.mjs tests/shared-db/*.test.mjs', 'npm test',
        'package-linux.sh release', 'dump-routes.sh --check', "grep -q '^app/deploy/' ../entries.txt",
        "grep -qx 'app/system/install.sh' ../entries.txt", "grep -qx 'app/node/update.mjs' ../entries.txt",
        'tar -xzOf "$name" app/node/update.mjs > ../update.mjs',
        'node ../.forgejo/scripts/check-trusted-keys.mjs ../update.mjs', 'publish-release.mjs'];
    const at = order.map((needle) => workflow.indexOf(needle));
    for (const [i, position] of at.entries()) assert.ok(position > 0, `release.yml lacks ${order[i]}`);
    assert.deepEqual([...at].sort((a, b) => a - b), at, 'steps out of order');
    assert.equal(workflow.match(/publish-release\.mjs/g).length, 1);
    assert.match(workflow, /"\$name" "\$name\.sha256" "\$name\.manifest\.json"$/m);
    assert.doesNotMatch(workflow, /secrets\./, 'the automatic token is enough for a release');
    assert.doesNotMatch(workflow, /\.exe|windows|inventory-store-plus/i);
    assert.doesNotMatch(workflow, /TEST_UPDATE_KEYS/, 'a release is never a test build');
    // Normal CI builds may carry test keys and no real key yet: the key check is for releases only.
    assert.doesNotMatch(read('.forgejo/workflows/ci.yml'), /check-trusted-keys/);
});

test('the server tests of a release find the same small disk as those of ci.yml', () => {
    const disk = (text) => text.match(/^\s+options: .*(--tmpfs \/small-disk:size=\d+m)/m)?.[1];
    assert.ok(disk(read('.forgejo/workflows/ci.yml')), 'ci.yml has the disk');
    assert.equal(disk(workflow), disk(read('.forgejo/workflows/ci.yml')));
});

test('package-linux.sh packs the product package before the test instance\'s deploy/ files go in', () => {
    const product = pack.indexOf('pack "$product"');
    const manifest = pack.indexOf('release-manifest.mjs');
    const deploy = pack.indexOf('cp .forgejo/deploy/* "$rel/deploy/"');
    const app = pack.indexOf('pack "app-$sha.tar.gz"');
    assert.ok(product > 0 && manifest > product && deploy > manifest && app > deploy, 'wrong order');
    const system = pack.indexOf('cp linux/system/* "$rel/system/"');
    assert.ok(system > 0 && system < product, 'app/system/ is in the product package');
    assert.equal(pack.match(/^pack /gm).length, 2);
    assert.match(pack, /^product="itemlogistics-\$version-linux-x64\.tar\.gz"$/m);
    assert.match(pack, /^version=\$\(sh \.forgejo\/scripts\/release-version\.sh "\$sha"\)$/m);
    assert.match(pack, /^printf '%s\\n' "\$version" >"\$rel\/VERSION"$/m);
    assert.match(pack, /-p:InformationalVersion="\$version"/, 'App Info shows the same version');
    assert.match(pack, /"\$rel\/node\/node" \.forgejo\/scripts\/release-manifest\.mjs/, 'the pinned Node writes the manifest');
    // Reproducible: sorted pax entries without the process id in their names, fixed owner and time, gzip without a time.
    for (const flag of ['--sort=name', '--format=pax', 'exthdr.name=%d/PaxHeaders/%f', 'delete=atime,delete=ctime',
        '--mtime="@$commit_time"', '--owner=0 --group=0 --numeric-owner', '| gzip -n >']) {
        assert.ok(pack.includes(flag), flag);
    }
    // The test instance keeps its package name and its deployer, which replaces itself from the package's deploy/.
    const ci = read('.forgejo/workflows/ci.yml');
    assert.match(ci, /for f in "app-\$\{SHA\}\.tar\.gz" "app-\$\{SHA\}\.tar\.gz\.sha256"; do/);
    assert.match(ci, /^\s+run: sh \.forgejo\/scripts\/package-linux\.sh release$/m);
    // CI also builds the package without the .NET app, in a folder of its own, before anything is published
    const node = ci.match(/^ {10}FRONT: node\n {8}run: sh \.forgejo\/scripts\/package-linux\.sh (\S+)$/m);
    assert.equal(node?.[1], 'release-node');
    assert.ok(node.index > ci.indexOf('package-linux.sh release\n') && node.index < ci.indexOf('- name: Publish for the test instance'));
    assert.doesNotMatch(workflow, /FRONT/, 'a release is the default package');
    const deployer = read('.forgejo/deploy/deployer.sh');
    assert.match(deployer, /^\s+tarball="app-\$sha\.tar\.gz"$/m);
    assert.match(deployer, /^\s+new="\$RELEASES\/\$1\/deploy\/deployer\.sh"$/m);
});

// A stand-in for the release part of the Forgejo API. Records every request.
async function withForgejo(releases, fn) {
    const calls = [];
    let nextAsset = 100;
    const server = createServer(async (req, res) => {
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const body = Buffer.concat(chunks);
        const url = new URL(req.url, 'http://x');
        calls.push(`${req.method} ${url.pathname}${url.search}`);
        const send = (status, value) => {
            res.writeHead(status, { 'Content-Type': 'application/json' });
            res.end(value === undefined ? '' : JSON.stringify(value));
        };
        if (req.headers.authorization !== 'token secret') return send(401, { message: 'no' });
        const path = url.pathname.replace('/api/v1/repos/o/r', '');
        let m;
        if (req.method === 'GET' && path === '/releases') {
            const page = Number(url.searchParams.get('page'));
            return send(200, page === 1 ? releases : []);
        }
        if (req.method === 'POST' && path === '/releases') {
            const release = { id: 7, assets: [], ...JSON.parse(body) };
            releases.push(release);
            return send(201, release);
        }
        if ((m = path.match(/^\/releases\/(\d+)\/assets$/))) {
            const release = releases.find((r) => r.id === Number(m[1]));
            if (req.method === 'GET') return send(200, release.assets);
            const name = url.searchParams.get('name');
            assert.match(req.headers['content-type'], /^multipart\/form-data/);
            const text = body.toString('latin1');
            assert.ok(text.includes('name="attachment"'), 'the field is attachment');
            const content = text.split('\r\n\r\n')[1].split('\r\n--')[0];
            release.assets.push({ id: nextAsset++, name, size: Buffer.byteLength(content, 'latin1') });
            return send(201, release.assets.at(-1));
        }
        if (req.method === 'DELETE' && (m = path.match(/^\/releases\/(\d+)\/assets\/(\d+)$/))) {
            const release = releases.find((r) => r.id === Number(m[1]));
            release.assets = release.assets.filter((a) => a.id !== Number(m[2]));
            return send(204);
        }
        return send(404, { message: 'not found' });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const dir = mkdtempSync(join(tmpdir(), 'publish-release-'));
    try {
        const files = ['p.tar.gz', 'p.tar.gz.sha256', 'p.tar.gz.manifest.json'].map((name, i) => {
            writeFileSync(join(dir, name), `${name} content ${'x'.repeat(i * 10)}`);
            return join(dir, name);
        });
        const api = `http://127.0.0.1:${server.address().port}/api/v1/repos/o/r`;
        await fn({ api, files, calls });
    } finally {
        server.close();
        rmSync(dir, { recursive: true, force: true });
    }
}

test('publish-release.mjs makes a draft release and attaches the files', async () => {
    const releases = [{ id: 3, tag_name: 'v26.1201.0000-il', draft: false, assets: [] }];
    await withForgejo(releases, async ({ api, files, calls }) => {
        const release = await publishDraft({ api, token: 'secret', tag: 'v27.0115.0930-il', files });
        assert.equal(release.id, 7);
        const made = releases.find((r) => r.id === 7);
        assert.equal(made.draft, true);
        assert.equal(made.prerelease, false);
        assert.equal(made.tag_name, 'v27.0115.0930-il');
        assert.equal(made.name, 'ItemLogistics 27.0115.0930-il');
        assert.match(made.body, /not signed yet/);
        assert.deepEqual(made.assets.map((a) => a.name), ['p.tar.gz', 'p.tar.gz.sha256', 'p.tar.gz.manifest.json']);
        assert.deepEqual(releases.find((r) => r.id === 3).assets, [], 'another release was touched');
        assert.ok(calls.includes('POST /api/v1/repos/o/r/releases/7/assets?name=p.tar.gz.sha256'), calls.join('\n'));
    });
});

test('publish-release.mjs replaces the files of a draft from a former run and never touches a published release', async () => {
    const draft = { id: 7, tag_name: 'v27.0115.0930-il', draft: true, assets: [{ id: 1, name: 'p.tar.gz', size: 1 }, { id: 2, name: 'notes.txt', size: 5 }] };
    await withForgejo([draft], async ({ api, files, calls }) => {
        await publishDraft({ api, token: 'secret', tag: 'v27.0115.0930-il', files });
        assert.ok(!calls.some((c) => c === 'POST /api/v1/repos/o/r/releases'), 'a second release was made');
        assert.ok(calls.includes('DELETE /api/v1/repos/o/r/releases/7/assets/1'));
        assert.deepEqual(draft.assets.map((a) => a.name).sort(), ['notes.txt', 'p.tar.gz', 'p.tar.gz.manifest.json', 'p.tar.gz.sha256']);
    });
    const published = { id: 7, tag_name: 'v27.0115.0930-il', draft: false, assets: [{ id: 1, name: 'p.tar.gz', size: 1 }] };
    await withForgejo([published], async ({ api, files, calls }) => {
        await assert.rejects(publishDraft({ api, token: 'secret', tag: 'v27.0115.0930-il', files }), /already published/);
        assert.deepEqual(calls.filter((c) => !c.startsWith('GET')), []);
    });
    await withForgejo([], async ({ api, files }) => {
        await assert.rejects(publishDraft({ api, token: 'wrong', tag: 'v27.0115.0930-il', files }), /HTTP 401/);
    });
});
