// itemlogistics-cert as the wrapper runs it: the bundle node/update.mjs, built with the command of
// `npm run build:update` as a test build (a throwaway test key, so it reads IL_ROOT and IL_TEST_NOW), run with an
// otherwise empty environment against a root folder as install.sh leaves it. A normal build is only asked for its
// usage here: it ignores IL_ROOT and would look at the real /var/lib/itemlogistics-update.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { chmodSync, mkdirSync, readdirSync, readFileSync, rmdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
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
const cert = (root: string, args: string[], now?: string, file = testBuild) =>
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
