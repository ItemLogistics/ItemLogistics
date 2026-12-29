// The events of the audit history (src/audit/events.ts, #236): what changes no recorded row but belongs to the proof, each through
// its real route. With the module on every one has its entry, with the module off none. Failed sign-ins and the start of another
// version are in test/audit-events-signin.test.ts, a certificate from Let's Encrypt in test/acme-service.test.ts.
// Runs on both databases: the command with --db is about a file
import assert from 'node:assert/strict';
import { lstatSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { checkHistory } from '../src/audit/check.ts';
import { event, recordEvent } from '../src/audit/events.ts';
import { SERVER } from '../src/audit/who.ts';
import { NO_HOST } from '../src/modules/settings/index.ts';
import { MODULES } from '../src/modules/registry.ts';
import { STORED_TEXTS } from '../src/modules/texts/stored.ts';
import { notifyCommand } from '../src/notify/cli.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { sessionId } from '../src/signin/rules.ts';
import { createSessionStore, isBusy } from '../src/signin/store.ts';
import { pkcs12 } from '../src/tls/pkcs12.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { accessTo, commandFor, folderOf, onlySqlite, openDb, POSTGRES, type At } from './any-db.ts';
import { beginHistory, tempFolder } from './db-helpers.ts';
import { addEndpoint, ntfyOn, receiver, SECOND } from './notify-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { addSession, holdLock, NOW, signinDb } from './signin-helpers.ts';
import { smtpOn, smtpServer } from './smtp-helpers.ts';
import { addItem, justSent, longer, rows, setting, sql } from './step7-helpers.ts';
import { issue, makeCa } from './tls-helpers.ts';

const KEY = 'events-test-'.padEnd(43, 'k'), TOKEN = 't'.repeat(43), PASSWORD = 'a long password';
const ALEX = Buffer.from(JSON.stringify({ id: 1, username: 'alex', account: '1-1' })).toString('base64url');
type Data = { name: string | null; values?: Record<string, unknown>; hidden?: Record<string, string>; rows: unknown[] };

/** The entries of events after the first, which says that the history began: [action, user, origin, thing, its Id, its name, the values, what is hidden]. */
const events = (file: At): unknown[][] => rows(file, 'SELECT e.*, v.Data FROM AuditEntries AS e INNER JOIN AuditValues AS v ON v.EntryId = e.Id WHERE e.Action <> \'HistoryStarted\' ORDER BY e.Id')
    .map((row) => ({ row, data: JSON.parse(String(row['Data'])) as Data })).filter(({ data }) => data.values !== undefined)
    .map(({ row, data }) => [row['Action'], row['Username'], row['Origin'], row['EntityType'], row['EntityId'], data.name, data.values, ...(data.hidden === undefined ? [] : [data.hidden])]);

interface Ask { json?: unknown; form?: Record<string, string> | FormData; method?: string; nobody?: boolean; app?: ReturnType<typeof createApp> }

function setUp(t: TestContext, on = true) {
    const file = signinDb(t), db = longer(accessTo(file)), lines: string[] = [], work: Promise<void>[] = [];
    for (const { key } of MODULES) setting(file, `module.${key}.enabled`, String(on || key !== 'audit'));
    if (on) beginHistory(file);
    sql(file, 'UPDATE Users SET PasswordHash = ?', `h:${PASSWORD}`);
    const log = (level: string, msg: string, fields = {}): void => void lines.push(JSON.stringify([level, msg, fields]));
    const make = (access = db) => createApp(KEY, texts, log, {
        assets, db: access, sessions: createSessionStore(file, { now: () => NOW }), now: () => NOW, host: { app: { ...NO_HOST.app, supervised: true } },
        notify: { place: file, second: SECOND, outbound: 'loopback', now: () => NOW, log },
        signin: { hash: async (password) => `h:${password}`, verify: async (stored, password) => stored === `h:${password}`, dummy: async () => false, own: () => true, later: (job) => void work.push(job()) },
    });
    const app = make();
    const ask = async (path: string, o: Ask = {}): Promise<Response> => {
        const body = o.json !== undefined ? JSON.stringify(o.json) : o.form instanceof FormData ? o.form : o.form === undefined ? undefined : new URLSearchParams(o.form).toString();
        return await (o.app ?? app).request(`http://node${path}`, {
            method: o.method ?? (body === undefined ? 'GET' : 'POST'), ...(body === undefined ? {} : { body }),
            headers: {
                [KEY_HEADER]: KEY, [CULTURE_HEADER]: 'en', ...justSent(), [SHELL_HEADER]: encodeShell({ ...shell({ user: o.nobody === true ? null : {}, path, returnUrl: '%2F' }), client: '127.0.0.1', host: 'localhost:5050' }),
                ...(body instanceof FormData || body === undefined ? {} : { 'Content-Type': o.json !== undefined ? 'application/json' : 'application/x-www-form-urlencoded' }),
                ...(o.nobody === true ? {} : { [USER_HEADER]: ALEX, [ROLES_HEADER]: 'Admin', Cookie: `inv_session=${TOKEN}` }),
            },
        });
    };
    /** Sends it and says what came into the history. */
    const told = async (path: string, status: number, o: Ask = {}): Promise<unknown[][]> => {
        const before = events(file).length, res = await ask(path, o);
        assert.equal(res.status, status, `${path}: ${await res.clone().text()}`);
        await res.arrayBuffer();
        await Promise.all(work);
        return events(file).slice(before);
    };
    return { file, db, lines, log, make, ask, told };
}
const upload = (name: string, content: string | Uint8Array<ArrayBuffer>, more: Record<string, string> = {}, field = 'csvFile'): FormData => {
    const form = new FormData();
    for (const [key, value] of Object.entries(more)) form.set(key, value);
    form.set(field, new File([content], name));
    return form;
};
const check = (file: At) => accessTo(file).readPaged((db) => checkHistory(db, null));

const ca = makeCa(), leaf = issue(ca);
const pfx = Uint8Array.from(pkcs12({ key: leaf.key, cert: leaf.cert, chain: [ca.cert], password: 'x' }));

/** Every event that a request or a command makes, without the backup in the browser with PostgreSQL, which has none; what each says, in the order they are made. */
async function all(t: TestContext, on: boolean) {
    const s = setUp(t, on), { file, told } = s;
    const said: Record<string, unknown[][]> = {};
    const step = async (name: string, path: string, status: number, o: Ask = {}): Promise<void> => void (said[name] = await told(path, status, o));
    const drill = addItem(file, 'Drill', { quantity: 5, type: 1 });
    sql(file, `INSERT INTO Clients (Id, Number, FirstName, LastName, CreatedAt, UpdatedAt) VALUES (7, 'K-7', 'Vera', 'Geheim', '2026-01-01 00:00:00', '2026-01-01 00:00:00')`);
    sql(file, `INSERT INTO CheckoutRecords (InventoryItemId, CheckedOutBy, Quantity, CheckedOutAt, ClientId, IsLost) VALUES (?, 'Vera Geheim', 2, '2026-12-14 08:00:00', 7, 0)`, drill);
    sql(file, 'UPDATE InventoryItems SET CheckedOutCount = 2 WHERE Id = ?', drill);

    await step('items', '/api/inventory/import', 200, { form: upload('stock.csv', 'Type,Name,Quantity\nConsumable,Glue,3\nConsumable,Tape,2\nConsumable,,1\n') });
    await step('no items', '/api/inventory/import', 200, { form: upload('none.csv', 'Type,Name,Quantity\nConsumable,,1\n') });
    await step('clients', '/Clients?handler=ImportCsv', 302, { form: upload('clients.csv', 'Name\nAnna\nVera Geheim\n') });
    for (const module of ['lookup', 'sds']) {
        sql(file, `INSERT INTO LookupCache (Service, Query, Version, Outcome, FetchedAt, ExpiresAt) VALUES ('x', 'y', 1, 'miss', '2026-12-15 12:00:00', '2027-12-15 12:00:00')`);
        await step(module, `/api/${module}/cache/clear`, 200, { json: {} });
    }
    await step('inventory', '/Reports?handler=ExportCsv', 200);
    await step('checkouts', '/Reports?handler=ExportCheckoutsCsv&show=All&client=7&q=Geheim&from=2026-12-01', 200);
    await step('overdue', '/Reports?handler=ExportCheckoutsCsv&overdue=true', 200);
    await step('jobs', '/Reports?handler=ExportJobsCsv&job=Geheim-1&item=Geheim&client=Geheim', 200);
    await step('lost', '/Reports?handler=ExportLostCsv', 200);
    await step('written off', '/Reports?handler=ExportLostCsv&show=writtenoff&to=2026-12-31', 200);
    await step('serial numbers', '/Reports?handler=ExportPiecesCsv&numbered=true&q=Geheim', 200);
    await step('no software', '/Reports?handler=ExportSoftwareCsv', 404);
    sql(file, `INSERT INTO SoftwareEntries (Name, Seats, LicenceKey, CreatedAt, UpdatedAt) VALUES ('Adobe', 5, 'Geheim', '2026-01-01 00:00:00', '2026-01-01 00:00:00')`);
    await step('software', '/Reports?handler=ExportSoftwareCsv&kind=licence&show=free&q=Geheim', 200);
    await step('all software', '/Reports?handler=ExportSoftwareCsv', 200);
    await step('history', '/Reports?handler=ExportAuditCsv&kind=data&from=2026-12-01', on ? 200 : 404);
    await step('client', '/api/clients/7/history.csv?show=Out', 200);
    if (on) await step('HEAD history', '/Reports?handler=ExportAuditCsv', 200, { method: 'HEAD' });
    for (const path of ['/Reports?handler=ExportCsv', '/api/clients/7/history.csv', ...(POSTGRES ? [] : ['/Settings?handler=DownloadBackup'])]) await step(`HEAD ${path}`, path, 200, { method: 'HEAD' });
    await step('pages', '/Reports', 200);
    if (!POSTGRES) await step('backup', '/Settings?handler=DownloadBackup', 200);
    await step('certificate', '/Settings?handler=SaveHttps', 302, { form: upload('my.pfx', pfx, { httpsEnabled: 'true', httpsPort: '8443', httpsCertPassword: 'x' }, 'certFile') });
    await step('no new certificate', '/Settings?handler=SaveHttps', 302, { form: { httpsEnabled: 'true', httpsPort: '8444' } });
    await step('no certificate', '/Settings?handler=ClearHttpsCert', 302, { form: {} });
    await step('none to remove', '/Settings?handler=ClearHttpsCert', 302, { form: {} });

    const hook = await receiver(t), mailer = await smtpServer(t);
    ntfyOn(file, hook.base);
    const id = addEndpoint(file, `${hook.base}/secret-path`);
    smtpOn(file, { port: String(mailer.port) });
    await step('ntfy', '/api/ntfy/test', 200, { json: {} });
    await step('webhook', `/api/webhooks/${id}/test`, 200, { json: {} });
    await step('mail', '/api/mail/test', 200, { json: { to: 'vera@example.test' } });
    sql(file, "UPDATE Users SET Email = 'alex@example.test' WHERE Id = 1");
    await step('forgot', '/Auth/ForgotPassword', 200, { form: { 'Input.UsernameOrEmail': 'alex@example.test' }, nobody: true });
    await step('forgot by nobody', '/Auth/ForgotPassword', 200, { form: { 'Input.UsernameOrEmail': 'geheim' }, nobody: true });

    const kill = t.mock.method(process, 'kill', () => true);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    await step('restart', '/api/admin/restart', 200, { json: {} });
    t.mock.timers.tick(800);
    t.mock.timers.reset();
    assert.equal(kill.mock.callCount(), 1);
    kill.mock.restore();

    await step('sign-in', '/Auth/Login', 200, { form: { username: 'alex', password: PASSWORD }, nobody: true });
    addSession(file, { Id: sessionId(TOKEN), UserId: 1 });
    await step('sign-out', '/Auth/Logout', 302, { form: {} });
    await step('signed out before', '/Auth/Logout', 302, { form: {} });
    const which = commandFor(file);
    for (const command of ['pause', 'pause', 'resume']) {
        const before = events(file).length;
        assert.equal(notifyCommand([command, ...which.args], { out: () => {}, err: (text) => assert.fail(text), now: () => NOW, uid: () => 1000 }, which.env), 0);
        said[`${command}${said[command] === undefined ? '' : ' again'}`] = events(file).slice(before);
    }
    return { ...s, said, id };
}

test('each event says who, from where and what, and nothing of a person, an address or a secret', async (t) => {
    const { file, said, id, lines } = await all(t, true);
    const one = (action: string, values: object, ...hidden: object[]): unknown[][] => [[action, 'alex', 'page', null, null, null, values, ...hidden]];
    const server = (action: string, values: object): unknown[][] => [[action, 'alex', 'page', 'Server', null, null, values]];
    const names = ['inventar', 'inventar.example.lan', '192.168.1.10', 'FD00:0:0:0:0:0:0:10'], until = leaf.notAfter;
    const until0 = (said['certificate']![0]![6] as { until: string }).until;
    assert.ok(Math.abs(Date.parse(until0) - until.getTime()) < 1_000);
    assert.deepEqual(said, {
        items: one('ItemsImported', { file: 'stock.csv', saved: 2, refused: 1 }), 'no items': [],
        clients: one('ClientsImported', { file: 'clients.csv', saved: 1, refused: 1 }),
        lookup: one('LookupCacheCleared', { removed: 1 }), sds: one('LookupCacheCleared', { removed: 1 }),
        inventory: one('Exported', { list: 'inventory', rows: 3 }),
        // The text somebody searched for can be a client's name: only that there was one
        checkouts: one('Exported', { list: 'checkouts', show: 'All', clientId: 7, from: '2026-12-01', rows: 1 }, { text: 'set' }),
        overdue: one('Exported', { list: 'checkouts', show: 'Out', onlyOverdue: 'yes', rows: 0 }),
        jobs: one('Exported', { list: 'jobs', show: 'All', rows: 0 }, { jobNumber: 'set', item: 'set', client: 'set' }),
        lost: one('Exported', { list: 'lost', rows: 0 }), 'written off': one('Exported', { list: 'written-off', to: '2026-12-31', rows: 0 }),
        'serial numbers': one('Exported', { list: 'serial-numbers', onlyNumbered: 'yes', rows: 0 }, { text: 'set' }),
        'no software': [], software: one('Exported', { list: 'software', kind: 'licence', show: 'free', rows: 0 }, { text: 'set' }), 'all software': one('Exported', { list: 'software', show: 'current', rows: 1 }),
        client: [['Exported', 'alex', 'page', 'Client', 7, 'K-7', { list: 'client', show: 'Out', rows: 1 }]],
        // A line for each value of the nine exports before it, and two for the beginning
        history: one('Exported', { list: 'audit', from: '2026-12-01', kind: 'data', rows: 35 }), 'HEAD history': [],
        'HEAD /Reports?handler=ExportCsv': [], 'HEAD /api/clients/7/history.csv': [], pages: [],
        ...(POSTGRES ? {} : { 'HEAD /Settings?handler=DownloadBackup': [], backup: one('BackupDownloaded', {}) }),
        certificate: server('CertificateChanged', { change: 'saved', names, until: until0 }), 'no new certificate': [],
        'no certificate': server('CertificateChanged', { change: 'removed', names, until: until0 }), 'none to remove': [],
        ntfy: one('TestSent', { channel: 'ntfy', status: 200 }),
        webhook: [['TestSent', 'alex', 'page', 'WebhookEndpoint', id, null, { channel: 'webhook', status: 200 }]], mail: one('TestSent', { channel: 'mail' }),
        forgot: [['PasswordResetRequested', null, 'page', 'User', 1, 'alex', {}]], 'forgot by nobody': [],
        restart: server('RestartRequested', {}),
        'sign-in': one('Login', {}), 'sign-out': one('SignedOut', {}), 'signed out before': [],
        pause: [['NotificationsPaused', null, 'cli', null, null, null, {}]], 'pause again': [], resume: [['NotificationsResumed', null, 'cli', null, null, null, {}]],
    });
    const used = new Set(Object.values(said).flat().map(([action]) => String(action)));
    assert.deepEqual([...used].filter((action) => !STORED_TEXTS.includes(action)), [], 'each has a German name');
    assert.equal((await check(file)).fault, null);
    // An import and its event are one change, the event at its end
    const batch = rows(file, "SELECT Batch, max(Id) AS Last, count(*) AS n FROM AuditEntries WHERE Batch = (SELECT Batch FROM AuditEntries WHERE Action = 'ItemsImported') GROUP BY Batch")[0]!;
    assert.deepEqual([batch['n'], rows(file, 'SELECT Action FROM AuditEntries WHERE Id = ?', Number(batch['Last']))[0]!['Action']], [3, 'ItemsImported']);
    const history = JSON.stringify([rows(file, 'SELECT Data FROM AuditValues WHERE EntryId IN (SELECT Id FROM AuditEntries WHERE Action NOT IN (\'Created\', \'Updated\'))')]);
    assert.doesNotMatch(history, /Geheim|secret-path|example\.test|BEGIN/i);
    assert.equal(lines.some((line) => line.includes('audit-event')), false);
});

test('with the module off none of them writes to the history, and each answers as before', async (t) => {
    const { file, said } = await all(t, false);
    assert.deepEqual(Object.values(said).flat(), []);
    assert.deepEqual(rows(file, 'SELECT * FROM AuditEntries'), []);
});

test('the entry of a backup is in the backup', onlySqlite('the backup in the browser is one of a SQLite file'), async (t) => {
    const { ask } = setUp(t);
    const path = `${tempFolder(t)}/copy.db`;
    writeFileSync(path, Buffer.from(await (await ask('/Settings?handler=DownloadBackup')).arrayBuffer()));
    assert.deepEqual(events(path).map(([action, user]) => [action, user]), [['BackupDownloaded', 'alex']]);
    assert.equal((await check(path)).fault, null);
});

test('nothing leaves without its entry: while the database is locked a file is a 503. With the module off it is sent', async (t) => {
    const { file, make, ask, db } = setUp(t);
    const app = make({ ...db, write: (who, body, o) => accessTo(file).write(who, body, { ...o, deadlineMs: 50 }) });
    sql(file, "INSERT INTO SoftwareEntries (Name, CreatedAt, UpdatedAt) VALUES ('Debian', '2026-01-01 00:00:00', '2026-01-01 00:00:00')");
    const paths = ['/Reports?handler=ExportCsv', '/Reports?handler=ExportCheckoutsCsv', '/Reports?handler=ExportJobsCsv', '/Reports?handler=ExportLostCsv', '/Reports?handler=ExportPiecesCsv', '/Reports?handler=ExportSoftwareCsv', '/api/clients/7/history.csv', '/Reports?handler=ExportAuditCsv'];
    const statuses = async (): Promise<number[]> => {
        const lock = await holdLock(file);
        try {
            const found: number[] = [];
            for (const path of [...paths, '/Settings?handler=DownloadBackup']) {
                const res = await ask(path, { app });
                assert.equal(res.headers.has('content-disposition'), res.status === 200, path);
                await res.arrayBuffer();
                found.push(res.status);
            }
            return found;
        } finally {
            await lock.release();
        }
    };
    // With PostgreSQL there is no backup in the browser: the page says so, and nothing leaves
    assert.deepEqual(await statuses(), [503, 503, 503, 503, 503, 503, 503, 503, POSTGRES ? 302 : 503]);
    assert.deepEqual(events(file), []);
    setting(file, 'module.audit.enabled', 'false');
    assert.deepEqual((await statuses()).slice(0, 8), [200, 200, 200, 200, 200, 200, 200, 404], 'and there is no file of the history');
});

test('a restart and a sign-out go on without their entry, with a warning', async (t) => {
    const { file, make, ask, db, lines } = setUp(t);
    const waits: (number | undefined)[] = [];
    const app = make({ ...db, write: async (_who, _body, o) => { waits.push(o?.deadlineMs); throw Object.assign(new Error('database is locked'), { errcode: 5 }); } });
    const kill = t.mock.method(process, 'kill', () => true);
    t.mock.timers.enable({ apis: ['setTimeout'] });
    assert.equal((await ask('/api/admin/restart', { json: {}, app })).status, 200);
    t.mock.timers.tick(800);
    assert.equal(kill.mock.callCount(), 1);
    t.mock.timers.reset();
    addSession(file, { Id: sessionId(TOKEN), UserId: 1 });
    assert.equal((await ask('/Auth/Logout', { form: {}, app })).status, 302);
    assert.notEqual(rows(file, 'SELECT EndedAt FROM Sessions')[0]!['EndedAt'], null);
    assert.deepEqual(lines.filter((line) => line.includes('audit-event')).map((line) => (JSON.parse(line) as [string, string, { action: string }])[2].action), ['RestartRequested', 'SignedOut']);
    assert.deepEqual(waits, [2_000, 2_000], 'two seconds at most');
    assert.deepEqual(events(file), []);
});

test('a test message that got through is answered while the database is locked, with a warning', async (t) => {
    const { file, ask, lines } = setUp(t);
    const hook = await receiver(t), mailer = await smtpServer(t);
    ntfyOn(file, hook.base);
    smtpOn(file, { port: String(mailer.port) });
    const id = addEndpoint(file, hook.base);
    const lock = await holdLock(file);
    // Each waits 2 s for its entry; the 12 s of any other write would be too long
    const began = performance.now();
    const answers = await Promise.all((['/api/ntfy/test', `/api/webhooks/${id}/test`, '/api/mail/test'] as const).map(async (path) => {
        const { ok } = await (await ask(path, { json: { to: 'vera@example.test' } })).json() as { ok: boolean };
        return [ok, performance.now() - began] as const;
    }));
    await lock.release();
    assert.deepEqual(answers.map(([ok]) => ok), [true, true, true]);
    assert.ok(answers.every(([, took]) => took < 11_000), JSON.stringify(answers));
    assert.equal(lines.filter((line) => line.includes('audit-event') && line.includes('TestSent')).length, 3);
    assert.deepEqual(events(file), []);
});

test('a certificate file that cannot be read is removed all the same, with an entry only while the module is on', async (t) => {
    for (const on of [true, false]) {
        const { file, told } = setUp(t, on), path = join(folderOf(file), 'https.pfx');
        setting(file, 'https.enabled', 'true');
        // Nobody can read a folder as a file, root in a container neither; removing it is refused, so a link to it stands there
        mkdirSync(join(folderOf(file), 'folder'));
        symlinkSync('folder', path);
        assert.deepEqual(await told('/Settings?handler=ClearHttpsCert', 302, { form: {} }),
            on ? [['CertificateChanged', 'alex', 'page', 'Server', null, null, { change: 'removed', names: [], until: null }]] : []);
        assert.equal(lstatSync(path, { throwIfNoEntry: false }), undefined);
        assert.equal(rows(file, "SELECT Value FROM AppSettings WHERE Key = 'https.enabled'")[0]!['Value'], 'false');
    }
});

test('the values of an export of a client go with the client', async (t) => {
    const { file, ask, told } = setUp(t);
    const { id } = await (await ask('/api/clients', { json: { firstName: 'Vera', lastName: 'Geheim', number: 'K-9' } })).json() as { id: number };
    assert.equal((await told(`/api/clients/${id}/history.csv`, 200))[0]![5], 'K-9');
    assert.ok((await ask(`/api/clients/${id}`, { method: 'DELETE' })).ok);
    assert.deepEqual(events(file), []);
    assert.equal(rows(file, "SELECT * FROM AuditEntries WHERE Action = 'Exported'").length, 1, 'that there was one stays');
    assert.equal((await check(file)).fault, null);
});

test('an event is recorded only inside a write, and with it or not at all', async (t) => {
    const { file, db } = setUp(t);
    const own = openDb(file);
    assert.throws(() => recordEvent(own, { action: 'Exported' }), /only recorded inside a write/);
    own.close();
    await assert.rejects(db.write(SERVER, (d) => {
        recordEvent(d, { action: 'Exported' });
        throw new Error('no');
    }), /^Error: no$/);
    assert.deepEqual(events(file), []);
    // A long value is cut like every other one
    assert.equal(await event(db, SERVER, { action: 'ItemsImported', values: { file: 'x'.repeat(9_000) } }), true);
    assert.equal((events(file)[0]![6] as { file: { length: number } }).file.length, 9_000);
    const lock = await holdLock(file);
    await assert.rejects(event(accessTo(file), SERVER, { action: 'Exported' }, { deadlineMs: 20 }), isBusy);
    await lock.release();
});
