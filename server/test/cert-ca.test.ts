// itemlogistics-cert import, rollover and the CA key export (export --with-key, init --from), through the command
// runner against a test server (cert-helpers.ts): an imported certificate is switched in like a local one and never
// renewed, a rollover keeps CA 1 issuing until --activate, and a CA key only leaves the server under a passphrase.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pkcs12 } from '../src/tls/pkcs12.ts';
import { restoreData, takeBackup } from '../src/update/backup.ts';
import { refuseWhileUpdating } from '../src/update/cert-store.ts';
import { readPkcs12 } from '../src/tls/pkcs12-read.ts';
import { pem } from '../src/tls/x509.ts';
import { answers, certServer, DAY, NOW, settingsOf, type CertServer } from './cert-helpers.ts';
import { issue, makeCa } from './tls-helpers.ts';
import { workFolder } from './update-helpers.ts';

const dir = workFolder();
const servers: CertServer[] = [];
after(async () => {
    for (const s of servers) await s.close();
});
const fresh = async (): Promise<CertServer> => {
    const s = await certServer(dir);
    servers.push(s);
    return s;
};
const served = (s: CertServer): X509Certificate =>
    new X509Certificate(readPkcs12(readFileSync(join(s.l.data, 'https.pfx')), '', { withKey: false }).certs[0]!.der);
let files = 0;
const file = (name: string, content: string | Buffer): string => {
    const path = join(dir, `${++files}-${name}`);
    writeFileSync(path, content);
    return path;
};

// A company CA (not this server's) and a server certificate of it, valid now.
const company = makeCa({ now: new Date(NOW.getTime() - 30 * DAY), domains: ['firma.example'], site: 'Firma Root' });
const leaf = issue(company, { dns: ['inventar.firma.example'], ips: ['192.168.10.5'], days: 200, now: new Date(NOW.getTime() - 10 * DAY) });

test('import of PEM files: checked, switched in with --ca, never overwritten by renew-if-due', async () => {
    const s = await fresh();
    assert.equal(await s.cert(['init', '--domain', 'lager.example']), 0);
    const certPem = file('cert.pem', pem('CERTIFICATE', leaf.cert));
    const chainPem = file('chain.pem', pem('CERTIFICATE', company.cert));
    const encrypted = file('key.pem', leaf.key.export({ type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'key passphrase' }) as string);
    assert.equal(await s.cert(['import', certPem, encrypted, chainPem, '--ca', '--port', String(s.httpsPort)],
        { prompt: answers('key passphrase') }), 0, s.err.join('\n'));
    assert.match(s.out.join('\n'), /the app serves the imported certificate on port \d+: inventar\.firma\.example/);
    assert.match(s.out.join('\n'), /only watched here, never renewed: import a new one before .*; ca\.crt is now the company root ItemLogistics local CA Firma Root/);
    assert.equal(served(s).fingerprint256, new X509Certificate(leaf.cert).fingerprint256);
    assert.deepEqual(readFileSync(join(s.l.data, 'ca.crt')), company.cert);
    assert.deepEqual(settingsOf(join(s.l.data, 'inventory.db')),
        { 'https.enabled': 'true', 'https.mode': 'manual', 'https.port': String(s.httpsPort) });

    // Days before its end: renew-if-due leaves it alone, status warns to import a new one.
    const bytes = readFileSync(join(s.l.data, 'https.pfx'));
    const late = new Date(leaf.notAfter.getTime() - 5 * DAY);
    s.out.length = 0;
    assert.equal(await s.cert(['renew-if-due'], { now: late }), 0);
    assert.match(s.out.join('\n'), /nothing to renew: the served certificate was issued by ItemLogistics local CA Firma Root .*: it is only watched/);
    assert.deepEqual(readFileSync(join(s.l.data, 'https.pfx')), bytes, 'never overwritten');
    s.err.length = 0;
    await s.cert(['status'], { now: late });
    assert.match(s.err.join('\n'), /the served certificate ends on .* \(in 5 days\): it is not from the local CA, so import a new one/);
});

test('import of a .pfx with a password asks for it; wrong files and certificates are refused before anything stops', async () => {
    const s = await fresh();
    const pfx = file('company.pfx', pkcs12({ key: leaf.key, cert: leaf.cert, chain: [company.cert], password: 'pfx password' }));
    assert.equal(await s.cert(['import', pfx, '--port', String(s.httpsPort)], { prompt: answers('wrong') }), 1);
    assert.match(s.err.join('\n'), /the password does not fit/);
    assert.equal(await s.cert(['import', pfx]), 1);
    assert.match(s.err.join('\n'), /has a password, which is asked on the terminal only/);
    assert.equal(await s.cert(['import', pfx, '--port', String(s.httpsPort)], { prompt: answers('pfx password') }), 0, s.err.join('\n'));
    assert.equal(served(s).fingerprint256, new X509Certificate(leaf.cert).fingerprint256);
    const stops = s.calls.filter((c) => c.startsWith('stop')).length;

    const other = issue(company, { dns: ['x.firma.example'], ips: [], now: NOW });
    const expired = issue(company, { dns: ['old.firma.example'], ips: [], days: 30, now: new Date(NOW.getTime() - 60 * DAY) });
    const cases: [string[], RegExp][] = [
        [[file('c.pem', pem('CERTIFICATE', leaf.cert)), file('k.pem', other.key.export({ type: 'pkcs8', format: 'pem' }) as string)],
            /the private key does not belong to the certificate/],
        [[file('ca.pem', pem('CERTIFICATE', company.cert)), file('cak.pem', company.key.export({ type: 'pkcs8', format: 'pem' }) as string)],
            /a CA certificate, not a server certificate/],
        [[file('e.pem', pem('CERTIFICATE', expired.cert)), file('ek.pem', expired.key.export({ type: 'pkcs8', format: 'pem' }) as string)],
            /the certificate ended on/],
        [[file('n.pem', 'no certificate'), file('nk.pem', 'no key')], /holds no PEM certificate/],
        [[file('c2.pem', pem('CERTIFICATE', leaf.cert)), file('k2.pem', leaf.key.export({ type: 'pkcs8', format: 'pem' }) as string), '--ca'],
            /--ca: the files hold no root CA certificate/],
        [[file('junk.pfx', 'not a pfx')], /not a DER PKCS#12 file/],
        [[join(dir, 'missing.pfx')], /missing\.pfx: no such file/],
    ];
    for (const [args, pattern] of cases) {
        s.err.length = 0;
        assert.equal(await s.cert(['import', ...args]), 1, args.join(' '));
        assert.match(s.err.join('\n'), pattern, args.join(' '));
    }
    assert.equal(s.calls.filter((c) => c.startsWith('stop')).length, stops, 'the app was not stopped for a refusal');
    assert.equal(await s.cert(['import', 'a.pfx', 'b.pfx']), 2, 'two .pfx files are wrong use');
});

test('rollover keeps CA 1 issuing and served until --activate; export-ca offers both; then CA 2 issues', async () => {
    const s = await fresh();
    assert.equal(await s.cert(['init', '--site', 'Lager', '--domain', 'lager.example']), 0);
    assert.equal(await s.cert(['issue', '--dns', 'inventar.lager.example']), 0);
    assert.equal(await s.cert(['use', '--port', String(s.httpsPort)]), 0, s.err.join('\n'));
    const ca1 = new X509Certificate(readFileSync(join(s.l.ca, 'ca.crt')));
    assert.equal(await s.cert(['rollover']), 0, s.err.join('\n'));
    assert.match(s.out.join('\n'), /made CA 2: ItemLogistics local CA Lager 2 2026-12-18/);
    assert.match(s.out.join('\n'), /CA 1 still issues and the app keeps its certificate/);
    assert.equal(await s.cert(['rollover']), 1);
    assert.match(s.err.join('\n'), /CA 2 waits already/);
    const ca2 = new X509Certificate(readFileSync(join(s.l.ca, 'ca-2', 'ca.crt')));

    // CA 1 still issues; the served certificate still verifies against CA 1.
    s.out.length = 0;
    assert.equal(await s.cert(['issue', '--dns', 'inventar']), 0);
    const serial = s.out.join('\n').match(/serial ([0-9a-f]{32})\)/)![1]!;
    const issued = new X509Certificate(readFileSync(join(s.l.ca, 'issued', serial, 'server.crt')));
    assert.ok(issued.checkIssued(ca1) && issued.verify(ca1.publicKey));
    assert.ok(served(s).verify(ca1.publicKey));
    s.out.length = 0;
    assert.equal(await s.cert(['status']), 0);
    assert.match(s.out.join('\n'), /^new CA 2: +ItemLogistics local CA Lager 2/m);
    const usb = join(dir, 'usb-rollover');
    mkdirSync(usb);
    assert.equal(await s.cert(['export-ca', usb]), 0, s.err.join('\n'));
    assert.deepEqual(readdirSync(usb).sort(), ['ca-fingerprint.txt', 'ca-new.crt', 'ca-new.pem', 'ca.crt', 'ca.pem']);
    assert.deepEqual(readFileSync(join(usb, 'ca-new.crt')), Buffer.from(ca2.raw));
    assert.ok(readFileSync(join(usb, 'ca-fingerprint.txt'), 'utf8').includes(ca2.fingerprint256));

    // A wrong --port is refused before anything is issued or stopped.
    const stops = s.calls.filter((c) => c.startsWith('stop')).length;
    const issuedBefore = readdirSync(join(s.l.ca, 'ca-2')).length;
    assert.equal(await s.cert(['rollover', '--activate', '--port', '80']), 1);
    assert.match(s.err.join('\n'), /--port "80": a port from 1 to 65535 other than 80 and 5050/);
    assert.equal(s.calls.filter((c) => c.startsWith('stop')).length, stops, 'the app was not stopped');
    assert.equal(readdirSync(join(s.l.ca, 'ca-2')).length, issuedBefore, 'nothing was issued');

    // --activate: a certificate of CA 2 with the served names, switched in; CA 2 issues from then on.
    s.out.length = 0;
    assert.equal(await s.cert(['rollover', '--activate']), 0, s.err.join('\n'));
    assert.match(s.out.join('\n'), /CA 2 issues from now on/);
    const now = served(s);
    assert.ok(now.checkIssued(ca2) && now.verify(ca2.publicKey));
    assert.equal(now.subjectAltName, 'DNS:inventar.lager.example');
    assert.deepEqual(readFileSync(join(s.l.data, 'ca.crt')), Buffer.from(ca2.raw));
    s.out.length = 0;
    assert.equal(await s.cert(['issue', '--dns', 'inventar']), 0);
    assert.match(s.out.join('\n'), /, CA 2\)/);
    assert.equal(await s.cert(['rollover', '--activate']), 1);
    assert.match(s.err.join('\n'), /no new CA waits/);
    assert.equal(await s.cert(['rollover', '--activate', '--site', 'x']), 2, 'making and activating options do not mix');
});

test('export --with-key and init --from: a passphrase from the terminal only, twice, 12 characters; a wrong one refused', async () => {
    const s = await fresh();
    assert.equal(await s.cert(['init', '--site', 'Lager', '--domain', 'lager.example', '--constraints-not-critical']), 0);
    const usb = join(dir, 'usb-key');
    mkdirSync(usb);
    for (const [prompt, pattern] of [
        [answers(null), /the passphrase is asked on the terminal only/],
        [answers('too short'), /fewer than 12 characters/],
        [answers('a good passphrase', 'another one here'), /the two passphrases differ/],
    ] as const) {
        s.err.length = 0;
        assert.equal(await s.cert(['export', '--with-key', usb], { prompt }), 1);
        assert.match(s.err.join('\n'), pattern);
    }
    assert.deepEqual(readdirSync(usb), [], 'nothing written');
    assert.equal(await s.cert(['export', usb]), 2, 'export needs --with-key');
    assert.equal(await s.cert(['export', '--with-key', usb], { prompt: answers('a good passphrase', 'a good passphrase') }), 0, s.err.join('\n'));
    const p12 = join(usb, 'itemlogistics-ca-1.p12');
    assert.equal((readFileSync(p12).length > 0), true);
    assert.throws(() => readPkcs12(readFileSync(p12), ''), /password does not fit/);

    const target = await fresh();
    assert.equal(await target.cert(['init', '--from', p12], { prompt: answers('the wrong passphrase') }), 1);
    assert.match(target.err.join('\n'), /the passphrase does not fit this file/);
    assert.deepEqual(readdirSync(target.l.ca), [], 'nothing written');
    assert.equal(await target.cert(['init', '--from', p12], { prompt: answers('a good passphrase') }), 0, target.err.join('\n'));
    assert.match(target.out.join('\n'), /restored the local CA: ItemLogistics local CA Lager 2026-12-18/);
    assert.match(target.out.join('\n'), /\(constraints not critical\)/);
    assert.deepEqual(readFileSync(join(target.l.ca, 'ca.crt')), readFileSync(join(s.l.ca, 'ca.crt')));
    const info = JSON.parse(readFileSync(join(target.l.ca, 'ca.json'), 'utf8'));
    assert.deepEqual([info.site, info.domains, info.critical], ['Lager', ['lager.example', 'inventar'], false]);
    assert.ok(target.calls.includes('enable --now itemlogistics-cert-renew.timer'), 'the renewal timer is enabled');
    assert.equal(JSON.parse(readFileSync(target.l.statusFile, 'utf8')).certificates.details.ca.fingerprint, info.fingerprint, 'the app learns of it at once');
    assert.equal(await target.cert(['issue', '--dns', 'inventar.lager.example']), 0, target.err.join('\n'));
    assert.equal(await target.cert(['init', '--from', p12], { prompt: answers('a good passphrase') }), 1);
    assert.match(target.err.join('\n'), /a local CA exists here already/);
    assert.equal(await target.cert(['init', '--from', p12, '--site', 'x']), 2);
});

test('a backup set keeps the certificate files of ca/ and the data folder; a restore brings them back as they were', async () => {
    const s = await fresh();
    mkdirSync(s.l.backups, { mode: 0o700 });
    assert.equal(await s.cert(['init', '--domain', 'lager.example']), 0);
    assert.equal(await s.cert(['issue', '--dns', 'inventar.lager.example']), 0);
    assert.equal(await s.cert(['use', '--port', String(s.httpsPort)]), 0, s.err.join('\n'));
    assert.equal(await s.cert(['rollover']), 0);
    const files = ['data/https.pfx', 'data/ca.crt', 'ca/state.json', 'ca/ca-2/ca.key', 'ca/ca-2/ca.json'];
    const read = (f: string) => readFileSync(join(f.startsWith('data/') ? s.l.data : s.l.ca, f.slice(f.indexOf('/') + 1)));
    const before = files.map(read);
    const set = await takeBackup(s.l, '27.0101.1200-il', '27.0115.0930-il', NOW);
    assert.ok(set.info.ca.some((e) => e.path === 'ca-2/ca.key' && e.mode === 0o600), 'the new CA\'s key, 0600');
    assert.ok(set.info.data.some((e) => e.path === 'https.pfx'));

    // Changed after the set: CA 2 issues and is served.
    assert.equal(await s.cert(['rollover', '--activate']), 0, s.err.join('\n'));
    assert.notDeepEqual(read('data/https.pfx'), before[0]);
    s.active = false;
    await restoreData(s.l, set);
    assert.deepEqual(files.map(read), before);
    assert.deepEqual(settingsOf(join(s.l.data, 'inventory.db'))['https.port'], String(s.httpsPort));
    // As before the change: CA 1 issues, CA 2 waits and can be activated again.
    s.out.length = 0;
    assert.equal(await s.cert(['status']), 0);
    assert.match(s.out.join('\n'), /^new CA 2: +.*\n(.*\n)* +waits: put it on every device/m);
    s.active = true;
    assert.equal(await s.cert(['rollover', '--activate', '--port', String(s.httpsPort)]), 0, s.err.join('\n'));
});

test('the CA waits for an updater of root only: a process of another user in the lock holds nothing up', async () => {
    const s = await fresh();
    mkdirSync(join(s.l.proc, '4242'));
    writeFileSync(join(s.l.proc, '4242/cmdline'), 'node\0/opt/itemlogistics/updater/node/update.mjs\0apply\0');
    writeFileSync(s.l.lockFile, '4242 apply\n');
    await assert.rejects(refuseWhileUpdating(s.l), /itemlogistics-update apply runs \(process 4242\)/);
    // A test cannot make the files of another user, so here another user than this one is the one that counts.
    await refuseWhileUpdating({ ...s.l, rootUid: s.l.rootUid + 1 });
});
