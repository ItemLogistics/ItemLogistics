// itemlogistics-cert through the updater's command runner (cli.ts -> cert.ts), against a root folder as install.sh
// leaves it: init, issue, status with its warnings (the clock shifted), export-ca, and the refusals.
import test from 'node:test';
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSecureContext } from 'node:tls';
import { run, type Context } from '../src/update/cli.ts';
import { certWarnings } from '../src/update/cert-warnings.ts';
import { pemBody } from '../src/update/cert-store.ts';
import { workFolder } from './update-helpers.ts';

const dir = workFolder();
const NOW = new Date('2026-12-18T10:00:00Z');
const DAY = 86_400_000;
const HOST = {
    hostname: 'inventar',
    hosts: '127.0.1.1 inventar.lager.example inventar\n',
    interfaces: { eth0: [{ address: '192.168.10.5', family: 'IPv4', internal: false }, { address: 'fe80::1', family: 'IPv6', internal: false }] },
};
let roots = 0;

/** A root folder with /var/lib/itemlogistics-update as install.sh makes it (ca/ too, unless told otherwise). */
function server({ ca = true } = {}): string {
    const root = join(dir, `root-${++roots}`);
    const update = join(root, 'var/lib/itemlogistics-update');
    mkdirSync(join(update, 'state'), { recursive: true, mode: 0o700 });
    chmodSync(update, 0o755);
    if (ca) mkdirSync(join(update, 'ca'), { mode: 0o700 });
    return root;
}

const caDir = (root: string): string => join(root, 'var/lib/itemlogistics-update/ca');

async function cert(root: string, args: string[], now = NOW, host = HOST): Promise<{ code: number; out: string; err: string }> {
    const out: string[] = [];
    const err: string[] = [];
    const context: Context = { keys: [], root, now, host, io: { out: (l) => out.push(l), err: (l) => err.push(l) } };
    const code = await run(['cert', ...args], context);
    return { code, out: out.join('\n'), err: err.join('\n') };
}

const mode = (path: string): string => (lstatSync(path).mode & 0o777).toString(8);

test('init makes the CA once; issue, status and export-ca use it', async () => {
    const root = server();
    const made = await cert(root, ['init', '--site', 'Lager 1', '--domain', 'lager.example', '--domain', 'inventar.local']);
    assert.equal(made.code, 0, made.err);
    assert.match(made.out, /^made the local CA: ItemLogistics local CA Lager 1 2026-12-18$/m);
    assert.match(made.out, /names: lager\.example, inventar\.local, inventar and below them/);
    const ca = caDir(root);
    assert.deepEqual(readdirSync(ca).sort(), ['ca.crt', 'ca.json', 'ca.key', 'ca.pem', 'state.json']);
    assert.deepEqual([mode(ca), mode(join(ca, 'ca.key')), mode(join(ca, 'state.json'))], ['700', '600', '600']);
    const caCert = readFileSync(join(ca, 'ca.crt'));
    assert.deepEqual(pemBody(readFileSync(join(ca, 'ca.pem'), 'utf8')), caCert);
    const info = JSON.parse(readFileSync(join(ca, 'ca.json'), 'utf8'));
    assert.deepEqual([info.site, info.domains, info.critical, info.created], ['Lager 1', ['lager.example', 'inventar.local', 'inventar'], true, NOW.toISOString()]);
    assert.equal(info.fingerprint, new X509Certificate(caCert).fingerprint256);

    const key = readFileSync(join(ca, 'ca.key'));
    const again = await cert(root, ['init', '--domain', 'other.example']);
    assert.equal(again.code, 1);
    assert.match(again.err, /refused: a local CA exists here already \(ca\.key\); init makes one CA only/);
    assert.deepEqual(readFileSync(join(ca, 'ca.key')), key, 'the CA is untouched');
    assert.deepEqual(readFileSync(join(ca, 'ca.crt')), caCert);

    const issued = await cert(root, ['issue', '--dns', 'inventar.lager.example,inventar', '--ip', '192.168.10.5', '--days', '30']);
    assert.equal(issued.code, 0, issued.err);
    const serial = issued.out.match(/serial ([0-9a-f]{32})/)![1]!;
    const folder = join(ca, 'issued', serial);
    assert.deepEqual(readdirSync(folder).sort(), ['https.pfx', 'server.crt', 'server.key']);
    assert.deepEqual([mode(join(ca, 'issued')), mode(folder), mode(join(folder, 'https.pfx')), mode(join(folder, 'server.key'))], ['700', '700', '600', '600']);
    const leaf = new X509Certificate(readFileSync(join(folder, 'server.crt')));
    assert.ok(leaf.checkIssued(new X509Certificate(caCert)));
    assert.equal(leaf.subjectAltName, 'DNS:inventar.lager.example, DNS:inventar, IP Address:192.168.10.5');
    assert.equal(leaf.validToDate.getTime(), NOW.getTime() - DAY + 30 * DAY - 1000);
    createSecureContext({ pfx: readFileSync(join(folder, 'https.pfx')) });
    assert.match(issued.out, /next: sudo itemlogistics-cert use/);
    assert.equal(JSON.parse(readFileSync(join(ca, 'state.json'), 'utf8')).lastIssued, serial);

    const status = await cert(root, ['status']);
    assert.equal(status.code, 0, status.err);
    assert.match(status.out, /^CA: {8}ItemLogistics local CA Lager 1 2026-12-18$/m);
    assert.match(status.out, /valid 2026-12-17 10:00:00 UTC to 2036-12-18 10:00:00 UTC/);
    assert.match(status.out, new RegExp(`^issued: {4}inventar\\.lager\\.example \\(serial ${serial}\\)$`, 'm'));
    assert.match(status.out, /names inventar\.lager\.example, inventar, 192\.168\.10\.5/);
    assert.match(status.out, new RegExp(`SHA-256 ${leaf.fingerprint256}`));
    // A 30-day certificate started a day back: under 30 days left from the start, so status warns at once.
    assert.equal(status.err, 'WARNING:   the last issued server certificate ends on 2027-01-16 (in 28 days): issue a new one');
    const later = await cert(root, ['status'], new Date(NOW.getTime() + 2 * DAY));
    assert.match(later.err, /^WARNING: {3}the last issued server certificate ends on 2027-01-16 \(in 26 days\): issue a new one$/m);
    const behind = await cert(root, ['status'], new Date(NOW.getTime() - 2 * DAY));
    assert.match(behind.err, /the server clock \(2026-12-16T10:00:00\.000Z\) is before the CA's start/);
    const old = await cert(root, ['status'], new Date('2035-06-01T00:00:00Z'));
    assert.match(old.err, /the CA ends on 2036-12-18 \(in 566 days\): plan the CA change/);
    assert.match(old.err, /the last issued server certificate ended on 2027-01-16: issue a new one/);
    assert.equal(old.code, 0);

    const usb = join(dir, 'usb');
    mkdirSync(usb);
    const exported = await cert(root, ['export-ca', usb]);
    assert.equal(exported.code, 0, exported.err);
    assert.deepEqual(readdirSync(usb).sort(), ['ca-fingerprint.txt', 'ca.crt', 'ca.pem']);
    assert.deepEqual(readFileSync(join(usb, 'ca.crt')), caCert);
    const fp = readFileSync(join(usb, 'ca-fingerprint.txt'), 'utf8');
    assert.ok(fp.includes(new X509Certificate(caCert).fingerprint256));
    assert.match(fp, /^[0-9a-f]{64} {2}ca\.crt$/m);
    assert.ok(!readdirSync(usb).some((f) => f.includes('key')), 'never a key');
    const twice = await cert(root, ['export-ca', usb]);
    assert.equal(twice.code, 1);
    assert.match(twice.err, /ca\.crt exists already; remove it or choose another folder/);
    assert.match((await cert(root, ['export-ca', join(dir, 'nowhere')])).err, /no such folder/);
});

test('issue refuses names outside the CA, wildcards, bad labels and days out of range; nothing is written', async () => {
    const root = server();
    assert.equal((await cert(root, ['init', '--domain', 'lager.example'])).code, 0);
    for (const [args, pattern] of [
        [['--dns', 'www.example.com'], /www\.example\.com lies outside the CA's names \(lager\.example, inventar\)/],
        [['--dns', '*.lager.example'], /wildcards are not issued/],
        [['--dns', 'bad_label.lager.example'], /each label of a DNS name/],
        [['--ip', '8.8.8.8'], /8\.8\.8\.8 lies outside the CA's ranges/],
        [['--ip', 'not-an-ip'], /not an IPv4 or IPv6 address/],
        [['--dns', 'inventar', '--days', '826'], /--days 826: a server certificate lasts 30 to 825 days/],
        [['--dns', 'inventar', '--days', '29'], /--days 29/],
        [['--dns', 'inventar', '--days', 'x'], /--days "x": a whole number of days/],
    ] as const) {
        const r = await cert(root, ['issue', ...args]);
        assert.equal(r.code, 1, args.join(' '));
        assert.match(r.err, /^itemlogistics-cert: refused: /);
        assert.match(r.err, pattern, args.join(' '));
    }
    assert.ok(!existsSync(join(caDir(root), 'issued')), 'no certificate folder was made');
    assert.equal(JSON.parse(readFileSync(join(caDir(root), 'state.json'), 'utf8')).lastIssued, null);
});

test('without names: the server\'s own, inside the CA\'s names; the rest is reported', async () => {
    const root = server({ ca: false });
    const made = await cert(root, ['init']);
    assert.equal(made.code, 0, made.err);
    assert.match(made.out, /local CA inventar 2026-12-18/);
    assert.match(made.out, /names: lager\.example, inventar and below them/);
    assert.equal(mode(caDir(root)), '700', 'a missing ca/ is made 0700');
    const issued = await cert(root, ['issue']);
    assert.equal(issued.code, 0, issued.err);
    assert.match(issued.out, /names: inventar, inventar\.lager\.example, 192\.168\.10\.5/);
    assert.match(issued.out, /left out: fe80::1 \(eth0: outside the private ranges\)/);
    assert.equal((await cert(root, ['status'])).err, '', 'no warnings for a fresh 397-day certificate');
    const loose = server();
    assert.equal((await cert(loose, ['init', '--constraints-not-critical'])).code, 0);
    assert.match((await cert(loose, ['status'])).out, /\(constraints not critical\)/);
});

test('a linked, open or missing CA folder, an unfinished init and an open update are refused', async () => {
    const linked = server({ ca: false });
    const elsewhere = join(dir, 'elsewhere');
    mkdirSync(elsewhere, { mode: 0o700 });
    symlinkSync(elsewhere, caDir(linked));
    for (const args of [['init', '--domain', 'lager.example'], ['issue', '--dns', 'inventar'], ['status']]) {
        const r = await cert(linked, args);
        assert.equal(r.code, 1, args[0]);
        assert.match(r.err, /ca is a symbolic link; it is not followed/, args[0]);
    }
    assert.deepEqual(readdirSync(elsewhere), [], 'nothing written through the link');

    const open = server();
    chmodSync(caDir(open), 0o755);
    assert.match((await cert(open, ['init'])).err, /ca has the mode 755; it must be root 0700/);
    const parentOpen = server();
    chmodSync(join(parentOpen, 'var/lib/itemlogistics-update'), 0o777);
    assert.match((await cert(parentOpen, ['init'])).err, /itemlogistics-update has the mode 777; it must be root 0755/);
    const none = join(dir, 'bare');
    mkdirSync(none);
    assert.match((await cert(none, ['init'])).err, /itemlogistics-update is missing: is ItemLogistics installed/);
    assert.match((await cert(server(), ['status'])).err, /refused: no local CA here: sudo itemlogistics-cert init makes one/);

    const half = server();
    writeFileSync(join(caDir(half), 'ca.key'), 'x', { mode: 0o600 });
    assert.match((await cert(half, ['status'])).err, /holds a CA key but no ca\.json: an init did not finish/);
    assert.match((await cert(half, ['init'])).err, /a local CA exists here already/);

    const updating = server();
    writeFileSync(join(updating, 'var/lib/itemlogistics-update/state/state.json'),
        JSON.stringify({ format: 1, command: 'apply', step: 'unpack', from: '1.9.0', to: '1.10.0', set: null }));
    const r = await cert(updating, ['init']);
    assert.equal(r.code, 1);
    assert.match(r.err, /an update run is open \(apply 1\.9\.0 -> 1\.10\.0\); run sudo itemlogistics-update resume first/);
    assert.deepEqual(readdirSync(caDir(updating)), []);
});

test('init: a single-label default domain is refused unless private-use; a long host name is cut for the site', async () => {
    const facts = (hostname: string, hosts = '') => ({ ...HOST, hostname, hosts });
    const publicSuffix = server();
    const r = await cert(publicSuffix, ['init'], NOW, facts('inventar.de'));
    assert.equal(r.code, 1);
    assert.match(r.err, /refused: the host's full name inventar\.de gives the domain "de", a single label/);
    assert.match(r.err, /Give --domain <your site's domain> \(or --domain inventar for the short name only\)/);
    assert.deepEqual(readdirSync(caDir(publicSuffix)), [], 'nothing written');
    const given = await cert(publicSuffix, ['init', '--domain', 'inventar'], NOW, facts('inventar.de'));
    assert.equal(given.code, 0, given.err);
    assert.match(given.out, /names: inventar and below them/);
    const lan = await cert(server(), ['init'], NOW, facts('inventar', '127.0.1.1 inventar.lan inventar\n'));
    assert.equal(lan.code, 0, lan.err);
    assert.match(lan.out, /names: lan, inventar and below them/);
    const twoLabels = await cert(server(), ['init'], NOW, facts('inventar.firma.de'));
    assert.match(twoLabels.out, /names: firma\.de, inventar and below them/);

    const longName = `lagerverwaltung-hauptstandort-${'x'.repeat(20)}`;
    const long = await cert(server(), ['init', '--domain', 'lager.example'], NOW, facts(longName));
    assert.equal(long.code, 0, long.err);
    assert.match(long.out, /^made the local CA: ItemLogistics local CA lagerverwaltung-hauptstandort 2026-12-18$/m, 'cut to 30, no trailing "-"');
    const bad = await cert(server(), ['init', '--site', 'a/b']);
    assert.match(bad.err, /refused: --site "a\/b": 1 to 30 of/);
});

test('issue takes the update lock without waiting; status says when the last issued folder is gone', async () => {
    const root = server();
    assert.equal((await cert(root, ['init', '--domain', 'lager.example'])).code, 0);
    const state = join(root, 'var/lib/itemlogistics-update/state');
    // A running updater holds the lock (its process seen through the test root's proc folder).
    mkdirSync(join(root, 'proc/4242'), { recursive: true });
    writeFileSync(join(root, 'proc/4242/cmdline'), 'node\0/opt/itemlogistics/updater/node/update.mjs\0apply\0');
    writeFileSync(join(state, 'apply.lock'), '4242 apply\n');
    const busy = await cert(root, ['issue', '--dns', 'inventar']);
    assert.equal(busy.code, 1);
    assert.match(busy.err, /refused: another itemlogistics-update runs \(process 4242, apply\)/);
    assert.ok(!existsSync(join(caDir(root), 'issued')), 'nothing written');
    assert.equal(readFileSync(join(state, 'apply.lock'), 'utf8'), '4242 apply\n', 'the lock is left alone');
    // Its process gone: the stale lock is removed, issue runs and lets go of the lock again.
    rmSync(join(root, 'proc/4242'), { recursive: true });
    const done = await cert(root, ['issue', '--dns', 'inventar']);
    assert.equal(done.code, 0, done.err);
    assert.match(done.err, /removed a stale lock/);
    assert.deepEqual(readdirSync(state), [], 'no lock left behind');

    const serial = done.out.match(/serial ([0-9a-f]{32})/)![1]!;
    rmSync(join(caDir(root), 'issued', serial), { recursive: true });
    const status = await cert(root, ['status']);
    assert.equal(status.code, 0, status.err);
    assert.match(status.out, new RegExp(`^issued: {4}serial ${serial} \\(state\\.json\\), but .*issued/${serial}/server\\.crt is missing$`, 'm'));
});

test('wrong use exits 2 with the usage', async () => {
    const root = server();
    for (const args of [[], ['nonsense'], ['init', 'extra'], ['init', '--dns', 'x'], ['issue', '--site', 'x'], ['issue', '--days'],
        ['status', '--yes'], ['export-ca'], ['export-ca', 'a', 'b'], ['init', '--site', 'a', '--site', 'b'],
        ['names', 'x'], ['names', '--remove'], ['names', '--remove', 'a', '--remove', 'b'], ['issue', '--remove', 'a'],
        ['init', '--domain='], ['init', '--domain', ','], ['issue', '--dns='], ['init', '--site=']]) {
        const r = await cert(root, args);
        assert.equal(r.code, 2, args.join(' '));
        assert.match(r.err, /^usage: itemlogistics-cert init/, args.join(' '));
    }
});

test('the warnings by their thresholds', () => {
    const ca = { notBefore: new Date('2026-01-01T00:00:00Z'), notAfter: new Date('2036-01-01T00:00:00Z') };
    const at = (iso: string, leafEnd?: string, lastSeen?: string) => certWarnings({
        now: new Date(iso), ca, leaf: leafEnd ? { notBefore: ca.notBefore, notAfter: new Date(leafEnd) } : null,
        lastSeen: lastSeen ? new Date(lastSeen) : null,
    }).map((w) => `${w.code}: ${w.text}`);
    assert.deepEqual(at('2030-01-01T00:00:00Z'), []);
    assert.match(at('2034-01-02T00:00:00Z')[0]!, /^ca-soon: .*in 729 days\): plan the CA change/);
    assert.deepEqual(at('2034-01-01T00:00:00Z'), [], 'two years left: no warning yet');
    assert.match(at('2035-10-04T00:00:00Z')[0]!, /^ca-due: .*in 89 days\): make the CA change now/);
    assert.match(at('2036-01-02T00:00:00Z')[0]!, /^ca-ended: the CA ended on 2036-01-01/);
    assert.match(at('2030-01-01T00:00:00Z', '2030-01-30T00:00:00Z')[0]!, /^leaf-soon: .*in 29 days\): issue a new one/);
    assert.deepEqual(at('2030-01-01T00:00:00Z', '2030-01-31T00:00:00Z'), []);
    for (const [end, left] of [['2030-01-02T00:00:00Z', '1 day'], ['2030-01-01T09:00:00Z', 'less than a day']] as const) assert.ok(at('2030-01-01T00:00:00Z', end)[0]!.includes(`(in ${left}): issue`), left);
    assert.match(at('2030-02-01T00:00:00Z', '2030-01-31T00:00:00Z')[0]!, /^leaf-ended: the last issued server certificate ended on/);
    assert.match(at('2025-12-31T00:00:00Z')[0]!, /^clock: .*before the CA's start/);
    assert.match(at('2030-01-01T00:00:00Z', undefined, '2030-01-01T02:00:00Z')[0]!, /^clock: .*behind the last time the certificate tool ran/);
    const failed = certWarnings({ now: ca.notBefore, ca: null, leaf: null, lastSeen: null, renewFailed: { at: 'then', message: 'no room' } });
    assert.deepEqual(failed, [{ code: 'renew-failed', text: 'the renewal failed on then: no room' }]);
    assert.deepEqual(at('2030-01-01T00:00:00Z', undefined, '2030-01-01T00:30:00Z'), [], 'an hour of slack');
});
