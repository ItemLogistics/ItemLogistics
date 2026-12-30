// The page /Account (#13, pages/account.ts) on a real createApp and database file: every role can open it, the account
// is the one of the session and never one of the request, it lists only what is on for the site and only to who would
// get it, a save changes only what was listed and is still on, and the form of the password is there (account-password.test.ts).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { accessTo } from './any-db.ts';
import { computing } from './helpers.ts';
import { mailReady, person } from './mail-helpers.ts';
import { notifyDb, NOW, rows, setting, sql } from './notify-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { smtpOn } from './smtp-helpers.ts';

type Test = { after(fn: () => void): void };
const KEY = 'pages-test-'.padEnd(43, 'k');
const ROLES = ['Admin', 'Manager', 'Viewer', 'Staff'];
/** The accounts of the four roles, in the order of ROLES. */
const USERS = [10, 11, 12, 13];
const NONE = 'This account gets no emails at the moment.';
const NO_ADDRESS = 'No email address is stored for this account. An admin can add it.';

function setUp(t: Test) {
    const file = notifyDb(t);
    mailReady(file);
    smtpOn(file, { port: '1' });
    USERS.forEach((id, role) => person(file, id, role, `user${id}@example.test`));
    setting(file, 'email.roles', ROLES.join(','));
    for (const [event, on] of [['lost', 'true'], ['login', 'true'], ['lowstock', 'false']]) setting(file, `email.notify.${event}`, on!);
    setting(file, 'email.summary.mode', 'weekly');
    const sessions = createSessionStore(file, { now: () => NOW });
    const app = createApp(KEY, texts, () => {}, { assets, sessions, db: accessTo(file), now: () => NOW });
    const cookieOf = (userId: number) => `inv_session=${sessions.start({ userId, username: `user${userId}`, persistent: false, replaces: [] })}`;
    const call = async (method: string, cookie: string | null, o: { role?: string | null; form?: Record<string, string> | string; lang?: string; path?: string } = {}) => {
        const headers: Record<string, string> = {
            [KEY_HEADER]: KEY, [CULTURE_HEADER]: o.lang ?? 'en', [SHELL_HEADER]: encodeShell(shell({ user: {}, path: '/Account', returnUrl: '%2FAccount' })),
        };
        if (o.role !== null) headers[ROLES_HEADER] = o.role ?? 'Admin';
        if (cookie !== null) headers['Cookie'] = cookie;
        if (typeof o.form === 'string') headers['Content-Type'] = 'application/x-www-form-urlencoded';
        const res = await app.request(new Request(`http://node${o.path ?? '/Account'}`, {
            method, headers, ...(o.form === undefined ? {} : { body: typeof o.form === 'string' ? o.form : new URLSearchParams(o.form) }),
        }));
        return { status: res.status, headers: res.headers, location: res.headers.get('location'), page: await res.text() };
    };
    const off = () => Object.fromEntries(rows(file, "SELECT Key, Value FROM AppSettings WHERE substr(Key, 1, 10) = 'email.off.' ORDER BY Key").map((r) => [String(r['Key']).slice(10), r['Value']]));
    return { file, sessions, call, cookieOf, off };
}
/** The switches of a page: name to whether it is on. */
const switches = (page: string) => Object.fromEntries([...page.matchAll(/<input class="form-check-input" type="checkbox" role="switch" id="mail-(\w+)" name="\1" value="true"( checked[^>]*)?>/g)]
    .map((m) => [m[1]!, m[2] !== undefined]));

test('each of the four roles opens it, saves its own switches and sees them again', async (t) => {
    const { call, cookieOf, off } = setUp(t);
    for (const [i, id] of USERS.entries()) {
        const cookie = cookieOf(id), role = ROLES[i]!;
        const first = await call('GET', cookie, { role });
        assert.equal(first.status, 200, role);
        assert.deepEqual([first.headers.get('content-type'), first.headers.get('cache-control'), first.headers.get('x-frame-options')], ['text/html; charset=utf-8', 'no-cache, no-store', 'SAMEORIGIN']);
        assert.deepEqual(switches(first.page), { lost: true, login: true, summary: true }, role);
        assert.match(first.page, /<input type="hidden" name="shown" value="lost,login,summary">/);
        assert.match(first.page, /<input name="__RequestVerificationToken" type="hidden" value="[^"]+"/);
        assert.ok(first.page.includes('action="/Account?handler=ChangePassword"') && !first.page.includes('/Settings?tab=account'), role);
        assert.ok(first.page.includes('href="/Account"'), 'the user menu leads here');
        assert.ok(!first.page.includes(`user${id}@example.test`));
        const saved = await call('POST', cookie, { role, form: { shown: 'lost,login,summary', login: 'true' } });
        assert.deepEqual([saved.status, saved.location, saved.page], [302, '/Account?success=saved', '']);
        assert.deepEqual(switches((await call('GET', cookie, { role })).page), { lost: false, login: true, summary: false });
        assert.equal(off()[id], 'lost,summary');
    }
    // All on again: nothing is kept
    await call('POST', cookieOf(13), { role: 'Staff', form: { shown: 'lost,login,summary', lost: 'true', login: 'true', summary: 'true' } });
    assert.deepEqual(Object.keys(off()), ['10', '11', '12']);
});

test('the account comes from the session: ids of the request change nothing; no session, no page', async (t) => {
    const { call, cookieOf, off, file, sessions } = setUp(t);
    const form = { shown: 'lost', id: '10', userId: '10', user: '10', 'email.off.10': 'lost' };
    const saved = await call('POST', cookieOf(13), { role: 'Staff', form, path: '/Account?id=10&userId=10' });
    assert.equal(saved.status, 302);
    assert.deepEqual(off(), { 13: 'lost' });
    for (const cookie of [null, 'inv_session=x', 'inv_session=']) {
        for (const method of ['GET', 'POST']) assert.equal((await call(method, cookie, method === 'POST' ? { form } : {})).status, 403, `${method} ${cookie}`);
    }
    // Suspended, and an account made anew with the id of the old one: the session is not its
    const [suspended, gone] = [cookieOf(11), cookieOf(12)];
    sql(file, 'UPDATE Users SET IsActive = 0 WHERE Id = 11');
    sql(file, 'DELETE FROM Users WHERE Id = 12');
    person(file, 12, 2, 'new@example.test');
    sql(file, "UPDATE Users SET CreatedAt = '2026-06-01 00:00:00' WHERE Id = 12");
    for (const cookie of [suspended, gone]) {
        for (const method of ['GET', 'POST']) assert.equal((await call(method, cookie, { role: 'Viewer', ...(method === 'POST' ? { form } : {}) })).status, 403, method);
    }
    const none = createApp(KEY, texts, () => {}, { assets, sessions });
    assert.equal((await none.request(new Request('http://node/Account', { headers: { [KEY_HEADER]: KEY, [ROLES_HEADER]: 'Admin' } }))).status, 503);
    assert.equal((await call('GET', cookieOf(10), { role: null })).status, 403);
    assert.deepEqual(off(), { 13: 'lost' });
});

test('only what was shown and is still on changes; another stored choice stays', async (t) => {
    const { call, cookieOf, off, file } = setUp(t);
    const cookie = cookieOf(12);
    setting(file, 'email.off.12', 'checkout,lost');
    // Shown but switched off by the admin meanwhile (checkout), switched on meanwhile and not shown (login), made up
    await call('POST', cookie, { role: 'Viewer', form: { shown: 'checkout,lost,everything', checkout: 'true', lost: 'true', login: 'true', everything: 'true' } });
    assert.deepEqual(off(), { 12: 'checkout' });
    await call('POST', cookie, { role: 'Viewer', form: { shown: 'lost', login: '' } });
    assert.deepEqual(off(), { 12: 'checkout,lost' });
    // A form without its hidden field, or with a value that is no switch's
    assert.equal((await call('POST', cookie, { role: 'Viewer', form: { lost: 'true' } })).status, 302);
    assert.deepEqual(off(), { 12: 'checkout,lost' });
    assert.equal((await call('POST', cookie, { role: 'Viewer', form: { shown: 'x'.repeat(5_000_000) } })).status, 413);
});

test('software and licences (#459) are there while their module is on; what a person chose stays while it is off', async (t) => {
    const { call, cookieOf, off, file } = setUp(t), cookie = cookieOf(12), role = 'Viewer';
    const without = (await call('GET', cookie, { role })).page;
    assert.ok(!without.includes('mail-software') && !without.includes('Software or licence'));
    setting(file, 'module.software.enabled', 'true');
    const page = (await call('GET', cookie, { role, lang: 'de' })).page;
    assert.deepEqual([switches(page), page.includes('>Software oder Lizenz fällig</label>'), page.includes('value="lost,login,software,summary"')], [{ lost: true, login: true, software: true, summary: true }, true, true]);
    await call('POST', cookie, { role, form: { shown: 'lost,login,software,summary', lost: 'true', login: 'true', summary: 'true' } });
    assert.deepEqual(off(), { 12: 'software' });
    // Switched off by the admin for all, or with its module: another save, and one of a page from before, leave it
    setting(file, 'email.notify.software', 'false');
    assert.deepEqual(Object.keys(switches((await call('GET', cookie, { role })).page)), ['lost', 'login', 'summary']);
    setting(file, 'email.notify.software', 'true');
    setting(file, 'module.software.enabled', 'false');
    await call('POST', cookie, { role, form: { shown: 'lost,login,software,summary', login: 'true', software: 'true', summary: 'true' } });
    assert.deepEqual(off(), { 12: 'lost,software' });
});

test('a form of full size with thousands of names is answered at once', async (t) => {
    const { call, cookieOf, off } = setUp(t);
    const body = `shown=${','.repeat(32_000)}lost${'&'.repeat(32_000)}`;
    assert.ok(body.length > 64_000 && body.length <= 64 * 1024);
    const took = computing();
    assert.equal((await call('POST', cookieOf(13), { role: 'Staff', form: body })).status, 302);
    assert.ok(took() < 3_000, `${took()} ms`); // one look per name of the request took 25 s
    assert.deepEqual(off(), { 13: 'lost' });
});

test('an address that is also one of the other addresses gets everything, so it has no switches; a shared one says so', async (t) => {
    const { call, cookieOf, file, off } = setUp(t);
    const EXTRA = 'The address of this account is listed under More addresses in the settings, so it gets all emails.';
    const SHARED = 'Another account has the same email address: an email arrives as long as it is switched on for one of them.';
    const page = async (id = 13, role = 'Staff') => (await call('GET', cookieOf(id), { role })).page;
    const change = (key: string, value: string) => setting(file, key, value);
    assert.ok(!(await page()).includes(SHARED));
    // Two accounts with one address, as long as the other one gets mails at all
    sql(file, "UPDATE Users SET Email = 'USER13@example.test' WHERE Id = 11");
    for (const [id, role] of [[13, 'Staff'], [11, 'Manager']] as const) {
        const shown = await page(id, role);
        assert.deepEqual([shown.includes(SHARED), switches(shown)], [true, { lost: true, login: true, summary: true }], role);
    }
    change('email.roles', 'Staff');
    assert.ok(!(await page()).includes(SHARED));
    // Listed, in other letters: with a ticked role and without one
    change('email.recipients', 'a@one.test,User13@Example.test');
    for (const roles of ['Staff', 'Admin']) {
        change('email.roles', roles);
        const shown = await page();
        assert.deepEqual([shown.includes(EXTRA), shown.includes(NONE), switches(shown)], [true, false, {}], roles);
        await call('POST', cookieOf(13), { role: 'Staff', form: { shown: 'lost' } });
        assert.deepEqual(off(), {});
    }
    change('module.email.enabled', 'false');
    assert.ok((await page()).includes(NONE));
});

test('without mails for this person one sentence says why; the texts are escaped and in the visitor\'s language', async (t) => {
    const { call, cookieOf, file, off } = setUp(t);
    const cookie = cookieOf(13);
    const says = async (sentence: string) => {
        const { page } = await call('GET', cookie, { role: 'Staff' });
        assert.deepEqual([page.includes(sentence), switches(page), page.includes('id="account-mails"')], [true, {}, false], sentence);
        await call('POST', cookie, { role: 'Staff', form: { shown: 'lost' } });
        assert.deepEqual(off(), {}, sentence);
    };
    const change = (key: string, value: string) => sql(file, 'UPDATE AppSettings SET Value = ? WHERE Key = ?', value, key);
    for (const address of [null, '', 'not-one']) {
        sql(file, 'UPDATE Users SET Email = ? WHERE Id = 13', address);
        await says(NO_ADDRESS);
    }
    change('email.roles', 'Admin'); // no word about the address if no mail would come anyway
    await says(NONE);
    sql(file, "UPDATE Users SET Email = 'user13@example.test' WHERE Id = 13");
    await says(NONE);
    change('email.roles', 'Staff');
    change('module.email.enabled', 'false');
    await says(NONE);
    change('module.email.enabled', 'true');
    for (const key of ['email.notify.lost', 'email.notify.login']) change(key, 'false');
    assert.deepEqual(switches((await call('GET', cookie, { role: 'Staff' })).page), { summary: true });
    change('email.summary.mode', 'off');
    await says(NONE);
    change('email.summary.mode', 'daily');
    const german = (await call('GET', cookie, { role: 'Staff', lang: 'de', path: '/Account?success=saved' })).page;
    for (const text of ['Mein Konto', 'Meine E-Mails', 'Zusammenfassung, täglich um 07:00', 'Passwort ändern', '<div class="alert alert-success" role="status">']) assert.ok(german.includes(text), text);
    const other = (await call('GET', cookie, { role: 'Staff', path: '/Account?success=%3Cb%3Eme%3C%2Fb%3E' })).page;
    assert.ok(!other.includes('alert-success') && !other.includes('<b>me'));
});
