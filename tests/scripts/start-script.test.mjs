// Tests for the start script of the package (linux/start/InventoryStore.App): with stand-ins for node/node and
// systemd-notify it must end up as the server's Node, with the three flags, without any NODE_* name, and tell systemd
// that it is ready itself where the unit takes the message only from its main process.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../../linux/start/InventoryStore.App', import.meta.url));
const FLAGS = ['--disable-sigusr1', '--use-system-ca', '--openssl-legacy-provider'];

// Logs its name, process id, arguments and environment as one JSON line, as "node" or as "systemd-notify".
const logger = (name, more = '') => `#!/bin/sh
'${process.execPath}' -e 'require("fs").appendFileSync(process.argv[1], JSON.stringify({ name: process.argv[2], pid: process.ppid,
  args: process.argv.slice(3), env: process.env }) + "\\n")' "$LOG" ${name} "$@"
${more}`;
// systemd-notify --ready --exec ; <command>: says ready, then becomes the command
const NOTIFY = { exec: 'echo "  --exec  Execute command line"', none: 'echo "  --ready  Inform the service manager"' };
const notify = (help) => `#!/bin/sh
if [ "$1" = --help ]; then
  [ -z "\${NOTIFY_SOCKET:-}" ] || echo asked >>"$LOG.help"
  ${NOTIFY[help]}
  exit 0
fi
${logger('systemd-notify', 'shift 3; exec "$@"').replace('#!/bin/sh\n', '')}
`;

/** Runs the script of releases/v1 through the link current, as the units do, and returns the log and the script's pid. */
async function start(env, { help = null, args = [] } = {}) {
    const work = realpathSync(mkdtempSync(join(tmpdir(), 'start-script-')));
    try {
        const release = join(work, 'releases', 'v1'), bin = join(work, 'bin'), log = join(work, 'log');
        mkdirSync(join(release, 'node'), { recursive: true });
        mkdirSync(bin);
        copyFileSync(SCRIPT, join(release, 'InventoryStore.App'));
        const program = (path, text) => { writeFileSync(path, text); chmodSync(path, 0o755); };
        program(join(release, 'node', 'node'), logger('node', 'exit 7'));
        if (help !== null) program(join(bin, 'systemd-notify'), notify(help));
        else program(join(bin, 'systemd-notify'), '#!/bin/sh\nexit 127\n');
        symlinkSync('releases/v1', join(work, 'current'));
        const child = spawn(join(work, 'current', 'InventoryStore.App'), args,
            { env: { PATH: `${bin}:${process.env.PATH}`, LOG: log, ...env }, stdio: ['ignore', 'ignore', 'pipe'] });
        let errors = '';
        child.stderr.on('data', (chunk) => { errors += chunk; });
        const [code] = await once(child, 'close');
        assert.equal(code, 7, `the exit code is Node's: ${errors}`);
        assert.equal(errors, '');
        assert.throws(() => statSync(`${log}.help`), /ENOENT/, 'the question for --help never reaches the service manager');
        return { calls: readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line)), pid: child.pid, release };
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
}

function isServer(call, pid, release) {
    assert.equal(call.name, 'node');
    assert.equal(call.pid, pid, 'the main process becomes Node');
    assert.deepEqual(call.args, [...FLAGS, join(release, 'node', 'server.mjs'), 'start'], 'of the release behind the link');
    assert.equal(call.env.UV_THREADPOOL_SIZE, '8');
}
const nodeNames = (call) => Object.keys(call.env).filter((name) => name.startsWith('NODE_'));

test('the script is executable and starts the server of its own release with the three flags', async () => {
    assert.equal(statSync(SCRIPT).mode & 0o111, 0o111);
    const { calls, pid, release } = await start({ INVENTORYSTORE_DATA: '/x y', UV_THREADPOOL_SIZE: '2' });
    assert.equal(calls.length, 1);
    isServer(calls[0], pid, release);
    assert.equal(calls[0].env.INVENTORYSTORE_DATA, '/x y', 'the settings stay');
});

test('no NODE_* name reaches the server, whatever its value', async () => {
    const { calls } = await start({
        NODE_OPTIONS: '--require /nowhere.js', NODE_DEBUG: 'net', NODE_V8_COVERAGE: '/tmp/a\nNODE_PATH=/b\nx=y', NODE_ENV: '',
        ITEMLOGISTICS_NODE_PORT: '1', KEPT: 'NODE_ENV=1\n',
    });
    assert.deepEqual(nodeNames(calls[0]), []);
    assert.equal(calls[0].env.ITEMLOGISTICS_NODE_PORT, '1', 'only names that begin with NODE_');
    assert.equal(calls[0].env.KEPT, 'NODE_ENV=1\n');
});

test('with a socket and systemd-notify --exec the main process says ready, once, and then becomes the server', async () => {
    const { calls, pid, release } = await start({ NOTIFY_SOCKET: '/run/x', NODE_NO_WARNINGS: '1' }, { help: 'exec' });
    assert.deepEqual(calls.map((c) => c.name), ['systemd-notify', 'node']);
    assert.equal(calls[0].pid, pid, 'the message comes from the main process');
    assert.deepEqual(calls[0].args, ['--ready', '--exec', ';', join(release, 'InventoryStore.App'), 'run']);
    assert.equal(calls[0].env.NOTIFY_SOCKET, '/run/x');
    isServer(calls[1], pid, release);
    assert.equal(calls[1].env.NOTIFY_SOCKET, undefined, 'the server does not say it again');
    assert.deepEqual(nodeNames(calls[1]), []);
});

test('without --exec, and without systemd-notify, the server keeps the socket and says ready itself', async () => {
    for (const help of ['none', null]) {
        const { calls, pid, release } = await start({ NOTIFY_SOCKET: '/run/x' }, { help });
        assert.equal(calls.length, 1, String(help));
        isServer(calls[0], pid, release);
        assert.equal(calls[0].env.NOTIFY_SOCKET, '/run/x');
    }
});
