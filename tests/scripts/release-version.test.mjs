// Tests for the one version rule (docs/offline-updates.md, section 3.3) and the unsigned manifest (section 3.1):
// .forgejo/scripts/release-version.sh, .forgejo/scripts/release-manifest.mjs and tools/tag-release.sh, in throwaway
// git repositories. Nothing here tags or pushes the real repository.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

const GOOD = ['0.0.0', '1.0.0', '1.0.1', '1.10.0', '26.12.18', '999.999.999'];
const BAD = ['1.0', '1.0.0.0', '01.0.0', '1.00.0', '1.0.01', '1000.0.0', '1.0.1000', '26.1208.1127', '26.1223.2006-il', 'v1.0.0', '1.0.0-rc', '1.0.0\n', ' 1.0.0',
    '1.0.1-dev.12.g0be5171e', '1..0', '-1.0.0', '+1.0.0', '1,0,0', 'dev', '', null, 100];

// git with a fixed identity and no user configuration, so the tests do not depend on the machine.
const gitEnv = {
    ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid',
};
function git(cwd, args) {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8', env: gitEnv });
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
}
const commit = (cwd) => {
    git(cwd, ['commit', '-q', '--allow-empty', '-m', 'a change']);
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

const versionOf = (work, ...args) => {
    const result = sh(work, versionScript, args);
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
};
const noVersion = (work, pattern, ...args) => {
    const result = sh(work, versionScript, args);
    assert.notEqual(result.status, 0);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, pattern);
};
/** The end of a build's name: the first 8 characters of its commit. */
const short = (commit) => `g${commit.slice(0, 8)}`;

test('a commit with a release tag has its version; every other one is named after the release behind it and its commits', () => {
    withRepo((work) => {
        const first = commit(work);
        // Tags that are no release: dates of the original project and of the releases before 1.0, and other forms.
        for (const tag of ['v20260808.1001', 'v26.1208.1127', 'v26.1208.1123-rc', 'v26.1223.2006-il', 'v1.0', 'v1.0.0-rc', 'v01.0.0', 'v1.0.1000', '1.0.0', 'release-v1.0.0']) git(work, ['tag', tag]);
        assert.equal(versionOf(work, first), `1.0.0-dev.1.${short(first)}\n`, 'before the first release');
        const second = commit(work);
        assert.equal(versionOf(work), `1.0.0-dev.2.${short(second)}\n`, 'HEAD by default');
        git(work, ['tag', '-a', '-m', 'x', 'v1.0.0']);
        assert.equal(versionOf(work, second), '1.0.0\n');
        assert.equal(versionOf(work, 'v26.1208.1127'), `1.0.0-dev.1.${short(first)}\n`, 'a commit before the release keeps its name');

        // A merge counts once, however many commits its branch has.
        git(work, ['checkout', '-q', '-b', 'side']);
        commit(work);
        commit(work);
        git(work, ['checkout', '-q', 'master']);
        git(work, ['merge', '-q', '--no-ff', '-m', 'merge', 'side']);
        const merge = git(work, ['rev-parse', 'HEAD']);
        assert.equal(versionOf(work), `1.0.1-dev.1.${short(merge)}\n`);

        // The newest release behind it is the highest number, not the last as text.
        git(work, ['tag', 'v1.0.9']);
        commit(work);
        git(work, ['tag', 'v1.0.10']);
        assert.equal(versionOf(work), '1.0.10\n');
        const later = [commit(work), commit(work)];
        assert.equal(versionOf(work, later[1]), `1.0.11-dev.2.${short(later[1])}\n`);
        assert.equal(versionOf(work, later[0]), `1.0.11-dev.1.${short(later[0])}\n`);
        git(work, ['tag', 'v2.0.0', later[1]]);
        assert.equal(versionOf(work, later[0]), `1.0.11-dev.1.${short(later[0])}\n`, 'a release after a commit does not count for it');
        assert.equal(isVersion(versionOf(work, later[0]).trim()), false, 'the name of such a build is no version');
        noVersion(work, /not a commit: no-such-commit/, 'no-such-commit');
    });
});

test('two release tags on one commit and a clone without the whole history are errors', () => {
    withRepo((work, dir) => {
        commit(work);
        const head = commit(work);
        const shallow = join(dir, 'shallow');
        const clone = () => {
            rmSync(shallow, { recursive: true, force: true });
            git(dir, ['clone', '-q', '--depth', '1', `file://${work}`, shallow]);
        };
        clone();
        noVersion(shallow, /lacks the whole history/);
        git(work, ['tag', 'v1.0.0']);
        clone();
        noVersion(shallow, /lacks the whole history/);
        git(shallow, ['fetch', '-q', '--unshallow', '--tags']);
        assert.equal(versionOf(shallow), '1.0.0\n');

        git(work, ['tag', 'v26.1208.1127']);
        assert.equal(versionOf(work), '1.0.0\n', 'a tag of another form beside it does not count');
        git(work, ['tag', 'v1.0.1']);
        noVersion(work, /has more than one release tag: 1\.0\.0 1\.0\.1/);
        git(work, ['tag', '-d', 'v1.0.0', 'v1.0.1']);
        assert.equal(versionOf(work), `1.0.0-dev.2.${short(head)}\n`);
    });
});

test('the scripts, release.yml, install.sh and the min-from file have one form of a version', () => {
    const form = String.raw`(0|[1-9][0-9]{0,2})(\.(0|[1-9][0-9]{0,2})){2}`;
    const read = (path) => readFileSync(repo(path), 'utf8');
    for (const path of ['.forgejo/scripts/release-version.sh', '.forgejo/scripts/package-linux.sh', '.forgejo/workflows/release.yml', 'tools/tag-release.sh', 'linux/system/install.sh']) {
        assert.ok(read(path).includes(form), path);
    }
    for (const value of [...GOOD, ...BAD.filter((v) => typeof v === 'string' && !v.includes('\n'))]) {
        assert.equal(new RegExp(`^${form}$`).test(value), VERSION_PATTERN.test(value), value);
    }
    const globs = [...read('.forgejo/workflows/release.yml').matchAll(/^\s+- "(v[^"]+)"$/gm)].map((m) => m[1]);
    assert.deepEqual(globs, ['v[0-9]+.[0-9]+.[0-9]+']);
    const glob = new RegExp(`^${globs[0].replaceAll('.', '\\.')}$`);
    for (const version of GOOD) assert.match(`v${version}`, glob);
    for (const tag of ['v26.1223.2006-il', 'v1.0.0-rc', 'v1.0', 'v20260808.1001', '1.0.0', 'master']) assert.doesNotMatch(tag, glob, tag);
    const minFrom = read('.forgejo/min-from-version');
    assert.equal(minFrom, '1.0.0\n');
    // The job that packs a build counts its commits
    assert.match(read('.forgejo/workflows/ci.yml'), /\n {2}test:\n(?:(?! {2}\w).*\n)*? +- uses: actions\/checkout@v7\n +with:\n(?: +#.*\n)* +fetch-depth: 0\n/);
});

test('versions are checked strictly and ordered by their numbers', () => {
    for (const good of GOOD) assert.ok(isVersion(good), good);
    for (const bad of BAD) assert.ok(!isVersion(bad), String(bad));
    const sorted = ['0.9.0', '1.0.0', '1.0.9', '1.0.10', '1.9.0', '1.10.0', '9.0.0', '10.0.0', '999.999.999'];
    assert.deepEqual(sorted.toReversed().sort(compareVersions), sorted);
    for (const [i, version] of sorted.entries()) {
        assert.equal(compareVersions(version, version), 0);
        if (i > 0) assert.ok(compareVersions(sorted[i - 1], version) < 0 && compareVersions(version, sorted[i - 1]) > 0, version);
    }
    assert.throws(() => compareVersions('1.0.0', '26.1223.2006-il'), /not a version: 26\.1223\.2006-il$/);
    assert.throws(() => compareVersions('1.0', '1.0.0'), /not a version: 1\.0$/);
});

test('a version of its own is for a test build only', () => {
    const text = readFileSync(repo('.forgejo/scripts/package-linux.sh'), 'utf8');
    const start = text.indexOf('is_release() {'), end = text.indexOf('\nfi\n', start) + 4;
    assert.ok(start > 0 && end > start);
    const script = `set -eu\nfail() { echo "$*" >&2; exit 1; }\nversion=1.0.0-dev.1.g0be5171e\n${text.slice(start, end)}printf %s "$version"`;
    const run = (env) => spawnSync('sh', ['-c', script], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
    assert.equal(run({}).stdout, '1.0.0-dev.1.g0be5171e');
    assert.equal(run({ TEST_VERSION: '1.0.1', TEST_UPDATE_KEYS: 'test-a:b' }).stdout, '1.0.1');
    assert.match(run({ TEST_VERSION: '1.0.1' }).stderr, /for a test build only/);
    assert.match(run({ TEST_VERSION: '1.0.1-dev.1.gabcdef12', TEST_UPDATE_KEYS: 'test-a:b' }).stderr, /not a version/);
    // A build between releases gets no manifest, so it cannot be signed
    assert.match(text, /^if is_release "\$version"; then\n(?: {2}.*\n)*? {2}"\$rel\/node\/node" \.forgejo\/scripts\/release-manifest\.mjs .*\nelse\n/m);
    assert.equal(text.match(/release-manifest\.mjs "/g).length, 1);
    for (const path of ['.forgejo/workflows/ci.yml', '.forgejo/workflows/release.yml']) assert.doesNotMatch(readFileSync(repo(path), 'utf8'), /TEST_VERSION/);
});

test('the container tests refuse a release before with a date as version before they build anything', () => {
    withRepo((work, dir) => {
        const scripts = join(work, '.forgejo/scripts');
        mkdirSync(scripts, { recursive: true });
        copyFileSync(versionScript, join(scripts, 'release-version.sh'));
        writeFileSync(join(work, '.forgejo/min-from-version'), '1.0.0\n');
        const packs = (text) => {
            writeFileSync(join(scripts, 'package-linux.sh'), text);
            git(work, ['add', '-A']);
            return commit(work);
        };
        const old = packs('exit 1\n'), today = packs('version=$TEST_VERSION\nexit 1\n');
        const run = (n1, out) => spawnSync('sh', [repo('tests/linux-update/packages.sh'), out],
            { cwd: work, encoding: 'utf8', env: { ...gitEnv, N1: '1', N1_COMMIT: n1, V1_COMMIT: '', V2_COMMIT: '' } });
        const refused = run(old, join(dir, 'old'));
        assert.equal(refused.status, 1);
        assert.match(refused.stderr, new RegExp(`${old} is from before 1\\.0 and cannot be N-1`));
        assert.equal(existsSync(join(dir, 'old')), false, 'nothing was made');
        // A commit of today passes this check: the run ends later, at the key, as sign.mjs is not in this repository.
        const taken = run(today, join(dir, 'today'));
        assert.doesNotMatch(taken.stderr, /cannot be N-1/);
        assert.ok(existsSync(join(dir, 'today/key')), taken.stderr);
    });
});

test('the container tests take the newest release tag before the commit as the release before, and say when there is none', () => {
    withRepo((work, dir) => {
        const scripts = join(work, '.forgejo/scripts');
        mkdirSync(scripts, { recursive: true });
        copyFileSync(versionScript, join(scripts, 'release-version.sh'));
        writeFileSync(join(work, '.forgejo/min-from-version'), '1.0.0\n');
        // As before 1.0, so that packages.sh refuses the commit it took and names its tag
        writeFileSync(join(scripts, 'package-linux.sh'), 'exit 1\n');
        git(work, ['add', '-A']);
        const run = (out) => spawnSync('sh', [repo('tests/linux-update/packages.sh'), join(dir, out)],
            { cwd: work, encoding: 'utf8', env: { ...gitEnv, N1: '1', N1_COMMIT: '', V1_COMMIT: '', V2_COMMIT: '' } });
        const commits = [commit(work), commit(work), commit(work)];
        // A date, a name that is no version and the tag of the commit itself do not count
        for (const [tag, on] of [['v26.1223.2006-il', 1], ['v2.0.0-rc', 1], ['v1.11.0', 2]]) git(work, ['tag', tag, commits[on]]);
        const none = run('none');
        assert.match(none.stderr, /^\[packages\] warning: n1 is a copy of v1: no tag of a release before [0-9a-f]{40} is in this clone/m);
        assert.ok(existsSync(join(dir, 'none/key')), 'it goes on');
        git(work, ['tag', 'v1.10.0', commits[0]]);
        git(work, ['tag', 'v1.9.0', commits[1]]);
        const taken = run('taken');
        assert.match(taken.stderr, /\bv1\.10\.0 is from before 1\.0 and cannot be N-1/);
        assert.doesNotMatch(taken.stderr, /warning/);
    });
});

const sample = {
    version: '1.10.0', commit: 'a'.repeat(40), minFromVersion: '1.9.0',
    name: 'itemlogistics-1.10.0-linux-x64.tar.gz', size: 104857600, sha256: 'b'.repeat(64),
    unpackedSize: 262144000,
};

test('the manifest has the plan\'s fields in a fixed order, on one line', () => {
    assert.equal(PRODUCT, 'itemlogistics');
    assert.equal(PLATFORM, 'linux-x64');
    assert.equal(assetName('1.10.0'), 'itemlogistics-1.10.0-linux-x64.tar.gz');
    const text = manifestText(sample);
    assert.equal(text, '{"format":1,"product":"itemlogistics","platform":"linux-x64","version":"1.10.0",'
        + `"commit":"${'a'.repeat(40)}","minFromVersion":"1.9.0","file":{"name":`
        + `"itemlogistics-1.10.0-linux-x64.tar.gz","size":104857600,"sha256":"${'b'.repeat(64)}",`
        + '"unpackedSize":262144000},"notes":{"en":"","de":""}}');
    assert.ok(!text.includes('\n'));
    assert.ok(Buffer.byteLength(text) < 4096, 'the signed file must stay under 4 KB');
    assert.equal(manifestText({ ...sample, minFromVersion: sample.version }).includes('"minFromVersion":"1.10.0"'), true);
});

test('the manifest refuses what the updater would refuse later', () => {
    const refused = [
        [{ version: '1.10.1-dev.3.g0be5171e' }, /not a version/],
        [{ minFromVersion: '1.10.1' }, /newer than/],
        [{ version: '26.1223.2006-il' }, /not a version/],
        [{ minFromVersion: 'any' }, /minFromVersion is not a version/],
        [{ commit: 'A'.repeat(40) }, /commit/],
        [{ commit: 'a'.repeat(39) }, /commit/],
        [{ name: 'app-x.tar.gz' }, /expected itemlogistics-1\.10\.0-linux-x64\.tar\.gz/],
        [{ name: 'another-name-1.10.0-linux-x64.tar.gz' }, /expected/],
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
        for (const args of [[tarball, '1.10.1', sample.commit, '1', sample.minFromVersion],
            [tarball, sample.version, sample.commit, '12x', sample.minFromVersion], [tarball]]) {
            assert.notEqual(run(...args).status, 0, args.join(' '));
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

test('tag-release.sh tags a master commit with the next version only and never pushes', () => {
    withRepo((work, dir) => {
        const origin = join(dir, 'origin.git');
        git(dir, ['init', '-q', '--bare', '-b', 'master', origin]);
        git(work, ['remote', 'add', 'origin', origin]);
        const first = commit(work);
        const second = commit(work);
        git(work, ['push', '-q', 'origin', 'master']);
        const offMaster = commit(work);
        const dry = (...args) => sh(work, tagScript, ['--dry-run', ...args]);
        const refused = (pattern, ...args) => {
            const result = dry(...args);
            assert.notEqual(result.status, 0, args.join(' '));
            assert.match(result.stderr, pattern, args.join(' '));
        };

        assert.notEqual(sh(work, tagScript, []).status, 0, 'the version is not guessed');
        // Tags that are no release do not count: the first release is 1.0.0.
        for (const tag of ['v20260808.1001', 'v26.1208.1127', 'v26.1223.2006-il', 'v99.1231.2359-rc']) git(work, ['tag', tag, first]);
        const ok = dry('1.0.0');
        assert.equal(ok.status, 0, ok.stderr);
        assert.equal(ok.stdout, `would tag ${second} as v1.0.0 (newest release tag: none)\n`);
        assert.equal(git(work, ['tag', '-l', 'v1*']), '', 'a dry run makes no tag');
        for (const version of ['0.9.0', '1.0.1', '1.1.0', '2.0.0']) refused(/does not follow the newest release tag \(none\); allowed: 1\.0\.0$/m, version);
        for (const version of ['v1.0.0', '1.0', '26.1223.2006-il', '1.0.0-rc', '01.0.0', '1.0.1000', '1.0.0\n1.0.0', '*']) refused(/not a version: /, version);
        refused(/is not a commit of origin\/master itself/, '1.0.0', offMaster);
        refused(/not a commit: no-such-commit/, '1.0.0', 'no-such-commit');

        // A commit inside a merged branch is on master's history, yet not a commit of master itself.
        git(work, ['checkout', '-q', '-b', 'side', second]);
        const inBranch = commit(work);
        git(work, ['checkout', '-q', 'master']);
        git(work, ['reset', '-q', '--hard', second]);
        git(work, ['merge', '-q', '--no-ff', '-m', 'merge', 'side']);
        git(work, ['push', '-q', 'origin', 'master']);
        refused(/is not a commit of origin\/master itself/, '1.0.0', inBranch);

        // After a release: the next last, middle or first number, on a commit after it.
        git(work, ['tag', 'v1.0.0', second]);
        refused(/the tag v1\.0\.0 already exists/, '1.0.0');
        for (const version of ['1.0.1', '1.1.0', '2.0.0']) assert.equal(dry(version).status, 0, version);
        for (const version of ['0.9.0', '1.0.2', '1.1.1', '1.2.0', '2.0.1', '2.1.0', '3.0.0']) {
            refused(/does not follow the newest release tag \(1\.0\.0\); allowed: 1\.0\.1 1\.1\.0 2\.0\.0$/m, version);
        }
        refused(/is released already, as v1\.0\.0/, '1.0.1', second);
        refused(/does not come after v1\.0\.0/, '1.0.1', first);
        // The newest is the highest number, not the last as text.
        git(work, ['tag', 'v1.9.0', second]);
        git(work, ['tag', 'v1.10.9', second]);
        refused(/newest release tag \(1\.10\.9\); allowed: 1\.10\.10 1\.11\.0 2\.0\.0$/m, '1.9.1');
        assert.equal(dry('1.10.10').status, 0);
        git(work, ['tag', 'v1.10.999', second]);
        refused(/not a version: 1\.10\.1000/, '1.10.1000');

        assert.equal(git(origin, ['tag', '-l']), '', 'nothing was pushed');
        assert.match(readFileSync(tagScript, 'utf8'), /^git tag -s -m "ItemLogistics \$version" "\$tag" "\$commit"$/m);
        assert.doesNotMatch(readFileSync(tagScript, 'utf8'), /^\s*git push/m);
    });
});
