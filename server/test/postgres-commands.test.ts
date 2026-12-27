// The commands on the server with PostgreSQL (#50): notify, audit, migrate and https take the database that the environment names, root is
// refused, a file named beside an address is taken with a warning, and the certificate tool switches a certificate in. What the commands do
// with a SQLite file: notify-cli, audit-cli, https-cli and cert-*.test.ts. Run with tests/postgres/run.sh.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { auditCommand } from '../src/audit/cli.ts';
import { DATABASE, PASSWORD, placeText } from '../src/db/place.ts';
import { httpsCommand } from '../src/https-cli.ts';
import { migrateCommand } from '../src/migrate-cli.ts';
import { notifyCommand } from '../src/notify/cli.ts';
import { validity } from '../src/tls/x509.ts';
import { readPkcs12 } from '../src/tls/pkcs12-read.ts';
import { certServer, DAY } from './cert-helpers.ts';
import { MAIN } from './db-helpers.ts';
import { siteOn, switchTo, type Site } from './postgres-history.ts';
import { onPostgres } from './postgres-helpers.ts';

const MARKER = 'Geheim-4711', OLD_PASSWORD = 'pfx-word-0815';
type Env = Record<string, string | undefined>;
interface Said { readonly code: number; readonly out: string; readonly err: string }

/** The address of a site's database, as a person writes it into database.env. */
function addressOf({ place }: Site): string {
    assert.ok(place.kind === 'postgres');
    return `postgres:///${place.database}?host=${place.host}&user=${place.user}`;
}
/** Each command in this process, with an environment and an account of its own. */
function commands(env: Env, uid = 1000, place: 'env' | 'given' = 'env') {
    const call = async (work: (out: string[], err: string[], env: Env) => number | Promise<number>): Promise<Said> => {
        const out: string[] = [], err: string[] = [], given = { ...env, [PASSWORD]: MARKER };
        const code = await work(out, err, given);
        if (code === 0) assert.equal(given[PASSWORD], place === 'given' ? MARKER : undefined, 'it is taken out of the environment');
        const said = { code, out: out.join(''), err: err.join('') };
        assert.ok(!(said.out + said.err).includes(MARKER), 'the password is shown');
        return said;
    };
    return {
        notify: (...args: string[]) => call((out, err, e) => notifyCommand(args, { out: (t) => void out.push(t), err: (t) => void err.push(t), now: Date.now, uid: () => uid }, e)),
        audit: (...args: string[]) => call((out, err, e) => auditCommand(['check', ...args], { out: (t) => void out.push(t), err: (t) => void err.push(t), uid: () => uid }, e)),
        https: (args: string[], stdin = '') => call((out, err, e) => httpsCommand(args, { out: (t) => void out.push(t), err: (t) => void err.push(t), stdin: () => stdin, uid }, e)),
    };
}
/** A command as systemd starts it: main.ts in a process of its own. */
const started = (args: readonly string[], env: Record<string, string>): Promise<Said> => new Promise((done) => {
    execFile(process.execPath, [MAIN, ...args], { env: { PATH: process.env['PATH'] ?? '', ...env } }, (error, out, err) => done({ code: error === null ? 0 : Number(error.code), out, err }));
});
const httpsRows = (site: Site): Record<string, unknown> => Object.fromEntries(site.rows("SELECT Key, Value FROM AppSettings WHERE lower(Key) LIKE lower('https.%') ORDER BY Key").map((r) => [r['Key'], r['Value']]));
const set = (site: Site, values: Record<string, string>): void => {
    for (const [key, value] of Object.entries(values)) site.sql("INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, '2026-01-01 00:00:00')", key, value);
};

test('notify: the pause, the state and the way on, each in the history, also as systemd starts it', onPostgres, async (t) => {
    const site = siteOn(t, 'postgres'), env = { [DATABASE]: addressOf(site), ITEMLOGISTICS_DATA: site.folder }, { notify } = commands(env);
    await switchTo(site, true);
    const before = site.entries().length;
    assert.deepEqual((await Promise.all([notify('pause'), notify('pause')])).map(({ code, out }) => [code, JSON.parse(out)]), [[0, { paused: true, changed: true }], [0, { paused: true, changed: false }]]);
    const status = await notify('status');
    assert.deepEqual([status.code, status.err, JSON.parse(status.out)], [0, '', { paused: true, mark: 0, waiting: 0, targets: {}, oldestOpen: null }]);
    const real = await started(['notify', 'resume'], { [DATABASE]: addressOf(site), [PASSWORD]: MARKER, ITEMLOGISTICS_DATA: site.folder });
    assert.deepEqual([real.code, real.err, JSON.parse(real.out)], [0, '', { paused: false, changed: true }]);
    assert.deepEqual(site.entries().slice(before).map(({ action, user }) => [action, user]), [['NotificationsPaused', null], ['NotificationsResumed', null]]);
    assert.deepEqual(readdirSync(site.folder), [], 'no file is made');
    // Before the first start
    site.own('DROP TABLE "NotificationDeliveries"');
    const none = await notify('pause');
    assert.deepEqual([none.code, none.err.includes('no notification tables')], [1, true]);
});

test('https: use-local, status and restore change the settings there, and an old inventory.db in the folder is not looked at', onPostgres, async (t) => {
    const site = siteOn(t, 'postgres'), { https } = commands({ [DATABASE]: addressOf(site) }), data = ['--data', site.folder];
    await switchTo(site, true);
    writeFileSync(join(site.folder, 'inventory.db'), 'an old database');
    const before = { 'https.enabled': 'false', 'https.mode': 'letsencrypt', 'https.port': '9443', 'https.cert.password': OLD_PASSWORD };
    set(site, before);
    assert.deepEqual(JSON.parse((await https(['status', ...data])).out), { event: 'https-status', enabled: false, mode: 'letsencrypt', port: 9443 });
    const used = await https(['use-local', ...data, '--port', '8443']);
    assert.deepEqual([used.code, JSON.parse(used.out)], [0, { event: 'https-use-local', before, port: 8443 }], used.err);
    assert.deepEqual(httpsRows(site), { 'https.enabled': 'true', 'https.mode': 'manual', 'https.port': '8443' });
    const back = await https(['restore', ...data], JSON.stringify(before));
    assert.deepEqual([back.code, back.err], [0, '']);
    assert.deepEqual(httpsRows(site), before);
    assert.equal(await site.fault(), null);
    assert.ok(!JSON.stringify(site.history()).includes(OLD_PASSWORD));
    assert.deepEqual([readdirSync(site.folder), readFileSync(join(site.folder, 'inventory.db'), 'utf8')], [['inventory.db'], 'an old database']);
    site.own('DROP TABLE "AppSettings"');
    const none = await https(['status', ...data]);
    assert.deepEqual([none.code, none.err], [1, `server.mjs https status: refused: ${placeText(site.place)} has no AppSettings table: start the app once first, it sets up the database`]);
});

test('root is refused, but for a data folder of its own; a file beside an address is taken with a warning', onPostgres, async (t) => {
    const site = siteOn(t, 'postgres'), address = addressOf(site), root = commands({ [DATABASE]: address, ITEMLOGISTICS_DATA: site.folder }, 0), bare = commands({ [DATABASE]: address }, 0);
    const own = process.getuid?.() === 0 ? 0 : 2;
    // It only asks: as root in the CI the command runs
    for (const [run, code] of [[root.notify('status'), own], [root.audit(), own], [bare.notify('status'), 2], [bare.audit(), 2]] as const) {
        const said = await run;
        assert.equal(said.code, code, said.err);
        if (code === 2) assert.match(said.err, /^(notify|audit): runs as the service user, never as root \(sudo itemlogistics-server \.\.\.\)\n$/);
    }
    const https = await bare.https(['status', '--data', site.folder]);
    assert.deepEqual([https.code, https.err], [1, 'server.mjs https status: refused: runs as the app\'s service user, never as root (sudo itemlogistics-server https ...)']);
    const err: string[] = [];
    assert.equal(migrateCommand(['--check'], (text) => void err.push(text), { [DATABASE]: address }, 0), 2);
    assert.deepEqual(err, []);

    // The file is the one that is looked at, and somebody who meant the app hears of it
    const file = join(site.folder, 'copy.db'), env = { [DATABASE]: address, [PASSWORD]: MARKER, ITEMLOGISTICS_DATA: site.folder };
    const migrated = await started(['migrate', '--db', file], env);
    assert.equal(migrated.code, 0, migrated.err);
    const warned = migrated.out.trim().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>).filter((line) => line['event'] === 'other-database');
    assert.deepEqual(warned.map(({ level, db }) => [level, db]), [['warn', file]]);
    const me = commands(env, 1000, 'given'), note = `${file} is not the database of the app: ${DATABASE} names another one, which is used without --db\n`;
    const paused = await me.notify('pause', '--db', file), checked = await me.audit('--db', file);
    assert.deepEqual([paused.code, paused.err, checked.code, checked.err], [0, `notify: ${note}`, 0, `audit: ${note}`]);
    assert.equal(site.rows("SELECT Value FROM NodeState WHERE Key = 'notify.paused'").length, 0, 'the database of the app is as it was');
    for (const { out, err: said } of [migrated, paused, checked]) assert.ok(!(out + said).includes(address));
});

test('an address that is none, and a server that is away: the exit code of each command, and nothing in the old file', async (t) => {
    const folder = mkdtempSync(join(tmpdir(), 'il-commands-')), data = ['--data', folder];
    t.after(() => rmSync(folder, { recursive: true, force: true }));
    writeFileSync(join(folder, 'inventory.db'), 'an old database');
    const wrong = commands({ [DATABASE]: `mysql://a:${MARKER}@b/c` }), away = commands({ [DATABASE]: `postgres:///none?host=${folder}&user=nobody` });
    // https: 2 would tell the certificate tool that the release does not know the command
    for (const [run, code] of [[wrong.notify('status'), 2], [wrong.audit(), 2], [wrong.https(['status', ...data]), 1], [wrong.https(['use-local', ...data]), 1],
        [away.notify('status'), 1], [away.audit(), 1], [away.https(['status', ...data]), 1], [away.https(['use-local', ...data]), 1]] as const) {
        const said = await run;
        assert.deepEqual([said.out, said.code], ['', code], said.err);
        assert.match(said.err, /ITEMLOGISTICS_DATABASE must look like|PostgreSQL none on .* cannot be used/);
    }
    assert.deepEqual([readdirSync(folder), readFileSync(join(folder, 'inventory.db'), 'utf8')], [['inventory.db'], 'an old database']);
});

test('the line breaks or goes silent at the COMMIT of use-local: whoever reads its output knows what to put back', onPostgres, async (t) => {
    const site = siteOn(t, 'postgres'), { place } = site;
    assert.ok(place.kind === 'postgres');
    const run = async (how: string): Promise<{ readonly said: Said; readonly lines: unknown[]; readonly rows: Record<string, unknown> }> => {
        site.sql("DELETE FROM AppSettings WHERE lower(Key) LIKE lower('https.%')");
        set(site, { 'https.enabled': 'false', 'https.port': '9443' });
        const relay = new Worker(new URL('./postgres-relay.ts', import.meta.url), { workerData: join(place.host, `.s.PGSQL.${place.port}`) });
        t.after(() => relay.terminate());
        const [port] = await once(relay, 'message') as [number];
        // The relay is told on the connection that the command writes on
        const tell = `import { Postgres } from ${JSON.stringify(new URL('../src/db/postgres/client.ts', import.meta.url).href)};
const open = Postgres.prototype.open;
let first = true;
Postgres.prototype.open = function (options) { const db = open.call(this, options); if (first) { first = false; db.own("SELECT 'relay:COMMIT:${how}:'").run(); } return db; };
const { httpsCommand, processIo } = await import(${JSON.stringify(new URL('../src/https-cli.ts', import.meta.url).href)});
process.exit(httpsCommand(['use-local', '--data', '/tmp'], { ...processIo(), uid: 1000 }));`;
        const said = await new Promise<Said>((done) => {
            execFile(process.execPath, ['-e', tell], { env: { PATH: process.env['PATH'] ?? '', [DATABASE]: `postgres://${place.user}@127.0.0.1:${port}/${place.database}?tls=off` } },
                (error, out, err) => done({ code: error === null ? 0 : Number(error.code), out, err }));
        });
        return { said, lines: said.out.trim().split('\n').map((line) => JSON.parse(line) as unknown), rows: httpsRows(site) };
    };
    const gone = await run('down'), silent = await run('mute'), cut = await run('before');
    const line = { event: 'https-use-local', before: { 'https.enabled': 'false', 'https.mode': null, 'https.port': '9443', 'https.cert.password': null }, port: 9443 };
    const saved = { 'https.enabled': 'true', 'https.mode': 'manual', 'https.port': '9443' };
    // Nobody can be asked any more: the line stays the last one
    assert.match(gone.said.err, /use-local: failed: .*whether the change was saved could not be found out/);
    assert.deepEqual([gone.said.code, gone.lines], [1, [line]]);
    // No answer, and the line stays open: another connection is asked, long before systemd ends the unit
    assert.deepEqual([silent.said.code, silent.lines, silent.rows], [0, [line], saved], silent.said.err);
    // Certainly not saved
    assert.deepEqual([cut.said.code, cut.lines, cut.rows], [1, [line, { event: 'https-unchanged' }], { 'https.enabled': 'false', 'https.port': '9443' }], cut.said.err);
});

test('the certificate tool with the real command: use, the renewal, and a database that is gone', onPostgres, async (t) => {
    const site = siteOn(t, 'postgres'), dir = mkdtempSync(join(tmpdir(), 'il-commands-')), s = await certServer(dir, { database: false });
    t.after(async () => { await s.close(); rmSync(dir, { recursive: true, force: true }); });
    mkdirSync(dirname(s.l.databaseFile), { recursive: true });
    writeFileSync(s.l.databaseFile, `ITEMLOGISTICS_DATABASE=${addressOf(site)}\nITEMLOGISTICS_DATABASE_PASSWORD=${MARKER}\n`);
    // As root (a job of the CI) the stand-in for systemd-run would take an account that may not reach the socket
    writeFileSync(s.l.tool('systemd-run'), readFileSync(s.l.tool('systemd-run'), 'utf8').replace(/^.*setpriv.*\n/m, ''));
    writeFileSync(join(s.l.current, 'node/server.mjs'), `const { httpsCommand, processIo } = await import(${JSON.stringify(new URL('../src/https-cli.ts', import.meta.url).href)});
process.exit(httpsCommand(process.argv.slice(3), { ...processIo(), uid: 1000 }));\n`);
    set(site, { 'https.enabled': 'false', 'https.cert.password': OLD_PASSWORD });
    const pfx = (): Buffer => readFileSync(join(s.l.data, 'https.pfx'));
    for (const args of [['init', '--domain', 'lager.example'], ['issue', '--dns', 'inventar.lager.example'], ['use', '--port', String(s.httpsPort)]]) assert.equal(await s.cert(args), 0, s.err.join('\n'));
    assert.deepEqual(httpsRows(site), { 'https.enabled': 'true', 'https.mode': 'manual', 'https.port': String(s.httpsPort) });
    const first = pfx(), end = (bytes: Buffer): number => validity(readPkcs12(bytes, '', { withKey: false }).certs[0]!.der).notAfter.getTime();
    assert.equal(await s.cert(['renew-if-due'], { now: new Date(end(first) - 59 * DAY) }), 0, s.err.join('\n'));
    const second = pfx();
    assert.notDeepEqual(second, first);

    site.own('ALTER TABLE "AppSettings" RENAME TO "Gone"');
    const stops = s.calls.filter((c) => c.startsWith('stop')).length;
    assert.equal(await s.cert(['renew-if-due'], { now: new Date(end(second) - 59 * DAY) }), 1);
    assert.match(s.err.join('\n'), /the HTTPS settings cannot be read: .*has no AppSettings table/);
    writeFileSync(s.l.databaseFile, `ITEMLOGISTICS_DATABASE=postgres:///none?host=${s.l.data}&user=nobody\nITEMLOGISTICS_DATABASE_PASSWORD=${MARKER}\n`);
    assert.equal(await s.cert(['renew-if-due'], { now: new Date(end(second) - 59 * DAY) }), 1);
    assert.match(s.err.join('\n'), /the HTTPS settings cannot be read: .*PostgreSQL none on .* cannot be used/);
    assert.deepEqual([pfx(), s.calls.filter((c) => c.startsWith('stop')).length], [second, stops]);
    const all = [...s.out, ...s.err, readFileSync(join(s.root, 'systemd-run-args'), 'utf8'), readFileSync(s.l.statusFile, 'utf8'), readFileSync(join(s.l.ca, 'state.json'), 'utf8')].join('\n');
    for (const word of [MARKER, OLD_PASSWORD]) assert.ok(!all.includes(word), word);
});
