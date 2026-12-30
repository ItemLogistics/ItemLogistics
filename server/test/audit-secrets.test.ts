// No secret gets into the audit history (#236), nor its hash: every secret setting of the manifests, every secret column of
// src/audit/tables.ts and those that belong to no module are written through their real routes with a marker, changed and removed
// again, and neither the history nor the server log holds any of them. Every one of these requests comes twice: the first time the
// database refuses the entry, so that each route also logs an error while it holds the marker. A new secret without a route
// here fails. Then which settings are shown with their value (src/audit/setting-values.ts).
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { LOCAL_KEY_FILE, LOCAL_KEY_HEADER } from '../src/accounts/local-key.ts';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { checkHistory } from '../src/audit/check.ts';
import { shownAs } from '../src/audit/setting-values.ts';
import { TABLES } from '../src/audit/tables.ts';
import { SERVER } from '../src/audit/who.ts';
import { apiDate } from '../src/lib/answers.ts';
import type { Setting } from '../src/modules/manifest.ts';
import { MODULES } from '../src/modules/registry.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { issueToken } from '../src/signin/reset-tokens.ts';
import { sessionId } from '../src/signin/rules.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { pkcs12 } from '../src/tls/pkcs12.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { accessTo, execute, failing, folderOf } from './any-db.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { addSession, NOW, signinDb } from './signin-helpers.ts';
import { justSent, longer, rows, setting, sql } from './step7-helpers.ts';
import { issue, makeCa } from './tls-helpers.ts';

const KEY = 'secrets-test-'.padEnd(43, 'k'), LOCAL = '0123456789ABCDEF'.repeat(4);
const manifestSettings = MODULES.flatMap(({ form = {}, own = {} }) => [...Object.values<Setting>(form), ...Object.values<Setting>(own)]);
const secretColumns = Object.entries(TABLES).flatMap(([table, listed]) => ('columns' in listed
    ? Object.keys(listed.columns).filter((column) => listed.columns[column] === 'secret').map((column) => `${table}.${column}`) : []));
const FAILED = 'the write failed';
/** Those of the app itself, which no manifest names; the topic counts as one, as whoever knows it can read along. */
const OWN = ['https.cert.password', 'ntfy.token', 'ntfy.topic'];

function setUp(t: TestContext) {
    const file = signinDb(t), db = longer(accessTo(file)), lines: string[] = [];
    for (const key of ['audit', ...MODULES.map((module) => module.key)]) setting(file, `module.${key}.enabled`, 'true');
    writeFileSync(join(folderOf(file), LOCAL_KEY_FILE), LOCAL);
    const log = (level: string, msg: string, fields = {}): void => void lines.push(JSON.stringify([level, msg, fields]));
    const sessions = createSessionStore(file, { now: () => NOW });
    const app = createApp(KEY, texts, log, {
        assets, db, sessions, now: () => NOW, notify: { place: file, second: 1_000, outbound: 'loopback', now: () => NOW, log },
        signin: { hash: async (password) => `h:${password}`, verify: async (stored, password) => stored === `h:${password}`, dummy: async () => false },
    });
    const once = async (path: string, body: Record<string, unknown> | FormData, o: { json?: boolean; user?: boolean } = {}): Promise<Response> => {
        const token = randomBytes(32).toString('base64url');
        addSession(file, { Id: sessionId(token), UserId: 1, Stamp: String(rows(file, 'SELECT SecurityStamp FROM Users WHERE Id = 1')[0]!['SecurityStamp']) });
        const type = body instanceof FormData ? {} : { 'Content-Type': o.json === true ? 'application/json' : 'application/x-www-form-urlencoded' };
        const alex = Buffer.from(JSON.stringify({ id: 1, username: 'alex', account: '1-1' })).toString('base64url');
        return await app.request(`http://node${path}`, {
            method: 'POST', body: body instanceof FormData ? body : o.json === true ? JSON.stringify(body) : new URLSearchParams(body as Record<string, string>).toString(),
            headers: {
                [KEY_HEADER]: KEY, [CULTURE_HEADER]: 'en', [LOCAL_KEY_HEADER]: LOCAL, ...justSent(), ...type,
                [SHELL_HEADER]: encodeShell({ ...shell({ path, returnUrl: '%2F' }), client: '127.0.0.1' }), ...(o.user === false ? {} : { [USER_HEADER]: alex, [ROLES_HEADER]: 'Admin', Cookie: `inv_session=${token}` }),
            },
        });
    };
    const send: typeof once = async (...request) => {
        const [path] = request, before = lines.length;
        const mended = failing(file, 'AFTER INSERT', 'AuditEntries', FAILED);
        const failed = await once(...request);
        mended();
        assert.equal(failed.status, 500, `${path}: a write that fails`);
        assert.ok(lines.slice(before).some((line) => line.includes(FAILED)), `${path}: logged`);
        const res = await once(...request);
        assert.ok(res.status === 200 || res.status === 302, `${path}: ${res.status}`);
        assert.doesNotMatch(res.headers.get('location') ?? '', /[?&]error=/, path);
        return res;
    };
    const read = async (path: string): Promise<string> => {
        const state = shell({ path, returnUrl: '%2FReports' });
        const res = await app.request(`http://node${path}`, { headers: { [KEY_HEADER]: KEY, [CULTURE_HEADER]: 'en', [ROLES_HEADER]: 'Admin', [SHELL_HEADER]: encodeShell(state) } });
        assert.equal(res.status, 200, path);
        return await res.text();
    };
    return { file, db, lines, send, read, json: async (path: string, body: Record<string, unknown> = {}) => await (await send(path, body, { json: true })).json() as Record<string, unknown> };
}
type App = ReturnType<typeof setUp>;

const ca = makeCa(), leaf = issue(ca);
/** Saves a certificate file with this password; https.cert.password is stored with it. */
const certificate = async ({ send }: App, password: string): Promise<void> => {
    const form = new FormData();
    for (const [name, value] of Object.entries({ httpsEnabled: 'true', httpsPort: '8443', httpsDomain: 'a.example', httpsCertPassword: password })) form.set(name, value);
    form.set('certFile', new File([Uint8Array.from(pkcs12({ key: leaf.key, cert: leaf.cert, chain: [ca.cert], password }))], 'my.pfx'));
    await send('/Settings?handler=SaveHttps', form);
};
const mail = (password: string) => ({ host: 'mail.example.test', port: 587, security: 'starttls', user: 'store', password, fromAddress: 'store@example.test', fromName: 'Store' });
const ntfy = (token: string, topic: string, server = 'https://ntfy.example.test') => ({ ntfyServer: server, ntfyTopic: topic, ntfyToken: token, ntfyOnLost: 'true' });
const storedSetting = ({ file }: App, key: string) => String(rows(file, 'SELECT Value FROM AppSettings WHERE Key = ?', key)[0]?.['Value']);
const column = ({ file }: App, name: string): string[] => {
    const [table, field] = name.split('.');
    return rows(file, `SELECT ${field} AS v FROM ${table}`).map((row) => String(row['v']));
};

/** PostgreSQL gives the Id of a write that failed to nobody else, so the first key is not always 1. */
const firstKey = ({ file }: App): string => String(rows(file, 'SELECT min(Id) AS "Id" FROM ApiKeys')[0]!['Id']);

const order = (name: string, field: (marker: string) => { forName?: string; wanted?: string }): { write(app: App, marker: string): Promise<unknown>; stored(app: App): string[] } => ({
    write: async ({ json }, marker) => {
        const input = (at: string) => ({ requestId: `${marker}${name}${at}`, forName: 'Bea', reviewOn: '2027-01-20', ...field(`${marker}${at}`) });
        await json(`/api/orders/${String((await json('/api/orders', input('new')))['id'])}`, input('edit'));
    },
    stored: (app) => column(app, `PreparedOrders.${name}`).filter((value) => value.startsWith('mArK3r')),
});

const service = (name: string, field: string): { write(app: App, marker: string): Promise<unknown>; stored(app: App): string[]; remove(app: App): Promise<unknown> } => ({
    write: async ({ file, json }, marker) => {
        sql(file, "INSERT INTO Clients (Id, FirstName, CreatedAt, UpdatedAt) SELECT 77, 'Bea', '2026-01-01', '2026-01-01' WHERE NOT EXISTS (SELECT 1 FROM Clients WHERE Id = 77)");
        const input = (at: string) => ({ name: 'Maintenance', [field]: `${marker}${at}` }), added = await json('/api/services/add', { clientId: 77, ...input('new') });
        await json('/api/services/change', { id: added['id'], ...input('edit') });
    },
    stored: (app) => column(app, `ClientServices.${name}`).filter((value) => value.startsWith('mArK3r')),
    remove: async ({ file, send }) => { for (const { Id } of rows(file, `SELECT Id FROM ClientServices WHERE substr(${name}, 1, 6) = 'mArK3r'`)) await send('/api/services/delete', { id: Number(Id) }, { json: true }); },
});

const software = (name: string, field: string): { write(app: App, marker: string): Promise<unknown>; stored(app: App): string[]; remove(app: App): Promise<unknown> } => ({
    write: async ({ json }, marker) => {
        const input = (at: string) => ({ name: 'Adobe CC', seats: 5, endsOn: '2099-01-31', [field]: `${marker}${at}\r\nx` }), added = await json('/api/software/add', { requestId: `${marker}${name}add`, kind: 'licence', ...input('new') });
        await json('/api/software/change', { requestId: `${marker}${name}change`, id: added['id'], updatedAt: added['updatedAt'], removeKey: false, ...input('edit') });
        if (field === 'key') await json('/api/software/renew', { requestId: `${marker}${name}renew`, id: added['id'], endsOnBefore: '2099-01-31', endsOn: '2100-01-31', key: `${marker}renew\r\nx`, seats: null });
    },
    // The key is stored encrypted, so what is stored is not the marker, and neither may be anywhere
    stored: (app) => column(app, `SoftwareEntries.${name}`).filter((value) => value.startsWith(field === 'key' ? 'v1.' : 'mArK3r')),
    // Only what is secret, then the whole entry
    remove: async ({ file, send }) => {
        for (const { Id } of rows(file, `SELECT Id FROM SoftwareEntries WHERE ${field === 'key' ? "substr(LicenceKey, 1, 3) = 'v1.'" : `substr(${name}, 1, 6) = 'mArK3r'`}`)) {
            const id = Number(Id), updatedAt = apiDate(String(rows(file, 'SELECT UpdatedAt AS v FROM SoftwareEntries WHERE Id = ?', id)[0]!['v']));
            await send('/api/software/change', { requestId: `remove ${id}`, id, updatedAt, removeKey: true, name: 'Adobe CC', seats: 5 }, { json: true });
            await send('/api/software/delete', { id }, { json: true });
        }
    },
});

/** Every secret: how it is written, twice so that there is an old value too, what is stored of it, and how it goes again. */
const ROUTES: Record<string, { write(app: App, marker: string): Promise<unknown>; stored(app: App): string[]; remove?(app: App): Promise<unknown> }> = {
    'module.email.smtpPassword': {
        write: ({ json }, marker) => json('/api/mail/settings', mail(marker)), stored: (app) => [storedSetting(app, 'module.email.smtpPassword')],
        // Without a user name the row of the password is deleted
        remove: ({ json }) => json('/api/mail/settings', { ...mail(''), user: '' }),
    },
    'https.cert.password': {
        write: certificate, stored: (app) => [storedSetting(app, 'https.cert.password')], remove: ({ send }) => send('/Settings?handler=ClearHttpsCert', {}),
    },
    'ntfy.token': {
        write: ({ send }, marker) => send('/Settings?handler=SaveNotifications', ntfy(marker, 'x')), stored: (app) => [storedSetting(app, 'ntfy.token')],
        remove: ({ send }) => send('/Settings?handler=ClearNtfyToken', {}),
    },
    'ntfy.topic': {
        write: ({ send }, marker) => send('/Settings?handler=SaveNotifications', ntfy('', marker)), stored: (app) => [storedSetting(app, 'ntfy.topic')],
        remove: ({ send }) => send('/Settings?handler=SaveNotifications', ntfy('', '')),
    },
    'WebhookEndpoints.Secret': {
        // A new one, whose address and secret are then changed
        write: async ({ file, json }, marker) => {
            const hook = (at: string): Record<string, string> => ({ url: `https://user:${marker}${at}u@hooks.example.test/${marker}${at}p?key=${marker}${at}q`, secret: `${marker}${at}` });
            await json('/api/webhooks', { ...hook('new'), events: 'all' });
            await json(`/api/webhooks/${String(rows(file, 'SELECT max(Id) AS n FROM WebhookEndpoints')[0]!['n'])}`, hook('edit'));
        },
        stored: (app) => [...column(app, 'WebhookEndpoints.Secret'), ...column(app, 'WebhookEndpoints.Url')].filter((value) => value !== 'null'),
        // Without a signature, then the whole endpoint
        remove: async ({ file, send }) => { for (const { Id } of rows(file, 'SELECT Id FROM WebhookEndpoints')) await send(`/api/webhooks/${String(Id)}`, { secret: '' }, { json: true }); for (const { Id } of rows(file, 'SELECT Id FROM WebhookEndpoints')) await send(`/api/webhooks/${String(Id)}/delete`, {}, { json: true }); },
    },
    // The app makes the key and the stamps itself, so what is stored is the marker
    'ApiKeys.KeyHash': { write: ({ json }) => json('/api/apikeys', { name: 'Shop' }), stored: (app) => column(app, 'ApiKeys.KeyHash') },
    'ApiKeys.PreviousKeyHash': {
        write: (app) => app.json(`/api/apikeys/${firstKey(app)}/rotate`, { graceHours: 24 }), stored: (app) => column(app, 'ApiKeys.PreviousKeyHash').filter((hash) => hash !== 'null'),
        remove: (app) => app.send(`/api/apikeys/${firstKey(app)}/delete`, {}, { json: true }),
    },
    // Who gets a prepared order and what is wanted (#454), no secrets, but a deleted client must not live on here
    'PreparedOrders.ForName': order('ForName', (marker) => ({ forName: marker })), 'PreparedOrders.Wanted': order('Wanted', (marker) => ({ wanted: marker })),
    // What is agreed with a client (#461): the same
    'ClientServices.Name': service('Name', 'name'), 'ClientServices.Number': service('Number', 'number'), 'ClientServices.Notes': service('Notes', 'notes'),
    // A licence (#459)
    'SoftwareEntries.LicenceKey': software('LicenceKey', 'key'), 'SoftwareEntries.Notes': software('Notes', 'notes'),
    'Users.PasswordHash': {
        // By an admin with a new account and an edit, by the link of a mail, by the script on the server, and the own one
        write: async ({ db, file, send, json }, marker) => {
            const name = `new-${rows(file, 'SELECT max(Id) AS n FROM Users')[0]!['n']}`;
            await send('/Settings?handler=AddUser', { 'Add.Username': name, 'Add.Password': `${marker}add`, 'Add.Role': '2' });
            const id = Number(rows(file, 'SELECT Id FROM Users WHERE Username = ?', name)[0]!['Id']);
            await send('/Settings?handler=EditUser', { 'Edit.UserId': String(id), 'Edit.Role': '2', 'Edit.IsActive': 'true', 'Edit.NewPassword': `${marker}edit` });
            const link = await db.write(SERVER, (d) => issueToken(d, id, NOW));
            await send('/Auth/ResetPassword', { 'Input.Token': link, 'Input.NewPassword': `${marker}mail`, 'Input.ConfirmPassword': `${marker}mail` }, { user: false });
            await json('/api/local/reset-admin', { newPassword: `${marker}script` });
            await send('/Settings?handler=ChangePassword', { CurrentPassword: `${marker}script`, NewPassword: `${marker}own`, ConfirmPassword: `${marker}own` });
            await send('/Account?handler=ChangePassword', { CurrentPassword: `${marker}own`, NewPassword: `${marker}page`, ConfirmPassword: `${marker}page` });
        },
        stored: (app) => column(app, 'Users.PasswordHash').filter((hash) => hash.startsWith('h:')),
        remove: async ({ file, send }) => { for (const { Id } of rows(file, "SELECT Id FROM Users WHERE lower(Username) LIKE lower('new-%')")) await send('/Settings?handler=DeleteUser', { userId: String(Id) }); },
    },
    'Users.SecurityStamp': {
        write: ({ send }) => send('/Settings?handler=ToggleSuspend', { userId: '2', suspend: 'true' }).then(() => send('/Settings?handler=ToggleSuspend', { userId: '2', suspend: 'false' })),
        stored: (app) => column(app, 'Users.SecurityStamp').filter((stamp) => stamp.length > 5),
    },
};

test('no secret, nothing made from it and no address with a token is in the history or the log, by any route that writes one', async (t) => {
    assert.deepEqual(Object.keys(ROUTES).sort(), [...manifestSettings.filter(({ type }) => type === 'secret').map(({ key }) => key), ...secretColumns, ...OWN].sort(), 'each has a route here');
    const app = setUp(t), secrets = new Set<string>();
    const entries = (): number => Number(rows(app.file, 'SELECT count(*) AS n FROM AuditEntries')[0]!['n']);
    for (const [i, [name, { write, stored }]] of Object.entries(ROUTES).entries()) for (const round of ['One', 'Two']) {
        const marker = `mArK3r${i}${round}`, before = entries(), was = stored(app);
        await write(app, marker);
        secrets.add(marker);
        for (const value of stored(app)) secrets.add(value);
        assert.ok(entries() > before, `${name}: recorded`);
        assert.notDeepEqual(stored(app), was, `${name}: written`);
    }
    // Addresses of settings: with a name, a path and a query that may hold a token
    await app.send('/Settings?handler=SaveNotifications', ntfy('', 'x', 'https://me:mArK3rN@ntfy.example.test:8443/mArK3rP?auth=mArK3rQ'));
    await app.send('/Settings?handler=SavePublicBaseUrl', { publicBaseUrl: 'https://stock.example/mArK3rB' });
    for (const [name, { remove, stored }] of Object.entries(ROUTES)) if (remove !== undefined) {
        const before = entries(), was = stored(app);
        await remove(app);
        assert.ok(entries() > before, `${name}: its removal is recorded`);
        assert.notDeepEqual(stored(app), was, `${name}: removed`);
    }
    assert.deepEqual(rows(app.file, "SELECT Id FROM AppSettings WHERE Key = 'module.email.smtpPassword'"), []);

    // The report of the history, as an admin reads it, every page of it
    const report: string[] = [];
    for (let path: string | undefined = '/Reports?tab=audit'; path !== undefined;) {
        const res = await app.read(path);
        report.push(res);
        path = /id="audit-older"[^>]* href="([^"]+)"/.exec(res)?.[1]!.replaceAll('&amp;', '&');
    }
    // What leaves the app: its print and its file
    const pages = report.join('\n'), print = await app.read('/Reports?tab=audit&print=true'), csv = await app.read('/Reports?handler=ExportAuditCsv');
    assert.ok(print.includes('data-print="true"') && csv.includes(',Last entry of the history,'));
    for (const text of [pages, print, csv]) assert.ok(text.includes('Password changed (the value is not kept)') && text.includes('Secret set (the value is not kept)'));

    const history = JSON.stringify([rows(app.file, 'SELECT * FROM AuditEntries'), rows(app.file, 'SELECT Data FROM AuditValues')]), log = app.lines.join('\n');
    assert.ok(history.includes('https://ntfy.example.test:8443') && history.includes('https://hooks.example.test') && history.includes('https://stock.example'));
    assert.ok(secrets.size > 25);
    for (const [where, text] of [['the history', history], ['its report', pages], ['its print', print], ['its file', csv], ['the log', log]] as const) {
        assert.doesNotMatch(text, /mArK3r/i, where);
        assert.doesNotMatch(text, /h:|inv_[\w-]{5}/, where);
        for (const secret of secrets) for (const form of [secret, ...['hex', 'base64', 'base64url'].map((as) => createHash('sha256').update(secret).digest(as as 'hex')), Buffer.from(secret).toString('base64')])
            assert.ok(!text.includes(form), `${where} holds ${secret.slice(0, 12)} or what is made from it`);
    }
    const { fault } = await app.db.readPaged((db) => checkHistory(db, null));
    assert.equal(fault, null);
});

test('a setting is shown with its value only when it is known to be harmless; every other key only as changed', async (t) => {
    const { file, db } = setUp(t);
    for (const { key, type } of manifestSettings) assert.equal(shownAs(key), type === 'secret' ? 'hidden' : 'value', key);
    for (const { key } of MODULES) assert.equal(shownAs(`module.${key}.enabled`), 'value');
    for (const key of ['general.timezone', 'https.port', 'labels.sizes', 'ntfy.language', 'ntfy.notify.lost', 'ntfy.notify.software', 'email.off.12', 'privacy.maps', 'public.view.enabled', 'module.audit.enabled'])
        assert.equal(shownAs(key), 'value', key);
    for (const key of ['app.publicBaseUrl', 'ntfy.server']) assert.equal(shownAs(key), 'address', key);
    for (const key of [...OWN, 'new.apiToken', 'module.new.key', 'module.x.enabled.key', 'Https.Port', 'email.off.x', 'constructor', '', null, 7]) assert.equal(shownAs(key), 'hidden', String(key));
    // In an entry: a new secret nobody has thought of
    const row = async (sql: string): Promise<unknown> => {
        await db.write(SERVER, (d) => execute(d, sql));
        const { rows: [found] } = JSON.parse(String(rows(file, 'SELECT Data FROM AuditValues ORDER BY EntryId DESC LIMIT 1')[0]!['Data'])) as { rows: { old?: unknown; new?: unknown; hidden?: unknown }[] };
        return [found!.old, found!.new, found!.hidden];
    };
    const at = "'2026-01-01 00:00:00'";
    assert.deepEqual(await row(`INSERT INTO AppSettings (Id, Key, Value, UpdatedAt) VALUES (900, 'new.apiToken', 'geheim', ${at})`), [undefined, { Key: 'new.apiToken' }, { Value: 'set' }]);
    assert.deepEqual(await row("UPDATE AppSettings SET Value = 'geheimer' WHERE Id = 900"), [{}, {}, { Value: 'changed' }]);
    // Its row gets the key of a harmless one: the old value was a secret
    assert.deepEqual(await row("UPDATE AppSettings SET Key = 'general.timezone', Value = 'Etc/UTC' WHERE Id = 900"), [{ Key: 'new.apiToken' }, { Key: 'general.timezone' }, { Value: 'changed' }]);
    assert.deepEqual(await row("UPDATE AppSettings SET Value = 'Europe/Berlin' WHERE Id = 900"), [{ Value: 'Etc/UTC' }, { Value: 'Europe/Berlin' }, undefined]);
    // An address: only what is behind the host changed
    assert.deepEqual(await row(`INSERT INTO AppSettings (Id, Key, Value, UpdatedAt) VALUES (901, 'ntfy.server', 'https://a.test/geheim', ${at})`), [undefined, { Key: 'ntfy.server', Value: 'https://a.test' }, undefined]);
    assert.deepEqual(await row("UPDATE AppSettings SET Value = 'https://a.test/geheimer' WHERE Id = 901"), [{}, {}, { Value: 'changed' }]);
    assert.doesNotMatch(JSON.stringify(rows(file, 'SELECT Data FROM AuditValues')), /geheim/);
});
