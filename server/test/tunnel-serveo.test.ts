// The tunnel of Serveo (hosting/tunnel/serveo.ts) and its SSH key (keys.ts) with stand-ins for ssh and ssh-keygen: what ssh
// gets and says, the key file, the key pair in the settings.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { PRIVATE_KEY, PUBLIC_KEY } from '../src/hosting/tunnel/keys.ts';
import { findProgram } from '../src/hosting/tunnel/program.ts';
import { meaning } from '../src/hosting/tunnel/serveo.ts';
import { rows, setting } from './notify-helpers.ts';
import { texts } from './pages-helpers.ts';
import { gone, pidsIn, standIn, testTunnels, type TestTunnels } from './tunnel-helpers.ts';

// A folder of its own for the key files: other programs of this computer, other tests among them, may have such files too
const TEMP = mkdtempSync(join(tmpdir(), 'tunnel-keys-'));
process.env['TMPDIR'] = TEMP;
after(() => rmSync(TEMP, { recursive: true, force: true }));

const KEY = '-----BEGIN OPENSSH PRIVATE KEY-----\nc2VjcmV0LWtleS00NzEx\n-----END OPENSSH PRIVATE KEY-----\n';
const start = (tunnels: TestTunnels): void => tunnels.host.tunnels.start({ kind: 'serveo', subdomain: ' MyShop ' });
const keyFiles = (): string[] => readdirSync(TEMP).filter((name) => /^serveo[_-]/.test(name));
const stored = (tunnels: TestTunnels): unknown[] => [PRIVATE_KEY, PUBLIC_KEY].map((key) => rows(tunnels.file, 'SELECT Value FROM AppSettings WHERE Key = ?', key)[0]?.['Value']);

test('ssh gets the forwarding, and the key as a file for this user only, which is gone once the tunnel runs', async (t) => {
    const tunnels = testTunnels(t);
    setting(tunnels.file, PRIVATE_KEY, KEY);
    const [args, copy, pids] = ['args', 'copy', 'pids'].map((n) => join(tunnels.data, n)) as [string, string, string];
    standIn(join(tunnels.bin, 'ssh'), `printf '%s\\n' "$@" >'${args}'; stat -c %a "$2" >'${copy}'; cat "$2" >>'${copy}'; echo $$ >'${pids}'
echo "debug1: Authenticated to serveo.net" >&2; echo "debug1: remote forward success for: listen myshop:80" >&2; exec sleep 300`);
    start(tunnels);
    assert.deepEqual(await tunnels.is('Running'), { state: 'Running', url: 'https://myshop.serveousercontent.com', error: null });
    const given = readFileSync(args, 'utf8').split('\n').slice(0, -1);
    const file = given[1]!;
    assert.deepEqual(given, ['-i', file, '-F', 'none', '-R', 'myshop:80:localhost:5077', 'serveo.net', '-N', '-v', '-o', 'StrictHostKeyChecking=accept-new',
        '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3', '-o', 'ExitOnForwardFailure=yes', '-o', 'PasswordAuthentication=no']);
    assert.equal(readFileSync(copy, 'utf8'), `600\n${KEY}`);
    assert.equal(existsSync(file), false);
    await tunnels.host.stopTunnel();
    await gone(await pidsIn(pids, 1));
    assert.ok(!JSON.stringify(tunnels.lines).includes('c2VjcmV0'));
});

test('a stop while ssh still signs in removes the key file too', async (t) => {
    const tunnels = testTunnels(t);
    setting(tunnels.file, PRIVATE_KEY, KEY);
    const pids = join(tunnels.data, 'pids'), name = join(tunnels.data, 'name');
    standIn(join(tunnels.bin, 'ssh'), `echo "$2" >'${name}'; echo $$ >'${pids}'; exec sleep 300`);
    start(tunnels);
    const running = await pidsIn(pids, 1);
    const file = readFileSync(name, 'utf8').trim();
    assert.deepEqual(keyFiles().map((n) => join(TEMP, n)), [file]);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    await tunnels.host.stopTunnel();
    assert.equal(existsSync(file), false);
    await gone(running);
});

test('the tunnel starts with the server once it has its name', async (t) => {
    const tunnels = testTunnels(t);
    setting(tunnels.file, PRIVATE_KEY, KEY);
    setting(tunnels.file, 'tunnel.autostart', 'serveo');
    setting(tunnels.file, 'tunnel.serveo.subdomain', 'myshop');
    standIn(join(tunnels.bin, 'ssh'), 'echo "Forwarding HTTP traffic from https://myshop.serveousercontent.com"; exec sleep 300');
    tunnels.host.begin();
    assert.equal((await tunnels.is('Running')).url, 'https://myshop.serveousercontent.com');
});

test('why there is no tunnel: the reason ssh names, else all it said, else its end', async (t) => {
    const cases: readonly (readonly [string, string, string])[] = [
        ['echo "me@serveo.net: Permission denied (publickey)." >&2; exit 255',
            'SSH auth failed (Permission denied). Make sure your public key is added to your Serveo account at console.serveo.net.', 'SSH-Anmeldung fehlgeschlagen'],
        ['echo "Warning: Address already in use" ; exec sleep 300', "Subdomain 'myshop' is already in use. Choose a different name.", 'myshop'],
        ['echo "  Error: remote port forwarding failed for listen port 80  " >&2; exit 255', 'Port forwarding rejected: Error: remote port forwarding failed for listen port 80', 'remote port'],
        ['echo "ssh: connect to host serveo.net port 22: Connection refused" >&2; exit 255',
            'Cannot reach serveo.net: ssh: connect to host serveo.net port 22: Connection refused. Check port 22 is not blocked.', 'serveo.net ist nicht erreichbar'],
        ['echo one; sleep 0.3; echo "ssh: Could not resolve hostname serveo.net" >&2; exit 255', '[out] one\n[err] ssh: Could not resolve hostname serveo.net\n', '[out] one'],
        ['exit 7', 'Process exited (code 7) with no output.', '7'],
    ];
    for (const [script, reason, german] of cases) {
        const tunnels = testTunnels(t);
        setting(tunnels.file, PRIVATE_KEY, KEY);
        standIn(join(tunnels.bin, 'ssh'), script);
        start(tunnels);
        assert.equal((await tunnels.is('Error')).error, `Serveo tunnel failed.\n${reason}`);
        const said = tunnels.host.tunnels.status(texts.translator('de')).error!;
        assert.ok(said.startsWith('Der Serveo-Tunnel ist fehlgeschlagen.\n') && said.includes(german), said);
    }
    const silent = testTunnels(t, { times: { ssh: 300 } });
    setting(silent.file, PRIVATE_KEY, KEY);
    standIn(join(silent.bin, 'ssh'), 'exec sleep 300');
    start(silent);
    assert.equal((await silent.is('Error')).error, 'Serveo tunnel failed.\nNo output received within 45s.');
    assert.deepEqual(keyFiles(), []);
});

test('without a key there is no start, and a program that is not there is not found', async (t) => {
    const tunnels = testTunnels(t);
    standIn(join(tunnels.bin, 'ssh'), 'exit 1');
    start(tunnels);
    assert.equal((await tunnels.is('Error')).error, 'SSH key not found. Complete the Serveo setup in Settings first.');
    assert.equal(findProgram('ssh', { PATH: `relative:${tunnels.bin}` }), join(tunnels.bin, 'ssh'));
    assert.equal(findProgram('no-such-program-here', {}), null);
});

test('the lines of ssh: what says that the tunnel is there, and what says nothing', () => {
    for (const line of ['Forwarding HTTP traffic from https://x', 'https://x.serveousercontent.com', 'debug1: remote forward success for: listen x:80', 'debug1: all expected forwarding replies received'])
        assert.equal(meaning(line, 'x'), true, line);
    for (const line of ['', 'debug1: Connecting to serveo.net port 22.', 'debug1: Offering public key: /tmp/key RSA']) assert.equal(meaning(line, 'x'), null, line);
    for (const line of ['Could not request remote forwarding', 'connect: No route to host', 'Connection timed out']) assert.equal(typeof meaning(line, 'x'), 'function', line);
});

test('the key pair: made once, the same for clicks side by side, made anew when asked for; a failure keeps the old one', async (t) => {
    const tunnels = testTunnels(t);
    const count = join(tunnels.data, 'count');
    const makes = `echo x >>'${count}'; n=$(wc -l <'${count}'); [ "$1 $2 $3 $4 $5 $7 $8 $9" = "-t rsa -b 4096 -f -N  -q" ] || exit 9; echo "private $n" >"$6"; echo "ssh-rsa public$n InventoryStore" >"$6.pub"`;
    standIn(join(tunnels.bin, 'ssh-keygen'), makes);
    const { publicKey } = tunnels.host.tunnels;
    assert.deepEqual(await Promise.all([publicKey(false), publicKey(false)]), ['ssh-rsa public1 InventoryStore', 'ssh-rsa public1 InventoryStore']);
    assert.deepEqual(stored(tunnels), ['private 1\n', 'ssh-rsa public1 InventoryStore']);
    assert.equal(await publicKey(true), 'ssh-rsa public2 InventoryStore');
    assert.deepEqual(stored(tunnels), ['private 2\n', 'ssh-rsa public2 InventoryStore']);
    standIn(join(tunnels.bin, 'ssh-keygen'), 'echo "private x" >"$6"; exit 3');
    await assert.rejects(publicKey(true), { message: 'ssh-keygen failed (3)' });
    assert.equal(await publicKey(false), 'ssh-rsa public2 InventoryStore');
    assert.deepEqual(keyFiles(), []);
    assert.ok(!/private \d/.test(JSON.stringify(tunnels.lines)));
});

test('the ssh-keygen of the system makes a pair ssh can use', { skip: findProgram('ssh-keygen', process.env) === null }, async (t) => {
    const tunnels = testTunnels(t);
    assert.match(await tunnels.host.tunnels.publicKey(false), /^ssh-rsa AAAA[0-9A-Za-z+/=]{600,} InventoryStore$/);
    assert.match(String(stored(tunnels)[0]), /^-----BEGIN OPENSSH PRIVATE KEY-----\n[\s\S]+\n-----END OPENSSH PRIVATE KEY-----\n$/);
});
