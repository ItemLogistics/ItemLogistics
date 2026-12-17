// Tests for the one version rule (docs/offline-updates.md, section 3.3) and the unsigned manifest (section 3.1):
// .forgejo/scripts/release-version.sh, .forgejo/scripts/release-manifest.mjs and tools/tag-release.sh, in throwaway
// git repositories with fixed commit times. Nothing here tags or pushes the real repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    assetName, compareVersions, isVersion, manifestText, PLATFORM, PRODUCT, VERSION_PATTERN,
} from '../../.forgejo/scripts/release-manifest.mjs';

const repo = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const versionScript = repo('.forgejo/scripts/release-version.sh');
const manifestScript = repo('.forgejo/scripts/release-manifest.mjs');
const tagScript = repo('tools/tag-release.sh');

// git with a fixed identity and no user configuration, so the tests do not depend on the machine.
const gitEnv = {
    ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid',
};
function git(cwd, args, env = {}) {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...gitEnv, ...env } });
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
}
const commitAt = (cwd, date) => {
    git(cwd, ['commit', '-q', '--allow-empty', '-m', date], { GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: '2001-01-01T00:00:00Z' });
    return git(cwd, ['rev-parse', 'HEAD']);
};
const sh = (cwd, script, args) => spawnSync('sh', [script, ...args], { cwd, encoding: 'utf8', env: gitEnv });

function withRepo(fn) {
    const dir = mkdtempSync(join(tmpdir(), 'release-version-'));
    try {
        git(dir, ['init', '-q', '-b', 'master', join(dir, 'work')]);
        return fn(join(dir, 'work'), dir);
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

test('the version is the UTC committer time of the commit, YY.MMDD.HHMM, with the suffix', () => {
    withRepo((work) => {
        const cases = [
            ['2027-01-15T10:30:59+01:00', '27.0115.0930-plus'],
            ['2026-12-31T23:59:00-02:00', '27.0101.0159-plus'],
            ['2026-03-05T04:07:00Z', '26.0305.0407-plus'],
        ];
        for (const [date, expected] of cases) {
            const commit = commitAt(work, date);
            const result = sh(work, versionScript, [commit]);
            assert.equal(result.status, 0, result.stderr);
            assert.equal(result.stdout, `${expected}\n`, date);
            assert.ok(isVersion(expected), expected);
        }
        // The author time does not count, and a tag gives the version of its commit.
        git(work, ['tag', '-a', '-m', 'x', 'some-tag']);
        assert.equal(sh(work, versionScript, ['some-tag']).stdout, '26.0305.0407-plus\n');
        assert.equal(sh(work, versionScript, []).stdout, '26.0305.0407-plus\n', 'HEAD by default');
        const bad = sh(work, versionScript, ['no-such-commit']);
        assert.notEqual(bad.status, 0);
        assert.equal(bad.stdout, '');
    });
});

test('the suffix, the manifest pattern, the tag pattern of release.yml and the min-from file agree', () => {
    const suffix = readFileSync(versionScript, 'utf8').match(/^SUFFIX=(\S+)$/m)?.[1];
    assert.equal(suffix, 'plus');
    assert.ok(VERSION_PATTERN.source.endsWith(`-${suffix}$`), VERSION_PATTERN.source);
    const workflow = readFileSync(repo('.forgejo/workflows/release.yml'), 'utf8');
    const globs = [...workflow.matchAll(/^\s+- "(v[^"]+)"$/gm)].map((m) => m[1]);
    assert.deepEqual(globs, [`v[0-9][0-9].[0-9][0-9][0-9][0-9].[0-9][0-9][0-9][0-9]-${suffix}`]);
    const glob = new RegExp(`^${globs[0].replaceAll('.', '\\.')}$`);
    for (const tag of ['v27.0115.0930-plus', 'v26.1231.2359-plus']) assert.match(tag, glob);
    for (const tag of ['v27.0115.0930', 'v27.0115.0930-rc', 'v27.0115.0930-plus2', 'v2027.0115.0930-plus', 'master']) {
        assert.doesNotMatch(tag, glob, tag);
    }
    const minFrom = readFileSync(repo('.forgejo/min-from-version'), 'utf8');
    assert.match(minFrom, /^\S+\n$/);
    assert.ok(isVersion(minFrom.trim()), minFrom);
});

test('versions are checked strictly and ordered by their digits', () => {
    for (const good of ['26.1218.0930-plus', '00.0101.0000-plus', '99.1231.2359-plus']) assert.ok(isVersion(good), good);
    for (const bad of ['26.1318.0930-plus', '26.1200.0930-plus', '26.1232.0930-plus', '26.1218.2430-plus',
        '26.1218.0960-plus', '26.1218.0930', '26.1218.0930-rc', 'v26.1218.0930-plus', '26.1218.0930-plus\n',
        '26.1218.930-plus', '2026.1218.0930-plus', '', null, 261218]) {
        assert.ok(!isVersion(bad), String(bad));
    }
    const sorted = ['27.0101.0000-plus', '26.1218.0931-plus', '26.0219.2359-plus', '26.1218.0930-plus'];
    assert.deepEqual(sorted.sort(compareVersions),
        ['26.0219.2359-plus', '26.1218.0930-plus', '26.1218.0931-plus', '27.0101.0000-plus']);
    assert.equal(compareVersions('26.1218.0930-plus', '26.1218.0930-plus'), 0);
    assert.throws(() => compareVersions('26.1218.0930-plus', '26.1218.0930'), /not a version: 26\.1218\.0930$/);
});

const sample = {
    version: '27.0115.0930-plus', commit: 'a'.repeat(40), minFromVersion: '26.1217.2208-plus',
    name: 'itemlogistics-27.0115.0930-plus-linux-x64.tar.gz', size: 104857600, sha256: 'b'.repeat(64),
    unpackedSize: 262144000,
};

test('the manifest has the plan\'s fields in a fixed order, on one line', () => {
    assert.equal(PRODUCT, 'itemlogistics');
    assert.equal(PLATFORM, 'linux-x64');
    assert.equal(assetName('27.0115.0930-plus'), 'itemlogistics-27.0115.0930-plus-linux-x64.tar.gz');
    const text = manifestText(sample);
    assert.equal(text, '{"format":1,"product":"itemlogistics","platform":"linux-x64","version":"27.0115.0930-plus",'
        + `"commit":"${'a'.repeat(40)}","minFromVersion":"26.1217.2208-plus","file":{"name":`
        + `"itemlogistics-27.0115.0930-plus-linux-x64.tar.gz","size":104857600,"sha256":"${'b'.repeat(64)}",`
        + '"unpackedSize":262144000},"notes":{"en":"","de":""}}');
    assert.ok(!text.includes('\n'));
    assert.ok(Buffer.byteLength(text) < 4096, 'the signed file must stay under 4 KB');
    assert.equal(manifestText({ ...sample, minFromVersion: sample.version }).includes('"minFromVersion":"27.0115.0930-plus"'), true);
});

test('the manifest refuses what the updater would refuse later', () => {
    const refused = [
        [{ version: '27.0115.0930' }, /not a version/],
        [{ minFromVersion: '27.0115.0931-plus' }, /newer than/],
        [{ minFromVersion: 'any' }, /minFromVersion is not a version/],
        [{ commit: 'A'.repeat(40) }, /commit/],
        [{ commit: 'a'.repeat(39) }, /commit/],
        [{ name: 'app-x.tar.gz' }, /expected itemlogistics-27\.0115\.0930-plus-linux-x64\.tar\.gz/],
        [{ name: 'inventory-store-plus-27.0115.0930-plus-linux-x64.tar.gz' }, /expected/],
        [{ sha256: 'b'.repeat(63) }, /sha256/],
        [{ size: 0 }, /size/],
        [{ unpackedSize: 1.5 }, /unpackedSize/],
        [{ unpackedSize: Number.NaN }, /unpackedSize/],
    ];
    for (const [change, error] of refused) assert.throws(() => manifestText({ ...sample, ...change }), error, JSON.stringify(change));
});

test('release-manifest.mjs writes <tarball>.manifest.json from the file and never overwrites one', () => {
    const dir = mkdtempSync(join(tmpdir(), 'release-manifest-'));
    try {
        const tarball = join(dir, sample.name);
        writeFileSync(tarball, 'not really a tarball');
        const run = (...args) => spawnSync(process.execPath, [manifestScript, ...args], { encoding: 'utf8' });
        const ok = run(tarball, sample.version, sample.commit, '1234', sample.minFromVersion);
        assert.equal(ok.status, 0, ok.stderr);
        assert.equal(ok.stdout.trim(), `${tarball}.manifest.json`);
        const manifest = JSON.parse(readFileSync(`${tarball}.manifest.json`, 'utf8'));
        assert.deepEqual(manifest.file, {
            name: sample.name, size: 20, unpackedSize: 1234,
            sha256: createHash('sha256').update('not really a tarball').digest('hex'),
        });
        assert.equal(run(tarball, sample.version, sample.commit, '1234', sample.minFromVersion).status, 1, 'overwrote');
        rmSync(`${tarball}.manifest.json`);
        for (const args of [[tarball, '27.0115.0931-plus', sample.commit, '1', sample.minFromVersion],
            [tarball, sample.version, sample.commit, '12x', sample.minFromVersion], [tarball]]) {
            assert.notEqual(run(...args).status, 0, args.join(' '));
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('tag-release.sh tags only a newer version of a master commit and never pushes', () => {
    withRepo((work, dir) => {
        const origin = join(dir, 'origin.git');
        git(dir, ['init', '-q', '--bare', '-b', 'master', origin]);
        git(work, ['remote', 'add', 'origin', origin]);
        const first = commitAt(work, '2026-12-18T09:30:00Z');
        const second = commitAt(work, '2026-12-18T10:45:00Z');
        git(work, ['push', '-q', 'origin', 'master']);
        const offMaster = commitAt(work, '2026-12-18T11:00:00Z');
        const tag = (...args) => sh(work, tagScript, args);

        const dry = tag('--dry-run');
        assert.equal(dry.status, 0, dry.stderr);
        assert.equal(dry.stdout, `would tag ${second} as v26.1218.1045-plus (newest release tag: none)\n`);
        assert.equal(git(work, ['tag', '-l']), '', 'a dry run makes no tag');

        const notOnMaster = tag('--dry-run', offMaster);
        assert.notEqual(notOnMaster.status, 0);
        assert.match(notOnMaster.stderr, /is not a commit of origin\/master itself/);

        // A commit inside a merged branch is on master's history, yet not a commit of master itself.
        git(work, ['checkout', '-q', '-b', 'side', second]);
        const inBranch = commitAt(work, '2026-12-18T11:30:00Z');
        git(work, ['checkout', '-q', 'master']);
        git(work, ['reset', '-q', '--hard', second]);
        git(work, ['merge', '-q', '--no-ff', '-m', 'merge', 'side'], { GIT_COMMITTER_DATE: '2026-12-18T11:15:00Z' });
        git(work, ['push', '-q', 'origin', 'master']);
        const inside = tag('--dry-run', inBranch);
        assert.notEqual(inside.status, 0);
        assert.match(inside.stderr, /is not a commit of origin\/master itself/);
        git(work, ['reset', '-q', '--hard', second]);
        git(work, ['push', '-q', '-f', 'origin', 'master']);

        // An existing tag of that version, or a newer release tag, stops it.
        git(work, ['tag', 'v26.1218.1045-plus', second]);
        assert.match(tag('--dry-run').stderr, /the tag v26\.1218\.1045-plus already exists/);
        const older = tag('--dry-run', first);
        assert.notEqual(older.status, 0);
        assert.match(older.stderr, /v26\.1218\.0930-plus is not newer than the newest release tag v26\.1218\.1045-plus/);
        // Tags of another shape do not count.
        git(work, ['tag', '-d', 'v26.1218.1045-plus']);
        git(work, ['tag', 'v99.1231.2359', second]);
        git(work, ['tag', 'v99.1231.2359-rc', second]);
        assert.equal(tag('--dry-run', first).status, 0);

        assert.equal(git(origin, ['tag', '-l']), '', 'nothing was pushed');
        assert.match(readFileSync(tagScript, 'utf8'), /^git tag -s -m "ItemLogistics \$version" "\$tag" "\$commit"$/m);
        assert.doesNotMatch(readFileSync(tagScript, 'utf8'), /^\s*git push/m);
    });
});
