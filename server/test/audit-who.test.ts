// Who made a change and from where, as the audit history will say it (src/audit/who.ts, #236): the account and the Terminal of a
// request, then what the routes hand to the one write function (lib/db-access.ts), among them the requests without a sign-in. That
// no write leaves it out is checked by the types; that each names the visitor, and which few do not, by reading the calls.
import assert from 'node:assert/strict';
import { globSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { Hono } from 'hono';
import { LOCAL_KEY_FILE, LOCAL_KEY_HEADER } from '../src/accounts/local-key.ts';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { CLI, SERVER, whoIs, whoKey, whoOf, type Who } from '../src/audit/who.ts';
import type { Db } from '../src/db/db.ts';
import type { DbAccess } from '../src/lib/db-access.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { sessionId } from '../src/signin/rules.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { issueToken } from '../src/signin/reset-tokens.ts';
import { bookStock } from '../src/stock/change.ts';
import { SITE_HEADER, USER_HEADER } from '../src/visitor.ts';
import { accessTo, folderOf } from './any-db.ts';
import { beginHistory } from './db-helpers.ts';
import { openSteps, plainMatcher, serveFront } from './front-helpers.ts';
import { assets, isBrowserScript, shell, texts } from './pages-helpers.ts';
import { addConsumable, addKey, keyRow } from './public-api-helpers.ts';
import { addSession, NOW, signinDb } from './signin-helpers.ts';
import { justSent, longer, rows, setting, sql } from './step7-helpers.ts';
import { english } from './stock-helpers.ts';

const KEY = 'who-test-'.padEnd(43, 'k');
const SITE = 'stock.example:8443';
const PASSWORD = 'a long password';
const TOKEN = 't'.repeat(43);
const FORM = 'application/x-www-form-urlencoded';
const NOBODY: Who = { id: null, username: null, origin: 'page' };
const alex = Buffer.from(JSON.stringify({ id: 1, username: 'alex', account: '1-1' })).toString('base64url');

/** What whoOf says of a request with these headers. */
async function says(headers: Record<string, string>): Promise<Who> {
    const app = new Hono().post('/', (c) => c.json(whoOf(c)));
    return await (await app.request('/', { method: 'POST', headers })).json() as Who;
}
const from = async (referer: string, site = SITE): Promise<string> => (await says({ [USER_HEADER]: alex, [SITE_HEADER]: site, Referer: referer })).origin;

test('the account of the sign-in; without one, or when it cannot be read, nobody', async () => {
    assert.deepEqual(await says({ [USER_HEADER]: alex }), { id: 1, username: 'alex', origin: 'page' });
    for (const headers of [{}, { [USER_HEADER]: '' }, { [USER_HEADER]: '%' }]) assert.deepEqual(await says(headers as Record<string, string>), NOBODY);
    assert.deepEqual(await says({ [SITE_HEADER]: SITE, Referer: `https://${SITE}/Terminal` }), { ...NOBODY, origin: 'terminal' });
});

test('the Terminal is the page /Terminal of this site, however its address is written; every other page is a page', async () => {
    for (const path of ['/Terminal', '/terminal', '/Terminal/', '/Terminal/Index', '/Terminal?lang=de', '/Terminal#x'])
        assert.equal(await from(`https://${SITE}${path}`), 'terminal', path);
    for (const path of ['', '/', '/Inventory', '/Terminals', '/Terminal/Other', '/x/Terminal', '/Inventory?from=/Terminal'])
        assert.equal(await from(`https://${SITE}${path}`), 'page', path);
    // The port of the scheme is left out by one and named by the other; a name counts in any case
    assert.equal(await from('https://stock.example/Terminal', 'STOCK.example:443'), 'terminal');
    assert.equal(await from('http://[::1]:5050/Terminal', '[::1]:5050'), 'terminal');
});

test('the Terminal of another site, or an address that is none, is a page', async () => {
    for (const other of ['https://evil.example/Terminal', 'https://stock.example/Terminal', `https://${SITE}.evil.example/Terminal`, `https://${SITE}@evil.example/Terminal`,
        'null', '/Terminal', 'about:blank', 'https://', '']) assert.equal(await from(other), 'page', other);
    for (const site of ['', ' ', 'no host']) assert.equal(await from('https://evil.example/Terminal', site), 'page', site);
    assert.equal((await says({ Referer: `https://${SITE}/Terminal` })).origin, 'page', 'without the header of the front');
});

test('the front names the host the browser asked for, behind a proxy too, and no client can', async (t) => {
    const app = new Hono().post('/api/vendors', (c) => c.json(whoOf(c)));
    const ask = async (base: string, headers: Record<string, string>): Promise<string> =>
        (await (await fetch(`${base}/api/vendors`, { method: 'POST', headers })).json() as Who).origin;
    const steps = openSteps({ match: plainMatcher() });
    const direct = await serveFront(t, steps, (request) => app.fetch(request));
    assert.equal(await ask(direct.base, { Referer: `${direct.base}/Terminal` }), 'terminal');
    assert.equal(await ask(direct.base, { Referer: `https://${SITE}/Terminal`, [SITE_HEADER]: SITE }), 'page');
    const proxied = await serveFront(t, steps, (request) => app.fetch(request), { proxy: { enabled: true, redirectToTls: false, trusted: [] } });
    assert.equal(await ask(proxied.base, { Referer: `https://${SITE}/Terminal`, 'X-Forwarded-Host': SITE, 'X-Forwarded-Proto': 'https' }), 'terminal');
});

test('the public API is its key, without an account', () => {
    assert.deepEqual(whoKey({ id: 4, name: 'shop' }), { id: null, username: null, origin: 'api', key: { id: 4, name: 'shop' } });
    assert.deepEqual([SERVER, CLI].map((who) => [who.id, who.username, who.origin]), [[null, null, 'server'], [null, null, 'cli']]);
});

/** The app on a database file, and who each write named. */
function setUp(t: TestContext) {
    const file = signinDb(t), db = longer(accessTo(file)), named: Who[] = [];
    const access: DbAccess = {
        ...db,
        write: (who, body, options) => db.write(who, (d) => {
            const result = body(d);
            named.push(typeof who === 'function' ? who(d) : who);
            return result;
        }, options),
    };
    const app = createApp(KEY, texts, () => {}, {
        assets, db: access, sessions: createSessionStore(file, { now: () => NOW }), now: () => NOW,
        signin: { hash: async (password) => `h:${password}`, verify: async (stored, password) => stored === `h:${password}`, dummy: async () => false },
    });
    const send = async (path: string, body: Record<string, unknown>, o: { json?: boolean; user?: boolean; headers?: Record<string, string>; page?: string } = {}): Promise<number> => {
        const headers: Record<string, string> = {
            [KEY_HEADER]: KEY, [CULTURE_HEADER]: 'en', [SITE_HEADER]: SITE, Referer: `https://${SITE}${o.page ?? '/'}`, ...justSent(),
            [SHELL_HEADER]: encodeShell({ ...shell({ path, returnUrl: '%2F' }), client: '127.0.0.1' }), 'Content-Type': o.json === true ? 'application/json' : FORM,
            ...(o.user === true ? { [USER_HEADER]: alex, [ROLES_HEADER]: 'Admin', Cookie: `inv_session=${TOKEN}` } : {}), ...o.headers,
        };
        named.length = 0;
        return (await app.request(`http://node${path}`, { method: 'POST', headers,
            body: o.json === true ? JSON.stringify(body) : new URLSearchParams(body as Record<string, string>).toString() })).status;
    };
    return { file, db, named, send };
}

test('a sign-in names the account that signed in; one with a wrong password is written for nobody', async (t) => {
    const { file, named, send } = setUp(t);
    sql(file, 'UPDATE Users SET PasswordHash = ? WHERE Id = 1', `h:${PASSWORD}`);
    assert.equal(await send('/Auth/Login', { username: 'alex', password: 'wrong' }), 400);
    assert.deepEqual(named, [{ id: null, username: null, origin: 'page' }]);
    assert.equal(await send('/Auth/Login', { username: 'alex', password: PASSWORD }), 200);
    assert.deepEqual(named, [{ id: 1, username: 'alex', origin: 'page' }]);
});

test('the setup names the account it makes', async (t) => {
    const { file, named, send } = setUp(t);
    const account = { 'Input.Username': 'first', 'Input.Password': PASSWORD, 'Input.ConfirmPassword': PASSWORD };
    sql(file, 'DELETE FROM Users');
    assert.equal(await send('/Auth/Setup', account), 302);
    const id = Number(rows(file, "SELECT Id FROM Users WHERE Username = 'first'")[0]!['Id']);
    assert.deepEqual(named, [{ id, username: 'first', origin: 'page' }]);
});

test('two set up at the same moment: the second writes nothing and names nobody, also when it is the same form sent twice', async (t) => {
    const form = (name: string) => ({ 'Input.Username': name, 'Input.Password': PASSWORD, 'Input.ConfirmPassword': PASSWORD });
    for (const second of ['two', 'one']) {
        const { file, named, send } = setUp(t);
        sql(file, 'DELETE FROM Users');
        assert.deepEqual(await Promise.all([send('/Auth/Setup', form('one')), send('/Auth/Setup', form(second))]), [302, 302]);
        const users = rows(file, 'SELECT Id, Username FROM Users');
        assert.equal(users.length, 1);
        assert.deepEqual(named, [{ id: Number(users[0]!['Id']), username: String(users[0]!['Username']), origin: 'page' }, NOBODY], second);
    }
});

test('a reset by mail names nobody: the link does not prove who has it. The script on the server is the command line', async (t) => {
    const { file, db, named, send } = setUp(t);
    const token = await db.write(SERVER, (d) => issueToken(d, 1, NOW));
    assert.equal(await send('/Auth/ResetPassword', { 'Input.Token': token, 'Input.NewPassword': PASSWORD, 'Input.ConfirmPassword': PASSWORD }), 302);
    assert.deepEqual(named, [NOBODY]);
    const key = '0123456789ABCDEF'.repeat(4);
    writeFileSync(join(folderOf(file), LOCAL_KEY_FILE), key);
    assert.equal(await send('/api/local/reset-admin', { newPassword: PASSWORD }, { json: true, headers: { [LOCAL_KEY_HEADER]: key } }), 200);
    assert.deepEqual(named, [CLI]);
});

test('a booking names who is signed in and the Terminal; a handler of the settings and an own setting the same way', async (t) => {
    const { file, named, send } = setUp(t);
    const item = addConsumable(file, 'Glue', { quantity: 9 });
    addSession(file, { Id: sessionId(TOKEN), UserId: 1 });
    const consume = (page: string) => send('/api/inventory/consume', { itemId: item, quantity: 1, notes: null }, { json: true, user: true, page });
    assert.equal(await consume('/Terminal'), 200);
    assert.deepEqual(named, [{ id: 1, username: 'alex', origin: 'terminal' }]);
    assert.equal(await consume('/Inventory'), 200);
    assert.deepEqual(named, [{ id: 1, username: 'alex', origin: 'page' }]);
    const list = (page: string) => send('/api/scan/move', { requestId: page, rows: [{ itemId: item }], to: 'Anna' }, { json: true, user: true, page });
    for (const [page, origin] of [['/Terminal', 'terminal'], ['/Scan', 'page']] as const) {
        assert.equal(await list(page), 200, page);
        assert.deepEqual(named, [{ id: 1, username: 'alex', origin }], page);
    }
    for (const [path, form] of [['/Settings?handler=AddTag', { name: 'New' }], ['/Settings?handler=SavePublicBaseUrl', { publicBaseUrl: 'https://stock.example' }],
        ['/Account?handler=Accent', { accent: 'blue' }]] as const) {
        assert.equal(await send(path, form, { user: true }), 302, path);
        assert.deepEqual(named, [{ id: 1, username: 'alex', origin: 'page' }], path);
    }
    assert.deepEqual([rows(file, "SELECT Name FROM Tags WHERE Name = 'New'").length, rows(file, 'SELECT AccentColor FROM Users WHERE Id = 1')[0]!['AccentColor']], [1, 'blue']);
});

test('the accent colour leaves no entry, as anyone could add them without end; the next write does', async (t) => {
    const { file, send } = setUp(t);
    beginHistory(file);
    addSession(file, { Id: sessionId(TOKEN), UserId: 1 });
    const count = () => rows(file, 'SELECT Id FROM AuditEntries').length, before = count();
    for (const accent of ['blue', 'berry']) assert.equal(await send('/Account?handler=Accent', { accent }, { user: true }), 302);
    assert.deepEqual([rows(file, 'SELECT AccentColor FROM Users WHERE Id = 1')[0]!['AccentColor'], count() - before], ['berry', 0]);
    assert.equal(await send('/Settings?handler=AddTag', { name: 'New' }, { user: true }), 302);
    assert.equal(count() - before, 1);
});

test('a booking of the public API names the key, and the log keeps its name as before; the last use of the key is the server', async (t) => {
    const { file, named, send } = setUp(t);
    setting(file, 'module.api.enabled', 'true');
    const item = addConsumable(file, 'Glue', { quantity: 9 }), { id, key } = addKey(file, 'shop');
    assert.equal(await send(`/api/v1/consumables/${item}/consume`, { quantity: 1 }, { json: true, page: '/Terminal', headers: { 'X-Api-Key': key } }), 200);
    assert.deepEqual(named, [SERVER, { id: null, username: null, origin: 'api', key: { id, name: 'shop' } }]);
    assert.notEqual(keyRow(file, id)!['LastUsedAt'], null);
    assert.deepEqual(rows(file, 'SELECT UserId, Username FROM ActivityLogs'), [{ UserId: null, Username: 'api:shop' }]);
});

test('a write or a booking that does not say who does not compile; a booking by nobody is refused', async (t) => {
    const db = accessTo(signinDb(t));
    const body = (d: Db): number => d.prepare("DELETE FROM Tags WHERE Name = 'x'").all().length;
    // @ts-expect-error no who
    const none = (): unknown => db.write(body);
    // @ts-expect-error no who, with a deadline
    const late = (): unknown => db.write(body, { deadlineMs: 5 });
    // @ts-expect-error nobody is a Who with null, never a missing one
    const missing = (): unknown => db.write(undefined, body);
    // @ts-expect-error the origin is part of it
    const half = (): unknown => db.write({ id: 1, username: 'alex' }, body);
    // @ts-expect-error a booking neither
    const booking = (): unknown => bookStock(db, english, Date.now, () => 1, { request: null });
    assert.equal([none, late, missing, half, booking].length, 5, 'only the types are looked at');
    assert.throws(() => bookStock(db, SERVER, english, Date.now, () => 1, { request: null }), /needs the name/);
});

/** The arguments of a call, from the character after its bracket. */
function argumentsAt(text: string, start: number): string[] {
    const found: string[] = [];
    let depth = 0, from = start;
    for (let i = start; i < text.length; i++) {
        const ch = text[i]!;
        if (depth === 0 && (ch === ',' || ch === ')')) {
            found.push(text.slice(from, i).trim());
            from = i + 1;
            if (ch === ')') return found;
        } else if ('([{'.includes(ch)) depth++;
        else if (')]}'.includes(ch)) depth--;
    }
    throw new Error('the call has no end');
}

/** What has a write of its own and is not the database; r is a request of the settings, whose write index.ts gives the visitor. */
const NOT_THE_DATABASE = ['stdout', 'stderr', 'out', 'output', 'file', 'buffer', 'state', 'r'];
/** Each who of a text that is not the visitor, and how many are. */
function whos(text: string): { visitor: number; others: string[] } {
    const code = text.replace(/^\s*(?:\/\/|\/?\*).*$/gm, '');
    const given: string[] = [];
    for (const m of code.matchAll(/([\w$]+)!?(?:\(.*?\))?\s*\??\.\s*write(?:<[^;()]*>)?\(/g))
        if (!NOT_THE_DATABASE.includes(m[1]!)) given.push(argumentsAt(code, m.index + m[0].length)[0]!);
    // These hand it on to a write; the summaryNow of notify/mail-plan.ts is another one, which only reads
    for (const m of code.matchAll(/(?<!function )\b(?:bookStock|summaryNow(?!\(db, (?:ctx\.)?now\b)|lookUp!?)(?:<[^;()]*>)?\(/g)) given.push(argumentsAt(code, m.index + m[0].length)[1]!);
    // An event with a write of its own (src/audit/events.ts), and the entry of a failed sign-in (src/signin/failures.ts)
    for (const m of code.matchAll(/(?<!function |[.\w])(?:eventOrWarning|event)\((?!name:|')|\bfailures\.failed\(/g)) given.push(argumentsAt(code, m.index + m[0].length)[1]!);
    const others = given.filter((who) => who !== 'whoOf(c)' && who !== 'whoOf(r.c)');
    return { visitor: given.length - others.length, others };
}

test('every write names the visitor of the request; these are all that do not', () => {
    const src = join(import.meta.dirname, '../src'), others: Record<string, string[]> = {}, visitor: Record<string, number> = {};
    for (const file of globSync('**/*.ts', { cwd: src }).filter((name) => !isBrowserScript(name)).sort()) {
        const text = readFileSync(join(src, file), 'utf8'), found = whos(text);
        if (found.others.length > 0) others[file] = found.others;
        if (found.visitor > 0) visitor[file] = found.visitor;
        if (file !== 'audit/who.ts') assert.doesNotMatch(text, /\borigin: '(?:page|terminal|api|cli|server)'/, `${file}: only who.ts makes a Who`);
    }
    assert.deepEqual(others, {
        'accounts/local-reset.ts': ['CLI'],
        // The indexes and caches the server keeps by itself
        'lib/db-access.ts': ['SERVER'], 'modules/lookup/cache.ts': ['SERVER'], 'modules/public-api/check.ts': ['SERVER'],
        // ... and what it finds out about the end and the protection of the history, and the end of its keep time
        'audit/cut.ts': ['SERVER'], 'audit/head-note.ts': ['SERVER', 'SERVER'],
        'audit/updated.ts': ['SERVER'], 'modules/settings/database.ts': ['SERVER'], 'notify/mail-plan.ts': ['SERVER'], 'start-parts.ts': ['SERVER'],
        // A certificate from Let's Encrypt, and the number of the failed sign-ins of an hour
        'audit/events.ts': ['who', 'who', 'SERVER'], 'signin/failures.ts': ['who', 'SERVER'],
        // Handed on from the caller, which is looked at too
        'modules/audit/check-now.ts': ['who'], 'modules/lookup/barcode.ts': ['who', 'who'], 'modules/settings/index.ts': ['who'], 'notify/mail-write.ts': ['who'], 'stock/change.ts': ['who'],
        'signin/pages/forgot.ts': ['who', 'who'],
        'modules/public-api/v1-stock.ts': ['whoKey(key)'],
        // The account the request is about, once it is proven
        'signin/logout.ts': ['whoIs(c, userId, username)'],
        // ... and nobody for one that failed
        'signin/pages/login.ts': ['whoIs(c, user.Id, user.Username)', 'nobody(c)'],
        'signin/pages/setup.ts': ['(d) => (made ? firstOf(c, d, account.username) : whoOf(c))'],
    });
    assert.deepEqual([visitor['modules/webhooks/endpoints.ts'], visitor['signin/pages/reset.ts'],
        visitor['modules/stock/scan-routes.ts'], visitor['modules/lookup/routes.ts']], [1, 1, 1, 5]);
    // The reading itself: a write in another shape is found
    assert.deepEqual(whos("await dbAccess(ctx!.file).write({ id: null, username: null, origin: 'server' }, body); deps.db!.write<void>(\n  SERVER, body); db.write(whoOf(c), body)"),
        { visitor: 1, others: ["{ id: null, username: null, origin: 'server' }", 'SERVER'] });
    assert.deepEqual(whos('db.write<string | null>(SERVER, a); db.write<Map<string, Row[]>>(CLI, b); db?.write(SERVER, c); db\n    .write(CLI, d); bookStock<Row[]>(db, SERVER, e)').others,
        ['SERVER', 'CLI', 'SERVER', 'CLI', 'SERVER']);
});

test('whoIs keeps the origin of the request', async () => {
    const app = new Hono().post('/', (c) => c.json(whoIs(c, 7, 'kim')));
    const answer = await app.request('/', { method: 'POST', headers: { [SITE_HEADER]: SITE, Referer: `https://${SITE}/Terminal` } });
    assert.deepEqual(await answer.json(), { id: 7, username: 'kim', origin: 'terminal' });
});
