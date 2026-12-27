// Tests for the release path (docs/update-signing.md): release.yml runs for release tags only and
// publishes nothing but a draft; package-linux.sh packs one package, always in the same way; ci.yml publishes it for the test instance;
// publish-release.mjs against a stand-in for the Forgejo API on 127.0.0.1.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
    // The signing keys are checked before the build (a real key is committed) and after it (the packed updater
    // and server trust exactly that key, no test key).
    const order = ['rev-list --first-parent origin/master', '[ "v${version}" = "$tag" ]',
        'run: node .forgejo/scripts/check-trusted-keys.mjs\n',
        'node --test tests/scripts/*.test.mjs tests/contract/*.test.mjs', 'npm test',
        'package-linux.sh release', 'dump-routes.sh --check', "grep -q '^app/deploy/' ../entries.txt",
        "grep -qx 'app/system/install.sh' ../entries.txt", "grep -qx 'app/node/update.mjs' ../entries.txt",
        'tar -xzOf "$name" app/node/update.mjs > ../update.mjs',
        'tar -xzOf "$name" app/node/server.mjs > ../server.mjs',
        'node ../.forgejo/scripts/check-trusted-keys.mjs ../update.mjs ../server.mjs', 'publish-release.mjs'];
    const at = order.map((needle) => workflow.indexOf(needle));
    for (const [i, position] of at.entries()) assert.ok(position > 0, `release.yml lacks ${order[i]}`);
    assert.deepEqual([...at].sort((a, b) => a - b), at, 'steps out of order');
    assert.equal(workflow.match(/publish-release\.mjs/g).length, 1);
    assert.match(workflow, /"\$name" "\$name\.sha256" "\$name\.manifest\.json"$/m);
    assert.doesNotMatch(workflow, /secrets\./, 'the automatic token is enough for a release');
    assert.doesNotMatch(workflow, /\.exe|windows/i);
    assert.doesNotMatch(workflow, /TEST_UPDATE_KEYS/, 'a release is never a test build');
    // Normal CI builds may carry test keys and no real key yet: the key check is for releases only.
    assert.doesNotMatch(read('.forgejo/workflows/ci.yml'), /check-trusted-keys/);
});

test('release.yml fixes its image and its action by their hashes, the image that of the pinned Node', () => {
    const node = read('.forgejo/scripts/fetch-node.sh').match(/^NODE_VERSION=(\S+)$/m)[1];
    assert.deepEqual([...workflow.matchAll(/^\s+image: (\S+?)@sha256:[0-9a-f]{64}$/gm)].map((m) => m[1]), [`node:${node}-trixie`]);
    assert.equal(workflow.match(/^\s+image: /gm).length, 1);
    const actions = workflow.match(/^\s+- uses: .*$|^\s+uses: .*$/gm);
    assert.ok(actions.length >= 1);
    for (const line of actions) assert.match(line, /@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, line);
});

test('the server tests of a release find the same small disk as those of ci.yml', () => {
    const disk = (text) => text.match(/^\s+options: .*(--tmpfs \/small-disk:size=\d+m)/m)?.[1];
    assert.ok(disk(read('.forgejo/workflows/ci.yml')), 'ci.yml has the disk');
    assert.equal(disk(workflow), disk(read('.forgejo/workflows/ci.yml')));
});

test('the server tests of a release have /tmp in memory, and end by themselves before the job does, with more time than in ci.yml', () => {
    const ci = read('.forgejo/workflows/ci.yml');
    for (const text of [ci, workflow]) assert.match(text, /^\s+options: .*--tmpfs \/tmp:exec,size=\dg/m);
    const limit = (text) => Number(text.match(/timeout --signal=INT --kill-after=30 (\d+) npm test$/m)?.[1]);
    const job = Number(workflow.match(/^\s+timeout-minutes: (\d+)$/m)[1]) * 60;
    assert.ok(limit(workflow) > limit(ci) && limit(workflow) + 600 < job, `${limit(ci)} < ${limit(workflow)} < ${job}`);
    assert.equal(workflow.match(/npm test/g).length, 1);
});

test('package-linux.sh packs one package, and always in the same way', () => {
    const product = pack.indexOf('pack "$product"');
    const manifest = pack.indexOf('release-manifest.mjs');
    assert.ok(product > 0 && manifest > product, 'wrong order');
    const system = pack.indexOf('cp linux/system/* "$rel/system/"');
    assert.ok(system > 0 && system < product, 'app/system/ is in the product package');
    assert.equal(pack.match(/^\s*pack /gm).length, 1);
    assert.match(pack, /^product="itemlogistics-\$version-linux-x64\.tar\.gz"$/m);
    assert.match(pack, /^version=\$\(sh \.forgejo\/scripts\/release-version\.sh "\$sha"\)$/m);
    assert.match(pack, /^printf '%s\\n' "\$version" >"\$rel\/VERSION"$/m);
    assert.ok(pack.includes('grep -qF "\\"version\\":\\"$version\\""'), 'the started server says the same version');
    assert.match(pack, /"\$rel\/node\/node" \.forgejo\/scripts\/release-manifest\.mjs/, 'the pinned Node writes the manifest');
    // Sorted pax entries without the process id in their names, fixed owner and time, gzip without a time.
    for (const flag of ['--sort=name', '--format=pax', 'exthdr.name=%d/PaxHeaders/%f', 'delete=atime,delete=ctime',
        '--mtime="@$commit_time"', '--owner=0 --group=0 --numeric-owner', '| gzip -n >']) {
        assert.ok(pack.includes(flag), flag);
    }
    const ci = read('.forgejo/workflows/ci.yml');
    // One package, the default one, and its routes are read from the server's table (#65 step 13)
    for (const file of [ci, workflow]) {
        assert.equal(file.match(/run: sh \.forgejo\/scripts\/package-linux\.sh release$/gm).length, 1);
        assert.match(file, /dump-routes\.sh --check "?release\/itemlogistics-/);
        assert.doesNotMatch(file, /dotnet|libicu/i, 'nothing of .NET is needed');
    }
});

// The step of ci.yml that publishes for the test instance, run as it stands with a curl that keeps what it uploads. The deployer of
// the test instance is not in this repository: these names and the form of the .sha256 are what it relies on.
test('ci.yml publishes the one package as app-<commit>.tar.gz with a checksum of that name, and nothing without a token', () => {
    const ci = read('.forgejo/workflows/ci.yml');
    const script = ci.match(/- name: Publish for the test instance\n[^]*?\n {8}run: \|\n((?: {10}.*\n|\n)+)/)[1].replace(/^ {10}/gm, '');
    assert.deepEqual([...ci.matchAll(/^ +PACKAGE: (.+)$/gm)].map((m) => m[1]), ['itemlogistics', 'itemlogistics'], 'published and pruned under one name');
    const SHA = 'c'.repeat(40), work = mkdtempSync(join(tmpdir(), 'ci-publish-'));
    try {
        mkdirSync(join(work, 'bin'));
        // It answers 409 to an upload of a file that is there, as Forgejo does
        writeFileSync(join(work, 'bin/curl'), `#!/bin/sh
for url; do :; done
to=$UP/$(printf '%s' "\${url#https://forge.invalid/}" | tr / _)
case " $* " in
  *" -X DELETE "*) echo "delete $url" >>"$UP/calls"; rm "$to" ;;
  *) while [ "$1" != --upload-file ]; do shift; done
    echo "upload $url" >>"$UP/calls"
    if [ -f "$to" ]; then printf 409; else cp "$2" "$to"; printf 201; fi ;;
esac
`, { mode: 0o755 });
        const publish = (names, token) => {
            for (const dir of ['release', 'up']) { rmSync(join(work, dir), { recursive: true, force: true }); mkdirSync(join(work, dir)); }
            for (const name of names) { writeFileSync(join(work, 'release', name), `the bytes of ${name}`); writeFileSync(join(work, 'release', `${name}.sha256`), ''); }
            const run = () => spawnSync('bash', ['-e', '-c', script], { cwd: work, encoding: 'utf8', env: { PATH: `${join(work, 'bin')}:${process.env.PATH}`, UP: join(work, 'up'),
                GITHUB_SERVER_URL: 'https://forge.invalid', GITHUB_REPOSITORY: 'o/r', PACKAGE: 'itemlogistics', SHA, RELEASE_TOKEN: token } });
            return { run, calls: () => existsSync(join(work, 'up/calls')) ? readFileSync(join(work, 'up/calls'), 'utf8').trim().split('\n') : [] };
        };
        const one = 'itemlogistics-1.0.1-dev.3.gabcdef01-linux-x64.tar.gz', at = `api_packages_o_generic_itemlogistics_${SHA}_`;
        const address = `https://forge.invalid/api/packages/o/generic/itemlogistics/${SHA}/app-${SHA}.tar.gz`;
        const good = publish([one], 't'), first = good.run();
        assert.equal(first.status, 0, first.stdout + first.stderr);
        assert.deepEqual(good.calls(), [`upload ${address}`, `upload ${address}.sha256`]);
        assert.equal(readFileSync(join(work, 'up', `${at}app-${SHA}.tar.gz`), 'utf8'), `the bytes of ${one}`);
        const sum = createHash('sha256').update(`the bytes of ${one}`).digest('hex');
        assert.equal(readFileSync(join(work, 'up', `${at}app-${SHA}.tar.gz.sha256`), 'utf8'), `${sum}  app-${SHA}.tar.gz\n`);
        // Once more for the same commit: what is there is replaced
        const again = good.run();
        assert.equal(again.status, 0, again.stdout + again.stderr);
        assert.deepEqual(good.calls().slice(2), ['', '.sha256'].flatMap((end) => [`upload ${address}${end}`, `delete ${address}${end}`, `upload ${address}${end}`]));

        const none = publish([one], ''), quiet = none.run();
        assert.deepEqual([quiet.status, none.calls()], [0, []]);
        assert.match(quiet.stdout, /RELEASE_TOKEN is not set/);
        for (const names of [[], [one, 'itemlogistics-1.0.1-linux-x64.tar.gz']]) {
            const wrong = publish(names, 't');
            assert.notEqual(wrong.run().status, 0, `${names.length} packages`);
            assert.deepEqual(wrong.calls(), []);
        }
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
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
    const releases = [{ id: 3, tag_name: 'v1.1.0', draft: false, assets: [] }];
    await withForgejo(releases, async ({ api, files, calls }) => {
        const release = await publishDraft({ api, token: 'secret', tag: 'v1.10.0', files });
        assert.equal(release.id, 7);
        const made = releases.find((r) => r.id === 7);
        assert.equal(made.draft, true);
        assert.equal(made.prerelease, false);
        assert.equal(made.tag_name, 'v1.10.0');
        assert.equal(made.name, 'ItemLogistics 1.10.0');
        assert.equal(made.body, 'Linux server package 1.10.0 (x86-64), built by the release workflow from v1.10.0.');
        assert.deepEqual(made.assets.map((a) => a.name), ['p.tar.gz', 'p.tar.gz.sha256', 'p.tar.gz.manifest.json']);
        assert.deepEqual(releases.find((r) => r.id === 3).assets, [], 'another release was touched');
        assert.ok(calls.includes('POST /api/v1/repos/o/r/releases/7/assets?name=p.tar.gz.sha256'), calls.join('\n'));
    });
});

test('publish-release.mjs replaces the files of a draft from a former run and never touches a published release', async () => {
    const draft = { id: 7, tag_name: 'v1.10.0', draft: true, assets: [{ id: 1, name: 'p.tar.gz', size: 1 }, { id: 2, name: 'notes.txt', size: 5 }] };
    await withForgejo([draft], async ({ api, files, calls }) => {
        await publishDraft({ api, token: 'secret', tag: 'v1.10.0', files });
        assert.ok(!calls.some((c) => c === 'POST /api/v1/repos/o/r/releases'), 'a second release was made');
        assert.ok(calls.includes('DELETE /api/v1/repos/o/r/releases/7/assets/1'));
        assert.deepEqual(draft.assets.map((a) => a.name).sort(), ['notes.txt', 'p.tar.gz', 'p.tar.gz.manifest.json', 'p.tar.gz.sha256']);
    });
    const published = { id: 7, tag_name: 'v1.10.0', draft: false, assets: [{ id: 1, name: 'p.tar.gz', size: 1 }] };
    await withForgejo([published], async ({ api, files, calls }) => {
        await assert.rejects(publishDraft({ api, token: 'secret', tag: 'v1.10.0', files }), /already published/);
        assert.deepEqual(calls.filter((c) => !c.startsWith('GET')), []);
    });
    await withForgejo([], async ({ api, files }) => {
        await assert.rejects(publishDraft({ api, token: 'wrong', tag: 'v1.10.0', files }), /HTTP 401/);
    });
});
