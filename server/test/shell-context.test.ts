// The shell context (pages/context.ts): the X-Internal-Shell header decodes to the context the front sent; a
// missing header, one that is not base64url of UTF-8 JSON, another version or a field of the wrong type is a
// ShellError, never an empty context.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hono } from 'hono';
import { decodeShell, encodeShell, parseShell, requestShell, SHELL_HEADER, ShellError, buildContext } from '../src/pages/context.ts';
import { CULTURE_HEADER, ROLES_HEADER } from '../src/visitor.ts';
import { createApp, KEY_HEADER } from '../src/app.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { Brakes } from '../src/signin/brake.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { rows } from './notify-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { signinDb, write } from './signin-helpers.ts';

const b64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64url');

test('a header decodes to the context the front sent', () => {
    for (const value of [shell(), shell({ user: { displayName: 'Ünal Ğ', name: 'ünal ğ' }, update: { version: '26.1', url: 'https://example.invalid/r' } })]) {
        assert.deepEqual(decodeShell(encodeShell(value)), value);
        assert.deepEqual(parseShell(JSON.parse(JSON.stringify(value))), value);
    }
    // Members the version does not know are left out
    assert.deepEqual(decodeShell(b64(JSON.stringify({ ...shell(), later: 1 }))), shell());
});

test('a missing or unreadable header and another version are ShellErrors', () => {
    const good = shell();
    const bad = [undefined, '', 'not base64!', b64('{'), b64('[]'), b64('null'), Buffer.from([0xff, 0xfe]).toString('base64url'),
        b64(JSON.stringify({ ...good, v: 2 })), b64(JSON.stringify({ ...good, v: undefined })), b64(JSON.stringify({ ...good, year: '2026' })),
        b64(JSON.stringify({ ...good, year: 2026.5 })), b64(JSON.stringify({ ...good, https: 'false' })), b64(JSON.stringify({ ...good, user: {} })),
        b64(JSON.stringify({ ...good, update: { version: 1, url: 'x' } })), b64(JSON.stringify({ ...good, tz: undefined })),
        b64(JSON.stringify({ ...good, zone: undefined })), b64(JSON.stringify({ ...good, zone: null }))];
    for (const header of bad) assert.throws(() => decodeShell(header), ShellError, String(header));
});

test('a page route reads the header, and a signed-in context needs the database', async () => {
    const app = new Hono();
    app.get('/', (c) => {
        try {
            const ctx = buildContext(c, { texts, assets, db: null }, requestShell(c));
            return c.json({ lang: ctx.lang, roles: ctx.roles, modules: ctx.modules, currency: ctx.currency });
        } catch (error) {
            return c.text(error instanceof ShellError ? 'shell' : 'other', 500);
        }
    });
    const anonymous = await app.request('/', { headers: { [SHELL_HEADER]: encodeShell(shell()), [CULTURE_HEADER]: 'de', [ROLES_HEADER]: 'Admin' } });
    assert.deepEqual(await anonymous.json(), { lang: 'de', roles: [], modules: {}, currency: '$' });
    assert.equal(await (await app.request('/')).text(), 'shell');
    const signed = await app.request('/', { headers: { [SHELL_HEADER]: encodeShell(shell({ user: {} })), [ROLES_HEADER]: 'Admin' } });
    assert.equal(await signed.text(), 'other');
});

test('the text of a place on a page: with the places it is in, in the language of the visitor; nothing without a place', async (t) => {
    const file = signinDb(t), app = new Hono();
    write(file, ["INSERT INTO Locations (Id, Name) VALUES (1, 'Shelf A'), (2, 'Box 7')"]);
    app.get('/', (c) => {
        const ctx = buildContext(c, { texts, assets, db: dbAccess(file) }, requestShell(c));
        return c.json([ctx.place('Box 7'), ctx.place('Shelf A'), ctx.place('No location'), ctx.place(null)]);
    });
    const places = async (signed: boolean, lang = 'en') => (await app.request('/', { headers:
        { [SHELL_HEADER]: encodeShell(shell(signed ? { user: {} } : {})), [CULTURE_HEADER]: lang, [ROLES_HEADER]: 'Viewer' } })).json();
    const plain = ['Box 7', 'Shelf A', 'No location', ''];
    assert.deepEqual(await places(true), plain);
    write(file, ['UPDATE Locations SET ParentId = 1 WHERE Id = 2']);
    assert.deepEqual(await places(true), ['Box 7, on Shelf A', ...plain.slice(1)]);
    assert.deepEqual(await places(true, 'de'), ['Box 7, in Shelf A', ...plain.slice(1)]);
    assert.deepEqual(await places(false), plain, 'a visitor who is not signed in gets no places');
});

// The sign-in and forgot POSTs count by the client address of the context: without one they must not go on under one
// address for everybody (#65 steps 8h and 8i); the reset POST needs it for its hash turns
test('POST /Auth/Login, /Auth/ForgotPassword and /Auth/ResetPassword without a readable shell context: 500 and one error line, nothing counted', async (t) => {
    const file = signinDb(t);
    const lines: string[] = [];
    const brakes = new Brakes(() => {}, { sweepEvery: false });
    const app = createApp('shell-test-'.padEnd(43, 'k'), texts, (level, msg) => lines.push(`${level} ${msg}`),
        { assets, db: dbAccess(file), sessions: createSessionStore(file), signin: { brakes } });
    for (const [path, body] of [['/Auth/Login', 'username=alex&password=wrong'], ['/Auth/ForgotPassword', 'Input.UsernameOrEmail=alex'],
        ['/Auth/ResetPassword', 'Input.Token=t&Input.NewPassword=12345678&Input.ConfirmPassword=12345678']] as const)
        for (const header of [undefined, '', 'not base64!', b64(JSON.stringify({ ...shell(), v: 2 }))]) {
            lines.length = 0;
            const res = await app.request(path, { method: 'POST', body, headers: {
                [KEY_HEADER]: 'shell-test-'.padEnd(43, 'k'), 'Content-Type': 'application/x-www-form-urlencoded',
                ...(header === undefined ? {} : { [SHELL_HEADER]: header }) } });
            assert.deepEqual([res.status, await res.text(), lines], [500, '', ['error request failed']], `${path} ${String(header)}`);
        }
    assert.equal(brakes.map('login').size, 0);
    assert.equal(brakes.map('forgot').size, 0);
});

// The setup POST keys its hash turns by the client address of the context as well (#65 step 8j): without one it goes
// no further, on a file without accounts too
test('POST /Auth/Setup without a readable shell context: 500 and one error line, no hash, nothing written', async (t) => {
    const file = signinDb(t);
    write(file, ['DELETE FROM Users']);
    const lines: string[] = [];
    const hashes: string[] = [];
    const app = createApp('shell-test-'.padEnd(43, 'k'), texts, (level, msg) => lines.push(`${level} ${msg}`),
        { assets, db: dbAccess(file), sessions: createSessionStore(file), zones: { file: null, options: [], has: () => true },
            signin: { brakes: new Brakes(() => {}, { sweepEvery: false }), hash: async (pw) => (hashes.push(pw), 'hash') } });
    const body = new URLSearchParams({ 'Input.Username': 'admin', 'Input.Password': '12345678', 'Input.ConfirmPassword': '12345678',
        'Input.TimeZoneId': 'Europe/Berlin' }).toString();
    for (const header of [undefined, '', 'not base64!', b64(JSON.stringify({ ...shell(), v: 2 }))]) {
        lines.length = 0;
        const res = await app.request('/Auth/Setup', { method: 'POST', body, headers: {
            [KEY_HEADER]: 'shell-test-'.padEnd(43, 'k'), 'Content-Type': 'application/x-www-form-urlencoded',
            ...(header === undefined ? {} : { [SHELL_HEADER]: header }) } });
        assert.deepEqual([res.status, await res.text(), lines], [500, '', ['error request failed']], String(header));
    }
    assert.deepEqual(hashes, []);
    assert.deepEqual(rows(file, `SELECT (SELECT count(*) FROM Users) AS users, (SELECT count(*) FROM ActivityLogs) AS logs,
        (SELECT count(*) FROM Sessions) AS sessions, (SELECT count(*) FROM AppSettings WHERE Key = 'general.timezone') AS zones`),
    [{ users: 0, logs: 0, sessions: 0, zones: 0 }]);
});
