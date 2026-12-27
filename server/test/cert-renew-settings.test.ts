// itemlogistics-cert renew-if-due and the app's HTTPS settings, against a test server (cert-helpers.ts): with HTTPS off or
// on Let's Encrypt it changes nothing, how it asks for the settings, what a failure and such a night leave in the state
// of the CA folder, and when that is over. The rest of the renewal: cert-use.test.ts.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pkcs12 } from '../src/tls/pkcs12.ts';
import { readPkcs12 } from '../src/tls/pkcs12-read.ts';
import { openDb, POSTGRES } from './any-db.ts';
import { certServer, DAY, settingsOf, type CertServer } from './cert-helpers.ts';
import { issue, makeCa } from './tls-helpers.ts';
import { workFolder } from './update-helpers.ts';

const dir = workFolder();
const servers: CertServer[] = [];
after(async () => {
    for (const s of servers) await s.close();
});

const leafIn = (pfx: Buffer): X509Certificate => new X509Certificate(readPkcs12(pfx, '', { withKey: false }).certs[0]!.der);
const dataFile = (s: CertServer, name: string): string => join(s.l.data, name);

/** A server that serves its own certificate, and the time at which that has 59 days left. */
async function dueSoon(): Promise<{ s: CertServer; due: Date; issued: () => string[]; stops: () => number }> {
    const s = await certServer(dir);
    servers.push(s);
    assert.equal(await s.cert(['init', '--domain', 'lager.example']), 0, s.err.join('\n'));
    assert.equal(await s.cert(['issue', '--dns', 'inventar.lager.example,inventar', '--ip', '192.168.10.5']), 0, s.err.join('\n'));
    assert.equal(await s.cert(['use', '--port', String(s.httpsPort)]), 0, s.err.join('\n'));
    const due = new Date(leafIn(readFileSync(dataFile(s, 'https.pfx'))).validToDate.getTime() - 59 * DAY - DAY / 2);
    s.out.length = s.err.length = 0;
    return { s, due, issued: () => readdirSync(join(s.l.ca, 'issued')), stops: () => s.calls.filter((c) => c.startsWith('stop')).length };
}
/** Sets a setting of the app, as its Settings page does. */
function choose(s: CertServer, key: string, value: string): void {
    const db = openDb(s.place);
    db.prepare("INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, '2026-12-18 00:00:00') ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value").run(key, value);
    db.close();
}
const failure = (s: CertServer): string | undefined =>
    (JSON.parse(readFileSync(join(s.l.ca, 'state.json'), 'utf8')) as { renewFailed?: { message: string } | null }).renewFailed?.message;
const noted = (s: CertServer): string => JSON.parse(readFileSync(s.l.statusFile, 'utf8')).certificates.warnings.join('\n');
/** A release whose `https status` does what script says; its other commands stay. */
function statusSays(s: CertServer, script: string): void {
    const file = join(s.l.current, 'node', 'server.mjs');
    const real = readFileSync(file, 'utf8').split('\n').at(-2)!;
    writeFileSync(file, `if (process.argv[3] === 'status') {\n${script}\n}\n${real}\n`);
}

test('a renewal that is due keeps to the settings: HTTPS off or on Let\'s Encrypt changes nothing, on and manual renews', async () => {
    const { s, due, issued, stops } = await dueSoon();
    const before = { pfx: readFileSync(dataFile(s, 'https.pfx')), issued: issued(), stops: stops() };
    // Without a renewal that is due nobody asks. With PostgreSQL `use` was such a call too
    rmSync(join(s.root, 'systemd-run-args'), { force: true });
    assert.equal(await s.cert(['renew-if-due']), 0);
    assert.equal(existsSync(join(s.root, 'systemd-run-args')), false);
    const quiet = async (said: RegExp): Promise<void> => {
        const settings = settingsOf(s.place);
        s.out.length = 0;
        assert.equal(await s.cert(['renew-if-due'], { now: due }), 0, s.err.join('\n'));
        assert.match(s.out.join('\n'), said);
        assert.deepEqual(settingsOf(s.place), settings);
        assert.deepEqual({ pfx: readFileSync(dataFile(s, 'https.pfx')), issued: issued(), stops: stops() }, before);
        assert.equal(failure(s), undefined);
        assert.doesNotMatch(noted(s), /renewal failed/);
    };
    choose(s, 'https.enabled', 'false');
    await quiet(/^renew-if-due: nothing to renew: HTTPS is off in the settings$/m);
    choose(s, 'https.enabled', 'true');
    choose(s, 'https.mode', 'letsencrypt');
    await quiet(/^renew-if-due: nothing to renew: HTTPS uses Let's Encrypt$/m);
    choose(s, 'https.mode', 'manual');
    assert.equal(await s.cert(['renew-if-due'], { now: due }), 0, s.err.join('\n'));
    assert.equal(issued().length, before.issued.length + 1);
    assert.notDeepEqual(readFileSync(dataFile(s, 'https.pfx')), before.pfx);

    // How it asks: in a unit of its own with the rules of the app's unit, no capability and an empty environment. PostgreSQL: postgres-cert.test.ts.
    if (POSTGRES) return;
    const node = join(s.l.current, 'node');
    assert.deepEqual(readFileSync(join(s.root, 'systemd-run-args'), 'utf8').trimEnd().split('\n'), [
        '--wait', '--pipe', '--collect', '--quiet',
        '--property=User=itemlogistics', '--property=Group=itemlogistics', '--property=KillMode=control-group',
        '--property=RuntimeMaxSec=60', '--property=TimeoutStopSec=10',
        '--property=NoNewPrivileges=true', '--property=ProtectSystem=strict', '--property=ProtectHome=true',
        '--property=PrivateTmp=true', '--property=PrivateDevices=true', '--property=ProtectKernelTunables=true',
        '--property=ProtectKernelModules=true', '--property=ProtectKernelLogs=true', '--property=ProtectControlGroups=true',
        '--property=ProtectClock=true', '--property=ProtectHostname=true', '--property=RestrictSUIDSGID=true',
        '--property=RestrictRealtime=true', '--property=RestrictNamespaces=true', '--property=LockPersonality=true',
        '--property=RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6 AF_NETLINK', '--property=SystemCallArchitectures=native',
        '--property=IPAddressDeny=any', '--property=CapabilityBoundingSet=', `--property=ReadWritePaths=${s.l.data}`,
        '--', join(s.root, 'usr/bin/env'), '-i', join(node, 'node'), '--disable-sigusr1', join(node, 'server.mjs'), 'https', 'status', '--data', s.l.data,
    ]);
});

test('a release without `https status` renews as before; a request.json that lies there counts for nothing', async () => {
    const { s, due, issued } = await dueSoon();
    writeFileSync(join(s.l.ca, 'request.json'), '{"dns": [');
    assert.equal(await s.cert(['renew-if-due']), 0, s.err.join('\n'));
    assert.match(s.out.join('\n'), /not due/);
    statusSays(s, "console.error('usage: node server.mjs https use-local'); process.exit(2);");
    const names = leafIn(readFileSync(dataFile(s, 'https.pfx'))).subjectAltName;
    assert.equal(await s.cert(['renew-if-due'], { now: due }), 0, s.err.join('\n'));
    assert.equal(issued().length, 2);
    assert.equal(leafIn(readFileSync(dataFile(s, 'https.pfx'))).subjectAltName, names);
    assert.equal(readFileSync(join(s.l.ca, 'request.json'), 'utf8'), '{"dns": [');
});

test('settings that cannot be read are a failed renewal before anything is issued or stopped; the next night tries again', async () => {
    const { s, due, issued, stops } = await dueSoon();
    const before = stops();
    const real = readFileSync(join(s.l.current, 'node', 'server.mjs'), 'utf8');
    for (const [script, said] of [
        ["console.error('server.mjs https status: failed: database is locked \\u001b[2J'); process.exit(1);", /cannot be read: server\.mjs https status: failed: database is locked \?\[2J$/],
        ['process.exit(3);', /cannot be read: exit code 3$/],
        ["console.log('garbage'); process.exit(0);", /cannot be read: server\.mjs https status did not report them$/],
        ["console.log(JSON.stringify({ event: 'https-status', enabled: 'no', mode: 'manual' })); process.exit(0);", /did not report them$/],
        ['process.exit(0);', /did not report them$/],
    ] as const) {
        statusSays(s, script);
        assert.equal(await s.cert(['renew-if-due'], { now: due }), 1, script);
        assert.match(failure(s)!, said);
        assert.match(noted(s), /the renewal failed on .*the HTTPS settings cannot be read/);
    }
    assert.deepEqual([issued().length, stops()], [1, before]);
    writeFileSync(join(s.l.current, 'node', 'server.mjs'), real);
    assert.equal(await s.cert(['renew-if-due'], { now: due }), 0, s.err.join('\n'));
    assert.deepEqual([issued().length, failure(s)], [2, undefined]);
});

test('a failed renewal is forgotten once it is over: after use, after import, and in the next night with nothing to renew', async () => {
    const { s, due } = await dueSoon();
    const fail = async (): Promise<void> => {
        s.failStart = true;
        assert.equal(await s.cert(['renew-if-due'], { now: due }), 1);
        s.failStart = false;
        s.active = true;
        assert.match(failure(s)!, /systemctl start itemlogistics failed/);
        assert.match(noted(s), /renewal failed/);
    };
    const over = (): void => {
        assert.equal(failure(s), undefined);
        assert.doesNotMatch(noted(s), /renewal failed/);
    };
    await fail();
    // A use that fails too leaves the record
    s.failStart = true;
    assert.equal(await s.cert(['use'], { now: due }), 1);
    s.failStart = false;
    assert.match(noted(s), /renewal failed/);
    assert.equal(await s.cert(['use'], { now: due }), 0, s.err.join('\n'));
    over();

    // The certificate of before is served again, with the failure beside it: the next night that has nothing to renew forgets it.
    const { pfx, state } = { pfx: readFileSync(dataFile(s, 'https.pfx')), state: join(s.l.ca, 'state.json') };
    const record = (): void => {
        const now = JSON.parse(readFileSync(state, 'utf8'));
        writeFileSync(state, JSON.stringify({ ...now, renewFailed: { at: due.toISOString(), message: 'no room' } }));
    };
    record();
    s.out.length = 0;
    assert.equal(await s.cert(['renew-if-due'], { now: due }), 0, s.err.join('\n'));
    assert.match(s.out.join('\n'), /not due/);
    over();
    record();
    choose(s, 'https.enabled', 'false');
    assert.equal(await s.cert(['renew-if-due'], { now: new Date(due.getTime() + 400 * DAY) }), 0, s.err.join('\n'));
    over();

    const company = makeCa({ now: due, domains: ['firma.example'], site: 'Firma Root' });
    const leaf = issue(company, { dns: ['inventar.firma.example'], ips: [], now: due });
    const file = join(dir, 'company.pfx');
    writeFileSync(file, pkcs12({ key: leaf.key, cert: leaf.cert, chain: [company.cert] }));
    record();
    assert.equal(await s.cert(['import', file], { now: due }), 0, s.err.join('\n'));
    over();
    record();
    assert.equal(await s.cert(['renew-if-due'], { now: due }), 0, s.err.join('\n'));
    assert.match(s.out.join('\n'), /not by the local CA: it is only watched/);
    over();
    // Nor does a file that only the app can read keep it, such as one with a password from the Settings page
    writeFileSync(dataFile(s, 'https.pfx'), pfx.subarray(0, 100));
    record();
    assert.equal(await s.cert(['renew-if-due'], { now: due }), 0, s.err.join('\n'));
    over();
});

/** What `cert status` prints at a time: its line about the served certificate, and the warnings. */
async function status(s: CertServer, now: Date): Promise<{ served: string; warnings: string }> {
    s.out.length = s.err.length = 0;
    assert.equal(await s.cert(['status'], { now }), 0);
    return { served: s.out.find((line) => line.startsWith('served:'))!, warnings: s.err.join('\n') };
}

test('a certificate that the settings leave unused is not warned about while the renewal says so each night', async () => {
    const { s } = await dueSoon();
    const end = leafIn(readFileSync(dataFile(s, 'https.pfx'))).validToDate.getTime();
    const at = (days: number): Date => new Date(end - days * DAY - DAY / 2);
    const ends = /the served certificate end(s|ed) on .*nightly renewal renews it/;
    for (const [days, key, value, why] of [
        [15, 'https.enabled', 'false', 'HTTPS is off in the settings'],
        [-100, 'https.enabled', 'false', 'HTTPS is off in the settings'],
        [-101, 'https.mode', 'letsencrypt', "HTTPS uses Let's Encrypt"],
    ] as const) {
        choose(s, 'https.enabled', 'true');
        choose(s, key, value);
        assert.equal(await s.cert(['renew-if-due'], { now: at(days) }), 0, s.err.join('\n'));
        assert.doesNotMatch(noted(s), /served certificate/);
        for (const later of [0, 2]) {
            const { served, warnings } = await status(s, at(days - later));
            assert.ok(served.endsWith(`; not in use: ${why} (looked at on ${at(days).toISOString().slice(0, 10)})`), served);
            assert.doesNotMatch(warnings, /certificate end/);
        }
        await s.update(['status'], { now: at(days) });
        assert.doesNotMatch(s.err.join('\n'), /certificate end/);
        // No night for more than three days: the timer does not run, so the note says nothing any more
        const old = await status(s, at(days - 4));
        assert.match(old.warnings, ends);
        assert.doesNotMatch(old.served, /not in use/);
    }

    // Used again, but the settings cannot be read, or the switch fails: the note is gone and both warnings are there
    choose(s, 'https.mode', 'manual');
    s.failStart = true;
    assert.equal(await s.cert(['renew-if-due'], { now: at(-101) }), 1);
    s.failStart = false;
    s.active = true;
    assert.match(noted(s), ends);
    assert.match(noted(s), /renewal failed/);

    // `use` ends the note as well: the certificate is served from then on, and its end counts again
    choose(s, 'https.enabled', 'false');
    assert.equal(await s.cert(['renew-if-due'], { now: at(-101) }), 0, s.err.join('\n'));
    assert.match((await status(s, at(-101))).served, /not in use/);
    assert.equal(await s.cert(['use'], { now: at(-101) }), 0, s.err.join('\n'));
    assert.doesNotMatch((await status(s, at(-101))).served, /not in use/);
    const next = leafIn(readFileSync(dataFile(s, 'https.pfx'))).validToDate.getTime();
    assert.match((await status(s, new Date(next - 15 * DAY))).warnings, ends);
});
