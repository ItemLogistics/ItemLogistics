// itemlogistics-cert as the wrapper runs it: the bundle node/update.mjs, built with the command of
// `npm run build:update` as a test build (a throwaway test key, so it reads IL_ROOT and IL_TEST_NOW), run with an
// otherwise empty environment against a root folder as install.sh leaves it. A normal build is only asked for its
// usage here: it ignores IL_ROOT and would look at the real /var/lib/itemlogistics-update.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPkcs12 } from '../src/tls/pkcs12-read.ts';
import { forServiceUser, makeDatabase, runuserStub, settingsOf } from './cert-helpers.ts';
import { portsToTry } from './ports.ts';
import { newKey, workFolder } from './update-helpers.ts';

const dir = workFolder();
const serverDir = fileURLToPath(new URL('..', import.meta.url));

function bundle(name: string, extra: string[] = []): string {
    const outfile = join(dir, name);
    const script = (JSON.parse(readFileSync(join(serverDir, 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts['build:update']!;
    const [, ...args] = script.split(' ');
    const r = spawnSync(join(serverDir, 'node_modules/.bin/esbuild'),
        [...args.map((a) => (a.startsWith('--outfile=') ? `--outfile=${outfile}` : a)), '--log-level=warning', ...extra], { cwd: serverDir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return outfile;
}

const key = newKey('test-cert');
const testBuild = bundle('update-test.mjs', [`--define:__TEST_UPDATE_KEYS__="test-cert:${key.publicKey}"`]);

function server(): string {
    const root = join(dir, `root-${readdirSync(dir).length}`);
    const update = join(root, 'var/lib/itemlogistics-update');
    mkdirSync(join(update, 'state'), { recursive: true, mode: 0o700 });
    mkdirSync(join(update, 'ca'), { mode: 0o700 });
    chmodSync(update, 0o755);
    return root;
}

/** As the wrapper: env -i node update.mjs cert ..., plus IL_ROOT and IL_TEST_NOW of a test build. */
const cert = (root: string, args: string[], now?: string, file = testBuild): SpawnSyncReturns<string> =>
    spawnSync(process.execPath, [file, 'cert', ...args], { encoding: 'utf8', env: { IL_ROOT: root, ...(now ? { IL_TEST_NOW: now } : {}) } });

test('the bundle: init, a second init refused, issue, status with a shifted clock, export-ca', () => {
    const root = server();
    const made = cert(root, ['init', '--site', 'Lager', '--domain', 'lager.example'], '2026-12-18T10:00:00Z');
    assert.equal(made.status, 0, made.stderr);
    assert.match(made.stderr, /THIS IS A TEST BUILD/);
    assert.match(made.stdout, /made the local CA: ItemLogistics local CA Lager 2026-12-18/);
    const again = cert(root, ['init']);
    assert.equal(again.status, 1);
    assert.match(again.stderr, /refused: a local CA exists here already/);

    const issued = cert(root, ['issue', '--dns', 'inventar.lager.example', '--ip', '10.20.30.40'], '2026-12-18T10:00:00Z');
    assert.equal(issued.status, 0, issued.stderr);
    const serial = issued.stdout.match(/serial ([0-9a-f]{32})/)![1]!;
    const ca = join(root, 'var/lib/itemlogistics-update/ca');
    const leaf = new X509Certificate(readFileSync(join(ca, 'issued', serial, 'server.crt')));
    assert.equal(leaf.subjectAltName, 'DNS:inventar.lager.example, IP Address:10.20.30.40');
    assert.equal(leaf.validFromDate.toISOString(), '2026-12-17T10:00:00.000Z', 'IL_TEST_NOW set the clock');

    const fine = cert(root, ['status'], '2027-01-01T00:00:00Z');
    assert.equal(fine.status, 0, fine.stderr);
    assert.match(fine.stdout, new RegExp(`issued: +inventar\\.lager\\.example \\(serial ${serial}\\)`));
    assert.doesNotMatch(fine.stderr, /WARNING/);
    const late = cert(root, ['status'], '2027-12-20T00:00:00Z');
    assert.match(late.stderr, /WARNING: +the last issued server certificate ends on 2028-01-18 \(in 29 days\)/);
    const old = cert(root, ['status'], '2035-01-01T00:00:00Z');
    assert.match(old.stderr, /the CA ends on 2036-12-18 \(in \d+ days\): plan the CA change/);

    const usb = join(dir, 'usb');
    mkdirSync(usb);
    const exported = cert(root, ['export-ca', usb]);
    assert.equal(exported.status, 0, exported.stderr);
    assert.deepEqual(readdirSync(usb).sort(), ['ca-fingerprint.txt', 'ca.crt', 'ca.pem']);
    assert.deepEqual(readFileSync(join(usb, 'ca.crt')), readFileSync(join(ca, 'ca.crt')));
});

test('the bundle refuses a CA folder that is a link, and its self test runs the certificate vectors', () => {
    const root = server();
    const ca = join(root, 'var/lib/itemlogistics-update/ca');
    const elsewhere = join(dir, 'elsewhere');
    mkdirSync(elsewhere, { mode: 0o700 });
    rmdirSync(ca);
    symlinkSync(elsewhere, ca);
    const r = cert(root, ['init', '--domain', 'lager.example']);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /ca is a symbolic link; it is not followed/);
    assert.deepEqual(readdirSync(elsewhere), []);

    const selftest = spawnSync(process.execPath, [testBuild, 'selftest'], { encoding: 'utf8', env: {} });
    assert.equal(selftest.status, 0, selftest.stderr);
    assert.match(selftest.stdout, /selftest: certificate templates \(known DER, parsed back, names outside refused\): ok/);
    assert.match(selftest.stdout, /selftest: PKCS#12 loads in node:tls: ok/);
});

test('a normal build has the certificate tool too', () => {
    const plain = bundle('update.mjs');
    const r = spawnSync(process.execPath, [plain, 'cert'], { encoding: 'utf8', env: {} });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /^usage: itemlogistics-cert init/);
    assert.doesNotMatch(readFileSync(plain, 'utf8'), /node_modules/);
});

/** A port that nothing listens on now. */
async function freePort(): Promise<number> {
    for (const port of portsToTry()) {
        const free = await new Promise<boolean>((resolve) => {
            const probe = createServer().once('error', () => resolve(false)).listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
        });
        if (free) return port;
    }
    throw new Error('no free port');
}

const mainTs = fileURLToPath(new URL('../src/main.ts', import.meta.url));
// The app as the stand-in systemctl starts it: <data>/https.pfx served over TLS on the given port.
const APP = `import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:tls';
const [data, port, ready] = process.argv.slice(2);
createServer({ pfx: readFileSync(data + '/https.pfx') }, (socket) => socket.end()).listen(Number(port), '127.0.0.1', () => writeFileSync(ready, ''));
`;

test('the bundle switches a certificate in (runuser, server.mjs https use-local) and renews it at 59 days, not at 61', async () => {
    const root = server();
    const data = join(root, 'var/lib/itemlogistics');
    const release = join(root, 'opt/itemlogistics/releases/27.0101.1200-il');
    mkdirSync(join(release, 'node'), { recursive: true });
    mkdirSync(data, { recursive: true });
    mkdirSync(join(root, 'usr/bin'), { recursive: true });
    mkdirSync(join(root, 'usr/sbin'), { recursive: true });
    symlinkSync(process.execPath, join(release, 'node/node'));
    writeFileSync(join(release, 'node/server.mjs'), `await import(${JSON.stringify(mainTs)});\n`);
    symlinkSync('releases/27.0101.1200-il', join(root, 'opt/itemlogistics/current'));
    makeDatabase(join(data, 'inventory.db'), { 'https.enabled': 'false' });
    writeFileSync(join(root, 'usr/sbin/runuser'), runuserStub(), { mode: 0o755 });
    forServiceUser(data);
    const port = await freePort();
    const app = join(root, 'app.mjs');
    writeFileSync(app, APP);
    const pid = join(root, 'app.pid');
    const ready = join(root, 'app.ready');
    writeFileSync(join(root, 'usr/bin/systemctl'), `#!/bin/sh
echo "$*" >>'${root}/systemctl.log'
# Both wait a minute at most, as a busy computer may stand still for seconds. A start whose app has ended fails at once, with the app's error.
# A process that ended is no longer running, also as a zombie: a container's PID 1 may never reap it (CI).
running() { [ -f '${pid}' ] && kill -0 "$(cat '${pid}')" 2>/dev/null \
  && ! grep -q '^State:[[:space:]]*Z' "/proc/$(cat '${pid}')/status" 2>/dev/null; }
case $1 in
  stop) if running; then kill "$(cat '${pid}')"; n=0; while running; do n=$((n + 1)); [ $n -lt 1200 ] || exit 1; sleep 0.05; done; fi
    rm -f '${pid}' ;;
  start) rm -f '${ready}'; '${process.execPath}' '${app}' '${data}' ${port} '${ready}' </dev/null >'${root}/app.log' 2>&1 &
    echo $! >'${pid}'; n=0; until [ -f '${ready}' ]; do n=$((n + 1))
      running || { grep -m1 '^[A-Za-z]*Error' '${root}/app.log' >&2; exit 1; }
      [ $n -lt 1200 ] || { echo 'the app did not start within a minute' >&2; exit 1; }; sleep 0.05; done ;;
  is-active) running ;;
  is-failed) exit 1 ;;
  show) case $3 in Environment) echo INVENTORYSTORE_DATA=/var/lib/itemlogistics ;; TimeoutStartUSec) echo 15min ;;
    SubState) running && echo running || echo dead ;; ActiveState) running && echo active || echo inactive ;; esac ;;
  *) ;;
esac
`, { mode: 0o755 });
    const stop = () => {
        if (existsSync(pid)) {
            try {
                process.kill(Number(readFileSync(pid, 'utf8')));
            } catch { /* gone */ }
        }
    };
    try {
        const T0 = '2026-12-18T10:00:00Z';
        assert.equal(cert(root, ['init', '--domain', 'lager.example'], T0).status, 0);
        assert.equal(cert(root, ['issue', '--dns', 'inventar.lager.example'], T0).status, 0);
        const used = cert(root, ['use', '--port', String(port)], T0);
        assert.equal(used.status, 0, `${used.stdout}${used.stderr}`);
        assert.match(used.stdout, new RegExp(`the app serves the local CA's certificate [0-9a-f]{32} on port ${port}`));
        assert.deepEqual(settingsOf(join(data, 'inventory.db')), { 'https.enabled': 'true', 'https.mode': 'manual', 'https.port': String(port) });
        const served = () => new X509Certificate(readPkcs12(readFileSync(join(data, 'https.pfx')), '', { withKey: false }).certs[0]!.der);
        const first = served();
        const at = (days: number) => new Date(first.validToDate.getTime() - days * 86_400_000 - 3_600_000).toISOString();

        const early = cert(root, ['renew-if-due'], at(61));
        assert.equal(early.status, 0, early.stderr);
        assert.match(early.stdout, /not due: .* has 61 days left/);
        const due = cert(root, ['renew-if-due'], at(59));
        assert.equal(due.status, 0, `${due.stdout}${due.stderr}`);
        assert.match(due.stdout, /has 59 days left; renewing/);
        assert.notEqual(served().fingerprint256, first.fingerprint256);
        assert.equal(served().subjectAltName, first.subjectAltName);
        assert.equal(readFileSync(join(root, 'systemctl.log'), 'utf8').match(/^stop /gm)?.length, 2, 'stopped for use and for the renewal only');
        const status = JSON.parse(readFileSync(join(root, 'var/lib/itemlogistics-update/status.json'), 'utf8'));
        assert.match(status.certificates.served, /local CA, serial/);
    } finally {
        stop();
    }
});
