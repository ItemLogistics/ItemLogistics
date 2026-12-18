// Tests for tools/sign-update.mjs (docs/update-signing.md) in throwaway git repositories, with throwaway signing keys
// and tags signed by a throwaway SSH key. Nothing here touches the real repository, a real key or the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fingerprintOf, makeKeys } from '../../server/src/update/keys.ts';
import { assetName, manifestText } from '../../server/src/update/rules.ts';
import { checkSigned } from '../../server/src/update/verify.ts';

const repoFile = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const tool = repoFile('tools/sign-update.mjs');
const trustedKeysSource = readFileSync(repoFile('server/src/update/trusted-keys.ts'), 'utf8');
const PASS = 'correct horse battery staple';
const MIN_FROM = '26.1218.0014-plus';
const hasSshKeygen = spawnSync('ssh-keygen', ['-?'], { encoding: 'utf8' }).error === undefined;

const top = mkdtempSync(join(tmpdir(), 'sign-update-'));
mkdirSync(join(top, 'keys'));
test.after(() => rmSync(top, { recursive: true, force: true }));

// git with a fixed identity, no user configuration, and tags signed with a throwaway SSH key.
const sshKey = join(top, 'tag-key');
let env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
if (hasSshKeygen) {
    spawnSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'test', '-f', sshKey]);
    writeFileSync(join(top, 'allowed'), `test@example.invalid namespaces="git" ${readFileSync(`${sshKey}.pub`, 'utf8')}`);
    env = {
        ...env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'Test',
        GIT_COMMITTER_EMAIL: 'test@example.invalid', GIT_CONFIG_COUNT: '3',
        GIT_CONFIG_KEY_0: 'gpg.format', GIT_CONFIG_VALUE_0: 'ssh',
        GIT_CONFIG_KEY_1: 'user.signingkey', GIT_CONFIG_VALUE_1: sshKey,
        GIT_CONFIG_KEY_2: 'gpg.ssh.allowedSignersFile', GIT_CONFIG_VALUE_2: join(top, 'allowed'),
    };
}
function git(cwd, args, extra = {}) {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...env, ...extra } });
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
}
const signer = (args, input = `${PASS}\n`, cwd = top) =>
    spawnSync(process.execPath, [tool, ...args], { cwd, encoding: 'utf8', env, input });

const keyFile = (id) => join(top, 'keys', `${id}.signing-key.json`);
const slotLine = (result) => result.stdout.match(/^ {4}(current: \{ keyId: '[^']+', publicKey: '[^']+' \},)$/m)?.[1];
const publicOf = (id) => JSON.parse(readFileSync(keyFile(id), 'utf8')).publicKey;

function keygen(id) {
    const result = signer(['keygen', id, '--out', keyFile(id)], `${PASS}\n${PASS}\n`);
    assert.equal(result.status, 0, result.stderr);
    return result;
}

const repo = join(top, 'repo');
/** Commits trusted-keys.ts with the given slot lines and min-from-version at a fixed time; returns commit and version. */
function release(date, { current = 'current: null,', next = 'next: null,', minFrom = MIN_FROM } = {}) {
    mkdirSync(join(repo, 'server/src/update'), { recursive: true });
    mkdirSync(join(repo, '.forgejo'), { recursive: true });
    writeFileSync(join(repo, 'server/src/update/trusted-keys.ts'),
        trustedKeysSource.replace(/^( *)current: .*$/m, `$1${current}`).replace(/^( *)next: .*$/m, `$1${next}`));
    writeFileSync(join(repo, '.forgejo/min-from-version'), `${minFrom}\n`);
    git(repo, ['add', '-A']);
    git(repo, ['commit', '-q', '--allow-empty', '-m', date], { GIT_COMMITTER_DATE: date });
    const commit = git(repo, ['rev-parse', 'HEAD']);
    const d = new Date(date);
    const two = (n) => String(n).padStart(2, '0');
    const version = `${two(d.getUTCFullYear() % 100)}.${two(d.getUTCMonth() + 1)}${two(d.getUTCDate())}.`
        + `${two(d.getUTCHours())}${two(d.getUTCMinutes())}-plus`;
    return { commit, version, minFrom };
}

/** The draft release's files as CI leaves them, copied into a folder of their own. */
function assets(rel, { commit = rel.commit, minFrom = rel.minFrom, content = `package ${rel.version}` } = {}) {
    const dir = join(top, `assets-${rel.version}-${Math.random().toString(16).slice(2)}`);
    mkdirSync(dir);
    const name = assetName(rel.version);
    writeFileSync(join(dir, name), content);
    writeFileSync(join(dir, `${name}.manifest.json`), manifestText({
        version: rel.version, commit, minFromVersion: minFrom, name, size: Buffer.byteLength(content),
        sha256: createHash('sha256').update(content).digest('hex'), unpackedSize: 99,
    }));
    return { dir, sig: join(dir, `${name}.sig.json`) };
}

const sign = (key, rel, dir, extra = [], input = `${PASS}\n`) =>
    signer(['sign', '--key', keyFile(key), '--tag', `v${rel.version}`, '--dir', dir, '--repo', repo, ...extra], input);
const ledger = () => readFileSync(join(top, 'keys', 'signed-versions.txt'), 'utf8');

test('keygen writes an encrypted key outside any repository and prints its public line', () => {
    const first = keygen('il-2027-1');
    assert.match(first.stdout, /^key il-2027-1 written to .* \(encrypted with the passphrase\)$/m);
    assert.equal(statSync(keyFile('il-2027-1')).mode & 0o777, 0o600);
    const file = readFileSync(keyFile('il-2027-1'), 'utf8');
    assert.doesNotMatch(file, /PRIVATE KEY/);
    assert.deepEqual(Object.keys(JSON.parse(file)), ['format', 'version', 'keyId', 'publicKey', 'kdf', 'cipher', 'data']);
    assert.equal(slotLine(first), `current: { keyId: 'il-2027-1', publicKey: '${publicOf('il-2027-1')}' },`);
    assert.equal(slotLine(signer(['pubkey', '--key', keyFile('il-2027-1')], '')), slotLine(first));

    const refusals = [
        [['keygen', 'il-2027-1', '--out', keyFile('il-2027-1')], `${PASS}\n${PASS}\n`, /exists; this tool never overwrites a key/],
        [['keygen', 'test-1', '--out', join(top, 'x.json')], `${PASS}\n${PASS}\n`, /il-<year>-<n>/],
        [['keygen', 'il-2027-3'], `${PASS}\n${PASS}\n`, /needs --out/],
        [['keygen', 'il-2027-3', '--out', join(top, 'no-folder', 'x.json')], `${PASS}\n${PASS}\n`, /does not exist/],
        [['keygen', 'il-2027-3', '--out', join(top, 'x.json')], 'short\nshort\n', /at least 12 characters/],
        [['keygen', 'il-2027-3', '--out', join(top, 'x.json')], `${PASS}\n${PASS}x\n`, /the passphrases differ/],
        [['keygen', 'il-2027-3', '--out', join(repoFile('tools'), 'never.json')], `${PASS}\n${PASS}\n`, /inside a git repository/],
    ];
    for (const [args, input, pattern] of refusals) {
        const result = signer(args, input);
        assert.equal(result.status, 1, args.join(' '));
        assert.match(result.stderr, pattern);
    }
    assert.ok(!existsSync(join(top, 'x.json')) && !existsSync(join(repoFile('tools'), 'never.json')));
});

test('sign checks tag, commit, version, package, ledger and keys, then writes a .sig.json the updater accepts',
    { skip: hasSshKeygen ? false : 'ssh-keygen is missing' }, () => {
        if (!existsSync(keyFile('il-2027-1'))) keygen('il-2027-1');
        keygen('il-2027-2');
        const line1 = `current: { keyId: 'il-2027-1', publicKey: '${publicOf('il-2027-1')}' },`;
        git(top, ['init', '-q', '-b', 'master', repo]);

        // An empty slot file: such a release could never take an update.
        const keyless = release('2027-01-10T08:00:00Z');
        git(repo, ['tag', '-s', '-m', 'x', `v${keyless.version}`]);
        assert.match(sign('il-2027-1', keyless, assets(keyless).dir).stderr, /trusts no signing key/);
        git(repo, ['tag', '-d', `v${keyless.version}`]);

        const v1 = release('2027-01-15T09:30:00Z', { current: line1 });
        git(repo, ['tag', '-a', '-m', 'unsigned', `v${v1.version}`]);
        const a1 = assets(v1);
        assert.match(sign('il-2027-1', v1, a1.dir).stderr, /git verify-tag v27\.0115\.0930-plus failed/);
        git(repo, ['tag', '-d', `v${v1.version}`]);
        git(repo, ['tag', '-s', '-m', 'v1', `v${v1.version}`]);

        // Refusals that leave nothing behind.
        const cases = [
            [assets(v1, { commit: 'f'.repeat(40) }).dir, [], `${PASS}\n`, /names the commit f{40}, but v27\.0115\.0930-plus is/],
            [assets(v1, { minFrom: '26.1218.0013-plus' }).dir, [], `${PASS}\n`, /minFromVersion 26\.1218\.0013-plus, the commit 26\.1218\.0014-plus/],
            [a1.dir, [], 'a wrong passphrase\n', /wrong passphrase/],
            [a1.dir, ['--notes-en', join(top, 'missing-notes')], `${PASS}\n`, /no such file/],
        ];
        for (const [dir, extra, input, pattern] of cases) {
            const result = sign('il-2027-1', v1, dir, extra, input);
            assert.equal(result.status, 1, result.stdout);
            assert.match(result.stderr, pattern);
            assert.ok(!existsSync(join(dir, `${assetName(v1.version)}.sig.json`)));
        }
        const tampered = assets(v1);
        writeFileSync(join(tampered.dir, assetName(v1.version)), 'package 27.0115.0930-pluS');
        assert.match(sign('il-2027-1', v1, tampered.dir).stderr, /sha256 .* not the one the manifest names/);
        assert.ok(!existsSync(join(top, 'keys', 'signed-versions.txt')), 'no ledger line for a refusal');

        writeFileSync(join(top, 'notes-de'), 'Neu: Scannen mit "Anführungszeichen" & <b>.\n');
        const ok = sign('il-2027-1', v1, a1.dir, ['--notes-de', join(top, 'notes-de')]);
        assert.equal(ok.status, 0, ok.stderr);
        const sigJson = readFileSync(a1.sig, 'utf8');
        const keys = makeKeys([{ keyId: 'il-2027-1', slot: 'current', publicKey: publicOf('il-2027-1') }]);
        const { manifest } = checkSigned(sigJson, keys);
        assert.equal(manifest.commit, v1.commit);
        assert.deepEqual(manifest.notes, { en: '', de: 'Neu: Scannen mit "Anführungszeichen" & <b>.' });
        assert.equal(ledger(), `${v1.version} ${v1.commit} ${manifest.file.sha256} il-2027-1\n`);

        // The same version again, or an older one, is refused by the ledger.
        assert.match(sign('il-2027-1', v1, assets(v1).dir).stderr, /already has 27\.0115\.0930-plus: 27\.0115\.0930-plus is not newer/);
        const tag = (rel) => git(repo, ['tag', '-s', '-m', 'x', `v${rel.version}`, rel.commit]);
        const old = release('2027-01-14T00:00:00Z', { current: line1 });
        tag(old);
        assert.match(sign('il-2027-1', old, assets(old).dir).stderr, /is not newer/);

        // A tag that is not the version of its commit.
        const slot = (name, id) => `${name}: { keyId: '${id}', publicKey: '${publicOf(id)}' },`;
        const v2 = release('2027-02-01T12:00:00Z', { current: line1, next: slot('next', 'il-2027-2') });
        git(repo, ['tag', '-s', '-m', 'x', 'v27.0201.1201-plus', v2.commit]);
        const wrongTag = signer(['sign', '--key', keyFile('il-2027-2'), '--tag', 'v27.0201.1201-plus', '--dir', assets(v2).dir, '--repo', repo]);
        assert.match(wrongTag.stderr, /the version of [0-9a-f]{40} is 27\.0201\.1200-plus, but the tag says 27\.0201\.1201-plus/);

        // Rotation: v2 adds il-2027-2 as next. v1 (signed, at or above minFromVersion) trusts only il-2027-1, so
        // il-2027-2 cannot sign v2 yet.
        tag(v2);
        assert.match(sign('il-2027-2', v2, assets(v2).dir).stderr, /v27\.0115\.0930-plus does not trust il-2027-2/);
        const v2ok = sign('il-2027-1', v2, assets(v2).dir);
        assert.equal(v2ok.status, 0, v2ok.stderr);
        // The fingerprints of the keys the signed release trusts, for a comparison on another channel.
        assert.match(v2ok.stdout, new RegExp(`^v${v2.version} trusts:\n {4}current il-2027-1, fingerprint `
            + `${fingerprintOf(publicOf('il-2027-1'))}\n {4}next il-2027-2, fingerprint ${fingerprintOf(publicOf('il-2027-2'))}$`, 'm'));
        // v3 needs at least v2, which trusts il-2027-2: the new key signs.
        const v3 = release('2027-03-01T12:00:00Z', { current: slot('current', 'il-2027-2'), minFrom: v2.version });
        tag(v3);
        const v3ok = sign('il-2027-2', v3, assets(v3, { minFrom: v2.version }).dir);
        assert.equal(v3ok.status, 0, v3ok.stderr);
        assert.equal(ledger().split('\n').filter(Boolean).map((l) => l.split(' ')[3]).join(' '), 'il-2027-1 il-2027-1 il-2027-2');

        // A release that no longer trusts the key that signs it: refused, with its fingerprints shown, unless the
        // emergency override is given.
        const v4 = release('2027-04-01T12:00:00Z', { current: line1, minFrom: v3.version });
        tag(v4);
        const a4 = assets(v4, { minFrom: v3.version });
        const ledgerBefore = ledger();
        const dropped = sign('il-2027-2', v4, a4.dir);
        assert.equal(dropped.status, 1);
        assert.match(dropped.stderr, /v27\.0401\.1200-plus does not trust il-2027-2, the key that signs it: .* --release-drops-signing-key/);
        assert.match(dropped.stdout, new RegExp(`current il-2027-1, fingerprint ${fingerprintOf(publicOf('il-2027-1'))}`));
        assert.ok(!existsSync(a4.sig));
        assert.equal(ledger(), ledgerBefore);

        // The ledger line comes first and goes again when the .sig.json cannot be written (here a dangling link in
        // its place, which the wx open refuses); a ledger this call created goes as a whole.
        const drop = ['--release-drops-signing-key'];
        symlinkSync(join(top, 'nowhere'), a4.sig);
        const blocked = sign('il-2027-2', v4, a4.dir, drop);
        assert.equal(blocked.status, 1);
        assert.match(blocked.stderr, /cannot write .*\.sig\.json \(EEXIST\); the ledger line for 27\.0401\.1200-plus was removed again/);
        assert.equal(ledger(), ledgerBefore);
        const fresh = join(top, 'fresh-ledger.txt');
        assert.equal(sign('il-2027-2', v4, a4.dir, [...drop, '--ledger', fresh]).status, 1);
        assert.ok(!existsSync(fresh));
        rmSync(a4.sig);
        writeFileSync(a4.sig, 'an old signature');
        assert.match(sign('il-2027-2', v4, a4.dir, drop).stderr, /\.sig\.json exists; this tool never overwrites a signature/);
        assert.equal(ledger(), ledgerBefore);
        rmSync(a4.sig);

        const v4ok = sign('il-2027-2', v4, a4.dir, drop);
        assert.equal(v4ok.status, 0, v4ok.stderr);
        assert.match(v4ok.stdout, /--release-drops-signing-key: v27\.0401\.1200-plus no longer trusts il-2027-2/);
        assert.equal(checkSigned(readFileSync(a4.sig, 'utf8'),
            makeKeys([{ keyId: 'il-2027-2', slot: 'current', publicKey: publicOf('il-2027-2') }])).manifest.version, v4.version);
        assert.equal(ledger(), `${ledgerBefore}${v4.version} ${v4.commit} ${createHash('sha256').update(`package ${v4.version}`).digest('hex')} il-2027-2\n`);
    });
