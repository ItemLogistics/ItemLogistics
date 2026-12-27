// The certificate tool on a server whose data is in PostgreSQL (#50, update/cert-switch.ts): both helpers that need the database get its
// address and its password from systemd, never on a command line, an old inventory.db in the data folder counts for nothing, and a database
// that is away leaves the old certificate. The app's part is a stand-in here; the real one with a real PostgreSQL: postgres-commands.test.ts.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readPkcs12 } from '../src/tls/pkcs12-read.ts';
import { validity } from '../src/tls/x509.ts';
import { APP_RULES } from '../src/update/service.ts';
import { certServer, DAY, forServiceUser, NOW, type CertServer } from './cert-helpers.ts';
import { ask, FULL, IP, ready, SHORT } from './cert-request-helpers.ts';
import { workFolder } from './update-helpers.ts';

const dir = workFolder(), servers: CertServer[] = [];
after(async () => { for (const s of servers) await s.close(); });

const MARKER = 'Geheim-4711', OLD_PASSWORD = 'pfx-word-0815', ADDRESS = 'postgres://lager@db.example:5433/inventar?tls=verify';
const AWAY = 'PostgreSQL inventar on db.example:5433 cannot be used: connect ECONNREFUSED';
const file = (s: CertServer, name: string): string => join(s.l.data, name);
const own = (s: CertServer, name: string): string => join(s.root, name);

/** Puts the data of a server into PostgreSQL, beside an old file. The app's part answers as the real one, once with each command that `breaks` names instead. */
function usesPostgres(s: CertServer, breaks: Readonly<Record<string, string>> = {}): void {
    mkdirSync(dirname(s.l.databaseFile), { recursive: true });
    writeFileSync(s.l.databaseFile, `ITEMLOGISTICS_DATABASE=${ADDRESS}\nITEMLOGISTICS_DATABASE_PASSWORD=${MARKER}\n`, { mode: 0o600 });
    writeFileSync(file(s, 'inventory.db'), 'an old database');
    forServiceUser(s.l.data);
    const before = { 'https.enabled': 'true', 'https.mode': 'manual', 'https.port': String(s.httpsPort), 'https.cert.password': OLD_PASSWORD };
    writeFileSync(join(s.l.current, 'node/server.mjs'), `import { appendFileSync, readFileSync } from 'node:fs';
const [, command] = process.argv.slice(2), broken = ${JSON.stringify(breaks)}[command];
if (process.env.ITEMLOGISTICS_DATABASE !== ${JSON.stringify(ADDRESS)} || process.env.ITEMLOGISTICS_DATABASE_PASSWORD !== ${JSON.stringify(MARKER)}) { console.error('no address'); process.exit(1); }
appendFileSync(${JSON.stringify(file(s, 'asked'))}, command + (command === 'restore' ? ' ' + readFileSync(0, 'utf8') : '') + '\\n');
const line = JSON.stringify({ event: 'https-use-local', before: ${JSON.stringify(before)}, port: ${s.httpsPort} });
if (broken !== undefined) { eval(broken); process.exit(1); }
console.log(command === 'status' ? JSON.stringify({ event: 'https-status', enabled: true, mode: 'manual', port: ${s.httpsPort} }) : command === 'restore' ? '{"event":"https-restored"}' : line);
`);
    rmSync(file(s, 'asked'), { force: true });
    rmSync(own(s, 'runuser-users'), { force: true });
}
const commands = (s: CertServer): string[] => (existsSync(file(s, 'asked')) ? readFileSync(file(s, 'asked'), 'utf8').trim().split('\n') : []);
const stops = (s: CertServer): number => s.calls.filter((c) => c.startsWith('stop')).length;
const args = (s: CertServer): string[] => readFileSync(own(s, 'systemd-run-args'), 'utf8').trimEnd().split('\n');
/** Nobody was run with runuser, the old file has its bytes, and neither password is in anything that was said, written or started. */
function assertQuiet(s: CertServer): void {
    assert.equal(existsSync(own(s, 'runuser-users')), false);
    assert.equal(readFileSync(file(s, 'inventory.db'), 'utf8'), 'an old database');
    const state = [s.l.statusFile, s.l.webFile, join(s.l.ca, 'state.json'), own(s, 'systemd-run-args')].filter((f) => existsSync(f)).map((f) => readFileSync(f, 'utf8'));
    const all = [...s.out, ...s.err, ...state].join('\n');
    for (const word of [MARKER, OLD_PASSWORD, ADDRESS]) assert.ok(!all.includes(word), `${word} is shown`);
}

async function withCa(): Promise<CertServer> {
    const s = await certServer(dir, { database: false });
    servers.push(s);
    assert.equal(await s.cert(['init', '--domain', 'lager.example']), 0, s.err.join('\n'));
    assert.equal(await s.cert(['issue', '--dns', 'inventar.lager.example']), 0, s.err.join('\n'));
    return s;
}
/** One that serves a certificate already, and a time at which that is due. */
async function serving(): Promise<{ s: CertServer; due: Date; pfx: Buffer }> {
    const s = await withCa();
    usesPostgres(s);
    assert.equal(await s.cert(['use', '--port', String(s.httpsPort)]), 0, s.err.join('\n'));
    const pfx = readFileSync(file(s, 'https.pfx'));
    s.out.length = s.err.length = s.calls.length = 0;
    return { s, pfx, due: new Date(validity(readPkcs12(pfx, '', { withKey: false }).certs[0]!.der).notAfter.getTime() - 59 * DAY) };
}
/** What systemd-run gets for a command of the app. */
const line = (s: CertServer, seconds: number, ...command: string[]): string[] => [
    '--wait', '--pipe', '--collect', '--quiet', ...['User=itemlogistics', 'Group=itemlogistics', 'KillMode=control-group', `RuntimeMaxSec=${seconds}`, 'TimeoutStopSec=10',
        ...APP_RULES, 'CapabilityBoundingSet=', `EnvironmentFile=${s.l.databaseFile}`,
        'UnsetEnvironment=NODE_OPTIONS NODE_EXTRA_CA_CERTS NODE_TLS_REJECT_UNAUTHORIZED NODE_USE_SYSTEM_CA NODE_DEBUG'].map((p) => `--property=${p}`),
    '--', join(s.l.current, 'node/node'), '--disable-sigusr1', '--use-system-ca', join(s.l.current, 'node/server.mjs'), 'https', ...command,
];

test('use and the renewal: systemd gives the address, the network is open, and the old file is left alone', async () => {
    const s = await withCa();
    usesPostgres(s);
    assert.equal(await s.cert(['use', '--port', String(s.httpsPort)]), 0, s.err.join('\n'));
    assert.deepEqual(commands(s), ['status', 'use-local'], 'it is asked before the stop');
    assert.deepEqual(args(s), line(s, 110, 'use-local', '--data', s.l.data, '--port', String(s.httpsPort)));
    assertQuiet(s);

    const old = readFileSync(file(s, 'https.pfx')), due = new Date(NOW.getTime() + 340 * DAY);
    rmSync(file(s, 'asked'));
    assert.equal(await s.cert(['renew-if-due'], { now: due }), 0, s.err.join('\n'));
    assert.match(s.out.join('\n'), /the app serves the renewed certificate/);
    assert.notDeepEqual(readFileSync(file(s, 'https.pfx')), old);
    assert.deepEqual(commands(s), ['status', 'status', 'use-local']);
    assertQuiet(s);
});

test('the question about the settings has the same line, and database.env that is gone meanwhile starts nothing', async () => {
    const { s, due } = await serving();
    usesPostgres(s, { status: `console.log(JSON.stringify({ event: 'https-status', enabled: false, mode: 'manual' })); process.exit(0)` });
    assert.equal(await s.cert(['renew-if-due'], { now: due }), 0, s.err.join('\n'));
    assert.match(s.out.join('\n'), /nothing to renew: HTTPS is off in the settings/);
    assert.deepEqual(args(s), line(s, 60, 'status', '--data', s.l.data));
    // The file was there for the look which database it is, and the stand-in for systemd misses it as the real one does
    const run = readFileSync(s.l.tool('systemd-run'), 'utf8');
    writeFileSync(s.l.tool('systemd-run'), run.replace('#!/bin/sh\n', `#!/bin/sh\nrm -f '${s.l.databaseFile}'\n`));
    assert.equal(await s.cert(['renew-if-due'], { now: due }), 1);
    assert.match(s.err.join('\n'), /the HTTPS settings cannot be read: Failed to load environment files/);
    assertQuiet(s);
});

test('a database that is away: nothing is stopped, the old certificate stays, and the reason is noted for the next night', async () => {
    const { s, due, pfx } = await serving();
    usesPostgres(s, { status: `console.error('server.mjs https status: failed: ${AWAY}')` });
    const issued = readdirSync(join(s.l.ca, 'issued'));
    assert.equal(await s.cert(['renew-if-due'], { now: due }), 1);
    assert.ok(s.err.join('\n').includes(`the HTTPS settings cannot be read: server.mjs https status: failed: ${AWAY}`), s.err.join('\n'));
    assert.ok(readFileSync(join(s.l.ca, 'state.json'), 'utf8').includes(AWAY));
    assert.equal(await s.cert(['use']), 1);
    assert.match(s.err.at(-1)!, /^itemlogistics-cert: refused: the HTTPS settings cannot be read/);
    assert.deepEqual([stops(s), readdirSync(join(s.l.ca, 'issued')), readFileSync(file(s, 'https.pfx'))], [0, issued, pfx]);
    assertQuiet(s);
});

test('it goes away between the stop and the switch: the old certificate is back and the app runs', async () => {
    const { s, due, pfx } = await serving();
    usesPostgres(s, { 'use-local': `console.error('server.mjs https use-local: failed: ${AWAY}')` });
    assert.equal(await s.cert(['renew-if-due'], { now: due }), 1);
    assert.deepEqual([stops(s) > 0, s.active, readFileSync(file(s, 'https.pfx'))], [true, true, pfx]);
    assert.deepEqual(commands(s), ['status', 'status', 'use-local'], 'nothing was saved, so nothing is put back');
    assert.match(s.err.join('\n'), /use-local: server\.mjs https use-local: failed: PostgreSQL inventar on db\.example:5433 cannot be used.*The earlier certificate and settings are back/s);
    assertQuiet(s);
    // At the COMMIT, and it is certain that nothing was saved
    usesPostgres(s, { 'use-local': `console.log(line); console.log('{"event":"https-unchanged"}'); console.error('nothing was saved')` });
    assert.equal(await s.cert(['use']), 1);
    assert.deepEqual(commands(s), ['status', 'use-local']);
    assertQuiet(s);
});

test('whether the settings were saved is not known: those from before go back in any case, and their password is said nowhere', async () => {
    const { s, due, pfx } = await serving();
    for (const [breaks, said] of [[`console.log(line); console.error('could not be found out')`, /https use-local: could not be found out/], ['console.log(line)', /https use-local: exit code 1/],
        // As systemd ends it at the end of its time
        [`console.log(line); process.kill(process.pid, 'SIGKILL')`, /https use-local: ended by SIGKILL/]] as const) {
        s.err.length = 0;
        usesPostgres(s, { 'use-local': breaks });
        assert.equal(await s.cert(['renew-if-due'], { now: due }), 1);
        assert.match(s.err.join('\n'), said);
        const last = commands(s).at(-1)!;
        assert.ok(last.startsWith('restore ') && JSON.parse(last.slice(8))['https.cert.password'] === OLD_PASSWORD, last);
        assert.deepEqual([s.active, readFileSync(file(s, 'https.pfx'))], [true, pfx]);
        assertQuiet(s);
    }
});

test('the settings of before go back once the database is there again; when it stays away, the message names the password that may be missing', async () => {
    const { s, pfx } = await serving(), unknown = `console.log(line); console.error('could not be found out')`;
    const restores = (): number => commands(s).filter((c) => c.startsWith('restore ')).length;
    usesPostgres(s, { 'use-local': unknown, restore: `if (readFileSync(${JSON.stringify(file(s, 'asked'))}, 'utf8').split('restore ').length > 2) process.exit(0); console.error('${AWAY}')` });
    assert.equal(await s.cert(['use']), 1);
    assert.match(s.err.at(-1)!, /could not be found out\. The earlier certificate and settings are back and the app is healthy$/);
    assert.deepEqual([restores(), s.active, readFileSync(file(s, 'https.pfx'))], [2, true, pfx]);
    assertQuiet(s);
    usesPostgres(s, { 'use-local': unknown, restore: `console.error('${AWAY}')` });
    assert.equal(await s.cert(['use'], { healthTimeoutMs: 1 }), 1);
    assert.match(s.err.at(-1)!, /The way back did not finish: the settings were not put back \(PostgreSQL inventar on .* ECONNREFUSED\); the password of the earlier certificate may be missing in them now: then upload that certificate/);
    assert.deepEqual([restores() > 0, s.active], [true, true]);
    assertQuiet(s);
});

test('an address the tool does not find refuses before anything stops: in the unit itself, or in a line that cannot be read', async () => {
    const { s, pfx } = await serving();
    s.environment = `ITEMLOGISTICS_DATABASE=${ADDRESS}`;
    assert.equal(await s.cert(['use']), 1);
    assert.match(s.err.at(-1)!, /^itemlogistics-cert: refused: ITEMLOGISTICS_DATABASE is set in an Environment= line/);
    s.environment = '';
    writeFileSync(s.l.databaseFile, `ITEMLOGISTICS_DATABASE=${ADDRESS}\n${MARKER}\n`);
    assert.equal(await s.cert(['use']), 1);
    assert.match(s.err.at(-1)!, /^itemlogistics-cert: refused: .*database\.env: line 2 cannot be read/);
    assert.deepEqual([stops(s), readFileSync(file(s, 'https.pfx'))], [0, pfx]);
    assertQuiet(s);
});

test('a request from the browser: the same way, and a database that is away changes nothing', async () => {
    const s = await ready();
    usesPostgres(s, { status: `console.error('server.mjs https status: failed: ${AWAY}')` });
    const pfx = readFileSync(file(s, 'https.pfx'));
    const away = await ask(s, [[FULL, SHORT], [IP]]);
    assert.deepEqual([away.result, away.stopped, stops(s)], ['failed', false, 0], away.message!);
    assert.ok(away.message!.includes(AWAY));
    assert.deepEqual(readFileSync(file(s, 'https.pfx')), pfx);
    assertQuiet(s);
    usesPostgres(s);
    const good = await ask(s, [[FULL, SHORT], [IP]], { now: new Date(NOW.getTime() + 2 * DAY) });
    assert.deepEqual([good.result, good.stopped], ['changed', true], good.message!);
    assert.equal(commands(s).at(-1), 'use-local');
    assertQuiet(s);
});
