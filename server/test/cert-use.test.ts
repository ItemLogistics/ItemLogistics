// itemlogistics-cert use and renew-if-due through the command runner (cli.ts -> cert.ts), against a test server
// (cert-helpers.ts): the switch into the app with `server.mjs https use-local` as the service user, the TLS probe, the
// way back when the new certificate is not served or a step fails, the refusals before anything stops, and the renewal
// by the clock (also near the CA's end); by the app's HTTPS settings: cert-renew-settings.test.ts.
// Runs on both databases: inventory.db is the file that is missing with SQLite; PostgreSQL has no table in its place
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import {
    chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { pkcs12 } from '../src/tls/pkcs12.ts';
import { readPkcs12 } from '../src/tls/pkcs12-read.ts';
import { pemBody } from '../src/update/cert-store.ts';
import { writeData } from '../src/update/cert-switch.ts';
import { alter, POSTGRES } from './any-db.ts';
import { certServer, DAY, NOW, ranAs, settingsOf, type CertServer } from './cert-helpers.ts';
import { issue } from './tls-helpers.ts';
import { workFolder } from './update-helpers.ts';

const dir = workFolder();
const servers: CertServer[] = [];
after(async () => {
    for (const s of servers) await s.close();
});

async function ready(): Promise<CertServer> {
    const s = await certServer(dir);
    servers.push(s);
    assert.equal(await s.cert(['init', '--domain', 'lager.example']), 0, s.err.join('\n'));
    assert.equal(await s.cert(['issue', '--dns', 'inventar.lager.example,inventar', '--ip', '192.168.10.5']), 0, s.err.join('\n'));
    return s;
}

const serialOf = (s: CertServer): string => s.out.join('\n').match(/serial ([0-9a-f]{32})/g)!.at(-1)!.slice(7);
const leafIn = (pfx: Buffer): X509Certificate => new X509Certificate(readPkcs12(pfx, '', { withKey: false }).certs[0]!.der);
const dataFile = (s: CertServer, name: string): string => join(s.l.data, name);

test('use switches the last issued certificate in: files, settings as the service user, served over TLS', async () => {
    const s = await ready();
    const serial = serialOf(s);
    writeFileSync(dataFile(s, 'https.pfx'), 'the old pfx', { mode: 0o600 });
    s.out.length = 0;
    const code = await s.cert(['use', '--port', String(s.httpsPort)]);
    assert.equal(code, 0, s.err.join('\n'));
    const issued = join(s.l.ca, 'issued', serial);
    assert.deepEqual(readFileSync(dataFile(s, 'https.pfx')), readFileSync(join(issued, 'https.pfx')));
    assert.equal(readFileSync(dataFile(s, 'https.pfx.prev'), 'utf8'), 'the old pfx');
    assert.deepEqual(readFileSync(dataFile(s, 'ca.crt')), readFileSync(join(s.l.ca, 'ca.crt')));
    assert.equal((lstatSync(dataFile(s, 'https.pfx')).mode & 0o777).toString(8), '600');
    assert.deepEqual(settingsOf(s.place),
        { 'https.enabled': 'true', 'https.mode': 'manual', 'https.port': String(s.httpsPort) }, 'the password is gone');
    assert.equal(ranAs(s), 'itemlogistics\n');
    assert.deepEqual(s.calls.filter((c) => /^(stop|start)/.test(c)), ['stop itemlogistics', 'start itemlogistics']);
    const leaf = new X509Certificate(pemBody(readFileSync(join(issued, 'server.crt'), 'utf8')));
    assert.match(s.out.join('\n'), new RegExp(`the app serves the local CA's certificate ${serial} on port ${s.httpsPort}`));
    assert.ok(s.out.join('\n').includes(leaf.fingerprint256));
    assert.match(s.out.join('\n'), /the earlier certificate is kept as https\.pfx\.prev/);

    // status shows what is served; itemlogistics-update status and status.json carry the warnings too.
    s.out.length = 0;
    assert.equal(await s.cert(['status']), 0);
    assert.match(s.out.join('\n'), new RegExp(`^served: {4}inventar\\.lager\\.example, local CA, serial ${serial}, valid to 2028-01-18 \\(395 days\\)$`, 'm'));
    // use noted them in status.json under the update lock; the status commands only print (an apply's write is never lost).
    const noted = readFileSync(s.l.statusFile, 'utf8');
    assert.match(JSON.parse(noted).certificates.served, /local CA, serial/);
    const late = new Date(leaf.validToDate.getTime() - 20 * DAY);
    s.err.length = 0;
    await s.update(['status'], { now: late });
    assert.match(s.err.join('\n'), /WARNING: {2}the served certificate ends on 2028-01-18 \(in 20 days\): the nightly renewal renews it/);
    await s.cert(['status'], { now: late });
    assert.equal(readFileSync(s.l.statusFile, 'utf8'), noted, 'status prints only');
});

test('a first use, with no https.pfx before, keeps no https.pfx.prev and does not name one', async () => {
    const s = await ready();
    s.out.length = 0;
    assert.equal(await s.cert(['use', '--port', String(s.httpsPort)]), 0, s.err.join('\n'));
    assert.equal(existsSync(dataFile(s, 'https.pfx.prev')), false);
    assert.doesNotMatch(s.out.join('\n'), /https\.pfx\.prev/);
});

test('a certificate that is not served puts the old .pfx, ca.crt and settings back and checks health', async () => {
    const s = await ready();
    writeFileSync(dataFile(s, 'https.pfx'), 'the old pfx', { mode: 0o600 });
    writeFileSync(dataFile(s, 'ca.crt'), 'the old ca');
    const before = settingsOf(s.place);
    // The app comes up with another certificate than the new one (a wrong password, a cached one, ...).
    s.servePfx = readFileSync(join(s.l.ca, 'issued', serialOf(s), 'https.pfx'));
    assert.equal(await s.cert(['issue', '--dns', 'inventar']), 0);
    // However long a question takes, its answer is the other certificate, so the wait only has to end (not at the first question)
    const code = await s.cert(['use', '--port', String(s.httpsPort)], { healthTimeoutMs: 1000 });
    assert.equal(code, 1);
    const err = s.err.join('\n');
    assert.match(err, /the switch failed: port \d+ serves another certificate/);
    assert.match(err, /The earlier certificate and settings are back and the app is healthy/);
    assert.equal(readFileSync(dataFile(s, 'https.pfx'), 'utf8'), 'the old pfx');
    assert.equal(readFileSync(dataFile(s, 'ca.crt'), 'utf8'), 'the old ca');
    assert.deepEqual(settingsOf(s.place), before);
    assert.equal(s.active, true, 'the app runs again');

    // A start that fails: the same way back, with no ca.crt and no https.pfx where there were none.
    const t = await ready();
    t.failStart = true;
    assert.equal(await t.cert(['use', '--port', String(t.httpsPort)]), 1);
    assert.match(t.err.join('\n'), /systemctl start itemlogistics failed/);
    assert.ok(!existsSync(dataFile(t, 'https.pfx')) && !existsSync(dataFile(t, 'ca.crt')));
    assert.deepEqual(settingsOf(t.place), { 'https.cert.password': 'old secret', 'https.enabled': 'false' });
    assert.match(t.err.join('\n'), /The way back did not finish: systemctl start itemlogistics failed/);
});

test('a write that fails after the stop: the app starts again with the old https.pfx, no temporary file stays', { skip: process.getuid?.() === 0 && 'root writes into a read-only folder' }, async () => {
    const s = await ready();
    const oldPfx = readFileSync(join(s.l.ca, 'issued', serialOf(s), 'https.pfx'));
    writeFileSync(dataFile(s, 'https.pfx'), oldPfx, { mode: 0o600 });
    assert.equal(await s.cert(['issue', '--dns', 'inventar']), 0);
    s.calls.length = 0;
    chmodSync(s.l.data, 0o555); // as a full disk would: https.pfx.prev cannot be written
    let code;
    try {
        code = await s.cert(['use', '--port', String(s.httpsPort)]);
    } finally {
        chmodSync(s.l.data, 0o755);
    }
    assert.equal(code, 1);
    assert.deepEqual(s.calls.filter((c) => /^(stop|start)/.test(c)), ['stop itemlogistics', 'stop itemlogistics', 'start itemlogistics']);
    assert.deepEqual(readFileSync(dataFile(s, 'https.pfx')), oldPfx);
    const err = s.err.join('\n');
    assert.match(err, /the switch failed: .*EACCES.*The earlier certificate and settings are back and the app is healthy/s);
    assert.doesNotMatch(err, /kept as/, 'no .prev was written, so none is named');
    assert.deepEqual(readdirSync(s.l.data).filter((n) => n.includes('.new-')), []);
    assert.equal(s.active, true);
});

test('a way back whose file step fails still starts the app and names https.pfx.prev', { skip: process.getuid?.() === 0 && 'root writes into a read-only folder' }, async () => {
    const s = await ready();
    const oldPfx = readFileSync(join(s.l.ca, 'issued', serialOf(s), 'https.pfx'));
    writeFileSync(dataFile(s, 'https.pfx'), oldPfx, { mode: 0o600 });
    assert.equal(await s.cert(['issue', '--dns', 'inventar']), 0);
    // The first start fails and the data folder turns read-only with it (a full disk): the old https.pfx cannot go back.
    let starts = 0;
    const systemctl: typeof s.sc = async (...args) => {
        if (args[0] === 'start' && ++starts === 1) {
            s.calls.push(args.join(' '));
            chmodSync(s.l.data, 0o555);
            return { code: 1, stdout: '', stderr: 'Job for itemlogistics.service failed.' };
        }
        return await s.sc(...args);
    };
    s.calls.length = 0;
    let code;
    try {
        code = await s.cert(['use', '--port', String(s.httpsPort)], { systemctl });
    } finally {
        chmodSync(s.l.data, 0o755);
    }
    assert.equal(code, 1);
    assert.deepEqual(s.calls.filter((c) => /^(stop|start)/.test(c)), ['stop itemlogistics', 'start itemlogistics', 'stop itemlogistics', 'start itemlogistics']);
    assert.match(s.err.join('\n'), /The way back did not finish: EACCES.*the earlier certificate is kept as .*https\.pfx\.prev/);
    assert.deepEqual(readFileSync(dataFile(s, 'https.pfx.prev')), oldPfx);
    assert.equal(s.active, true, 'started again');
});

test('writeData removes its temporary file when the write fails', { skip: process.getuid?.() === 0 && 'root may hand files to anyone' }, async () => {
    const folder = join(dir, 'write-data');
    mkdirSync(folder);
    // A non-root process cannot hand a file to root: chown fails after the temporary file was made.
    await assert.rejects(writeData(join(folder, 'https.pfx'), Buffer.from('x'), 0o600, { uid: 0, gid: 0 }), /EPERM/);
    assert.deepEqual(readdirSync(folder), []);
});

test('a use-local reply that cannot be read: files back, the app left stopped, the way back reported unfinished', async () => {
    const s = await ready();
    writeFileSync(dataFile(s, 'https.pfx'), 'the old pfx', { mode: 0o600 });
    // A server.mjs that answers use-local with garbage and exit 0, and changes nothing. With PostgreSQL it is asked for the settings before the stop.
    const server = join(s.l.current, 'node', 'server.mjs');
    writeFileSync(server, `if (process.argv.includes('use-local')) console.log('garbage');\nelse {\n${readFileSync(server, 'utf8')}}\n`);
    s.calls.length = 0;
    assert.equal(await s.cert(['use', '--port', String(s.httpsPort)]), 1);
    assert.deepEqual(s.calls.filter((c) => /^(stop|start)/.test(c)), ['stop itemlogistics', 'stop itemlogistics']);
    assert.equal(readFileSync(dataFile(s, 'https.pfx'), 'utf8'), 'the old pfx');
    assert.match(s.err.join('\n'), /The way back did not finish: server\.mjs https use-local changed the HTTPS settings, but its reply could not be read.*left stopped/);
});

test('refused before the app stops: a linked https.pfx, no database, proxy mode, an open update, a busy lock', async () => {
    const s = await ready();
    const elsewhere = join(dir, 'shadow');
    writeFileSync(elsewhere, 'not to be read or written');
    symlinkSync(elsewhere, dataFile(s, 'https.pfx'));
    assert.equal(await s.cert(['use', '--port', String(s.httpsPort)]), 1);
    assert.match(s.err.join('\n'), /https\.pfx is a symbolic link; it is not followed/);
    assert.equal(readFileSync(elsewhere, 'utf8'), 'not to be read or written');
    assert.equal(readlinkSync(dataFile(s, 'https.pfx')), elsewhere);
    rmSync(dataFile(s, 'https.pfx'));
    symlinkSync(elsewhere, dataFile(s, 'ca.crt'));
    assert.equal(await s.cert(['use']), 1);
    assert.match(s.err.join('\n'), /ca\.crt is a symbolic link; it is not followed/);
    rmSync(dataFile(s, 'ca.crt'));

    s.environment = 'ITEMLOGISTICS_DATA=/var/lib/itemlogistics ITEMLOGISTICS_PROXY_PORT=8080';
    assert.equal(await s.cert(['use']), 1);
    assert.match(s.err.join('\n'), /runs behind a reverse proxy \(ITEMLOGISTICS_PROXY_PORT=8080/);
    s.environment = 'ITEMLOGISTICS_DATA=/var/lib/itemlogistics ITEMLOGISTICS_PROXY_ENABLED=True';
    assert.equal(await s.cert(['use']), 1);
    assert.match(s.err.join('\n'), /runs behind a reverse proxy \(ITEMLOGISTICS_PROXY_ENABLED=True/);
    s.environment = '';
    if (POSTGRES) alter(s.place, 'ALTER TABLE "AppSettings" RENAME TO "Gone"');
    else rmSync(dataFile(s, 'inventory.db'));
    assert.equal(await s.cert(['use']), 1);
    assert.match(s.err.join('\n'), POSTGRES ? /has no AppSettings table: start the app once first/ : /inventory\.db is missing: start the app once first/);
    assert.equal(await s.cert(['use', '--port', '80']), 1);
    assert.match(s.err.join('\n'), /--port "80": a port from 1 to 65535 other than 80 and 5050/);
    assert.equal(await s.cert(['use', 'f'.repeat(32)]), 1);
    assert.match(s.err.join('\n'), /holds no certificate/);

    writeFileSync(s.l.stateFile, JSON.stringify({ format: 1, command: 'apply', step: 'unpack', from: '1.9.0', to: '1.10.0', set: null }));
    assert.equal(await s.cert(['use']), 1);
    assert.match(s.err.join('\n'), /an update run is open/);
    rmSync(s.l.stateFile);
    mkdirSync(join(s.l.proc, '4242'));
    writeFileSync(join(s.l.proc, '4242/cmdline'), 'node\0/opt/itemlogistics/updater/node/update.mjs\0apply\0');
    writeFileSync(s.l.lockFile, '4242 apply\n');
    assert.equal(await s.cert(['use']), 1);
    assert.match(s.err.join('\n'), /another itemlogistics-update runs \(process 4242, apply\)/);
    assert.ok(!s.calls.some((c) => c.startsWith('stop')), 'the app was never stopped');
});

test('install.sh: refused while one runs, allowed when it called the tool itself (an ancestor)', async () => {
    const s = await ready();
    mkdirSync(join(s.l.proc, '999999'));
    writeFileSync(join(s.l.proc, '999999/cmdline'), 'sh\0/root/pkg/app/system/install.sh\0');
    assert.equal(await s.cert(['issue', '--dns', 'inventar']), 1);
    assert.match(s.err.join('\n'), /install\.sh runs \(process 999999\)/);
    rmSync(join(s.l.proc, '999999'), { recursive: true });
    // This process's parent as install.sh: its own HTTPS setup at the end.
    mkdirSync(join(s.l.proc, String(process.ppid)));
    writeFileSync(join(s.l.proc, String(process.ppid), 'cmdline'), 'sh\0/root/pkg/app/system/install.sh\0--https-local\0');
    assert.equal(await s.cert(['issue', '--dns', 'inventar']), 0, s.err.join('\n'));
    assert.equal(await s.cert(['use', '--port', String(s.httpsPort)]), 0, s.err.join('\n'));
});

test('renew-if-due: not due at 61 days, renews at 59 (shifted clock), records a failure', async () => {
    const s = await ready();
    assert.equal(await s.cert(['use', '--port', String(s.httpsPort)]), 0, s.err.join('\n'));
    const first = leafIn(readFileSync(dataFile(s, 'https.pfx')));
    const at = (days: number) => new Date(first.validToDate.getTime() - days * DAY - DAY / 2);
    s.out.length = 0;
    const stops = s.calls.filter((c) => c.startsWith('stop')).length;
    assert.equal(await s.cert(['renew-if-due'], { now: at(61) }), 0);
    assert.match(s.out.join('\n'), /not due: the served certificate [0-9a-f]+ has 61 days left \(renewal from 60\)/);
    assert.equal(s.calls.filter((c) => c.startsWith('stop')).length, stops, 'not due: the app was not stopped');

    s.out.length = 0;
    assert.equal(await s.cert(['renew-if-due'], { now: at(59) }), 0, s.err.join('\n'));
    assert.match(s.out.join('\n'), /the served certificate has 59 days left; renewing/);
    const second = leafIn(readFileSync(dataFile(s, 'https.pfx')));
    assert.notEqual(second.fingerprint256, first.fingerprint256);
    assert.equal(second.subjectAltName, first.subjectAltName, 'the same names');
    assert.equal(second.validFromDate.getTime(), at(59).getTime() - DAY - (at(59).getTime() % 1000));
    assert.deepEqual(readFileSync(dataFile(s, 'https.pfx.prev')), readFileSync(join(s.l.ca, 'issued', first.serialNumber.toLowerCase(), 'https.pfx')));

    // A failed renewal is recorded and warned about until one succeeds; the old certificate stays served.
    const served = readFileSync(dataFile(s, 'https.pfx'));
    s.failStart = true;
    const late = new Date(leafIn(served).validToDate.getTime() - 10 * DAY);
    assert.equal(await s.cert(['renew-if-due'], { now: late }), 1);
    assert.deepEqual(readFileSync(dataFile(s, 'https.pfx')), served);
    s.err.length = 0;
    await s.cert(['status'], { now: late });
    assert.match(s.err.join('\n'), /WARNING: +the renewal failed on .*systemctl start itemlogistics failed/);
    s.failStart = false;
    assert.equal(await s.cert(['renew-if-due'], { now: late }), 0, s.err.join('\n'));
    s.err.length = 0;
    await s.cert(['status'], { now: late });
    assert.doesNotMatch(s.err.join('\n'), /renewal failed/);

    // One that ended two days ago is no number of days any more
    const over = new Date(leafIn(readFileSync(dataFile(s, 'https.pfx'))).validToDate.getTime() + 2 * DAY);
    s.out.length = 0;
    await s.cert(['status'], { now: over });
    assert.match(s.out.join('\n'), /^served: .*, valid to \d{4}-\d\d-\d\d \(ended\)$/m);
    assert.equal(await s.cert(['renew-if-due'], { now: over }), 0, s.err.join('\n'));
    assert.match(s.out.join('\n'), /the served certificate has ended; renewing/);
});

test('renew-if-due near the CA\'s end: renews once up to it, then no more restarts, a warning to roll over', async () => {
    const s = await ready();
    assert.equal(await s.cert(['use', '--port', String(s.httpsPort)]), 0, s.err.join('\n'));
    const caEnd = new X509Certificate(readFileSync(join(s.l.ca, 'ca.crt'))).validToDate;
    const before = (days: number) => new Date(caEnd.getTime() - days * DAY);
    assert.equal(await s.cert(['renew-if-due'], { now: before(50) }), 0, s.err.join('\n'));
    assert.equal(leafIn(readFileSync(dataFile(s, 'https.pfx'))).validToDate.getTime(), caEnd.getTime(), 'clipped to the CA');
    const stops = s.calls.filter((c) => c.startsWith('stop')).length;
    for (const days of [49, 48]) {
        s.out.length = 0;
        assert.equal(await s.cert(['renew-if-due'], { now: before(days) }), 0, s.err.join('\n'));
        assert.match(s.out.join('\n'), /not renewed: the CA ends on \d{4}-\d{2}-\d{2}: renewal cannot extend the certificate; sudo itemlogistics-cert rollover, then sudo itemlogistics-cert rollover --activate/);
    }
    assert.equal(s.calls.filter((c) => c.startsWith('stop')).length, stops, 'the app was not restarted');
    s.err.length = 0;
    await s.cert(['status'], { now: before(48) });
    assert.match(s.err.join('\n'), /renewal cannot extend the certificate/);

    // While CA 2 waits, the hint is --activate only; after it, CA 2 issues and the warning is gone.
    assert.equal(await s.cert(['rollover'], { now: before(47) }), 0, s.err.join('\n'));
    s.out.length = 0;
    assert.equal(await s.cert(['renew-if-due'], { now: before(47) }), 0);
    assert.match(s.out.join('\n'), /renewal cannot extend the certificate; sudo itemlogistics-cert rollover --activate$/m);
    assert.equal(await s.cert(['rollover', '--activate', '--port', String(s.httpsPort)], { now: before(46) }), 0, s.err.join('\n'));
    s.out.length = 0;
    assert.equal(await s.cert(['renew-if-due'], { now: before(45) }), 0);
    assert.match(s.out.join('\n'), /not due/);
    s.err.length = 0;
    await s.cert(['status'], { now: before(45) });
    assert.doesNotMatch(s.err.join('\n'), /renewal cannot extend|renewal failed/);
});

test('renew-if-due skips while an update is open or the lock is held, and without a CA or a served certificate', async () => {
    const s = await certServer(dir);
    servers.push(s);
    assert.equal(await s.cert(['renew-if-due']), 0);
    assert.match(s.out.join('\n'), /no local CA here; nothing to renew/);
    assert.equal(await s.cert(['init', '--domain', 'lager.example']), 0);
    assert.equal(await s.cert(['renew-if-due']), 0);
    assert.match(s.out.join('\n'), /nothing to renew: the app serves no certificate/);
    const noted = readFileSync(s.l.statusFile, 'utf8');
    writeFileSync(s.l.stateFile, JSON.stringify({ format: 1, command: 'apply', step: 'unpack', from: '1.9.0', to: '1.10.0', set: null }));
    assert.equal(await s.cert(['renew-if-due'], { now: new Date(NOW.getTime() + 400 * DAY) }), 0);
    assert.match(s.out.join('\n'), /renew-if-due: skipped: an update run is open/);
    rmSync(s.l.stateFile);
    mkdirSync(join(s.l.proc, '4242'));
    writeFileSync(join(s.l.proc, '4242/cmdline'), 'node\0/opt/itemlogistics/updater/node/update.mjs\0apply\0');
    writeFileSync(s.l.lockFile, '4242 apply\n');
    assert.equal(await s.cert(['renew-if-due']), 0);
    assert.match(s.out.join('\n'), /renew-if-due: skipped: another itemlogistics-update runs/);
    assert.equal(readFileSync(s.l.statusFile, 'utf8'), noted, 'a skip leaves status.json to the update that runs');
});
