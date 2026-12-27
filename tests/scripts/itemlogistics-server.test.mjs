// Tests for linux/system/itemlogistics-server with stand-ins for id and systemd-run: how a command of the server is started (#50). What
// systemd does itself is tested in a container: that it reads database.env and hands on input, output and exit code (tests/linux-update/postgres.sh).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { repo, SH } from './install-helpers.mjs';

function run(args, { uid = 0, input = '' } = {}) {
    const work = mkdtempSync(join(tmpdir(), 'il-server-'));
    try {
        for (const [name, body] of [['id', `echo ${uid}`], ['systemd-run', `printf '%s\\0' "$@" >'${work}/args'; cat; echo said >&2; exit 3`]]) {
            writeFileSync(join(work, name), `#!/bin/sh\n${body}\n`);
            chmodSync(join(work, name), 0o755);
        }
        const { status, stdout, stderr } = spawnSync(SH, [repo('linux/system/itemlogistics-server'), ...args], { env: { PATH: `${work}:/usr/bin:/bin` }, input, encoding: 'utf8' });
        let given = null;
        try { given = readFileSync(join(work, 'args'), 'utf8').split('\0').slice(0, -1); } catch { /* it did not start */ }
        return { status, stdout, stderr, given };
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
}

test('a command runs as the service user, with the address and the password read by systemd, and in and out go through', () => {
    const settings = 'NODE_OPTIONS NODE_EXTRA_CA_CERTS NODE_TLS_REJECT_UNAUTHORIZED NODE_USE_SYSTEM_CA NODE_DEBUG';
    for (const command of ['migrate', 'notify', 'https', 'audit', 'database']) {
        const { status, stdout, stderr, given } = run([command, 'two words', '--db', ''], { input: 'the input' });
        assert.deepEqual([status, stdout, stderr], [3, 'the input', 'said\n']);
        assert.deepEqual(given, ['--quiet', '--collect', '--wait', '--pipe', '--uid=itemlogistics', '--gid=itemlogistics',
            '-p', 'EnvironmentFile=-/etc/itemlogistics/database.env', '-p', 'Environment=ITEMLOGISTICS_DATA=/var/lib/itemlogistics', '-p', 'UMask=0027',
            '-p', `UnsetEnvironment=${settings}`,
            '--', '/opt/itemlogistics/current/node/node', '--disable-sigusr1', '--use-system-ca', '/opt/itemlogistics/current/node/server.mjs', command, 'two words', '--db', '']);
    }
    // The certificate tool takes the same away
    assert.ok(readFileSync(repo('server/src/update/service.ts'), 'utf8').includes(`= '${settings}';`));
});

test('no value of a variable gets into an argument: systemd takes two dollar signs for one', () => {
    const { given } = run(['database', 'use', '--db', '/a $ITEMLOGISTICS_DATABASE_PASSWORD/$$ %n "x" \\n']);
    assert.deepEqual(given.slice(-3), ['use', '--db', '/a $$ITEMLOGISTICS_DATABASE_PASSWORD/$$$$ %n "x" \\n']);
});

test('only root starts one, and never the server itself or a part of it', () => {
    const other = run(['notify', 'status'], { uid: 1000 });
    assert.deepEqual([other.status, other.given], [1, null]);
    assert.match(other.stderr, /^itemlogistics-server: run it as root/);
    for (const args of [[], ['start'], ['restore'], ['backup'], ['keys'], ['--help']]) {
        const { status, stderr, given } = run(args);
        assert.deepEqual([status, given], [2, null], args.join(' '));
        assert.match(stderr, /^usage: itemlogistics-server migrate\|notify\|https\|audit\|database \.\.\.\n$/);
    }
});
