// The accent colour of an account (#199): the key from the database to the first tag of a page, the icon of the tab, the
// card of "My Account" and its save. The colours are checked in brand.test.ts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { ACCENTS, accentNamed, accentOf, saveAccent } from '../src/accounts/accent.ts';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { SERVER } from '../src/audit/who.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { terminalPage } from '../src/modules/terminal/view.ts';
import { publicPage } from '../src/modules/public-view/view.ts';
import { ACCENT_ICONS } from '../src/pages/assets.ts';
import { encodeShell, parseShell, SHELL_HEADER } from '../src/pages/context.ts';
import { html } from '../src/pages/html.ts';
import { layout } from '../src/pages/layout/index.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { person } from './mail-helpers.ts';
import { notifyDb, NOW, rows, sql } from './notify-helpers.ts';
import { assets, context, REPOSITORY_WEBROOT, shell, texts } from './pages-helpers.ts';

const file = (name: string): string => readFileSync(join(REPOSITORY_WEBROOT, name), 'utf8');

test('a key is one of the list exactly; what is stored and unknown shows as petrol', () => {
    for (const accent of ACCENTS) assert.deepEqual([accentNamed(accent), accentOf(accent)], [accent, accent]);
    for (const other of [null, undefined, '', 'Blue', ' blue', 'pink', '#234b85', 'blue"', 7, {}, ['blue'], 'toString'])
        assert.deepEqual([accentNamed(other), accentOf(other)], [null, 'petrol'], String(other));
    const signed = shell({ user: { accent: 'berry' } });
    assert.equal(parseShell(signed).user!.accent, 'berry');
    assert.equal(parseShell({ ...signed, user: { ...signed.user, accent: 'berry" onload="x' } }).user!.accent, 'petrol');
});

test('the icons of the tab are one drawing, each on the light main colour of its accent', () => {
    const drawing = file('favicon.svg'), css = file('css/accents.css');
    const fill = (accent: string): string => new RegExp(`\\n\\[data-accent="${accent}"\\] \\{[^}]*--il-fill:\\s*(#[0-9a-f]{6});`).exec(css)![1]!.toUpperCase();
    assert.equal(drawing.split(fill('petrol')).length, 2);
    assert.deepEqual([...ACCENT_ICONS], ACCENTS.slice(1).map((accent) => `/favicon-${accent}.svg`).sort());
    for (const accent of ACCENTS.slice(1)) assert.equal(file(`favicon-${accent}.svg`), drawing.replace(fill('petrol'), fill(accent)), accent);
});

test('the first tag of a page and its icon have the colour, on the Terminal too; petrol and a page without a sign-in have neither', () => {
    const start = (page: string) => ({ tag: /<html [^>]*>/.exec(page)![0], icon: /<link rel="icon" type="image\/svg\+xml" href="([^"?]+)\?v=[\w-]{43}">/.exec(page)![1] });
    const pages = (accent: (typeof ACCENTS)[number]) => {
        const ctx = context({ user: { accent }, lang: 'de' });
        return [layout(ctx, { title: 'x', active: null, body: html`` }), terminalPage(ctx)].map((page) => page.toString());
    };
    for (const accent of ACCENTS.slice(1)) for (const page of pages(accent)) {
        assert.deepEqual(start(page), { tag: `<html lang="de" data-accent="${accent}">`, icon: `/favicon-${accent}.svg` });
        // What a device keeps of the installed app stays petrol
        assert.ok(page.includes('<meta name="theme-color" content="#0f5561">') && page.includes('/img/apple-touch-icon.png'));
    }
    const petrol = [...pages('petrol'), layout(context({ lang: 'de' }), { title: 'x', active: null, body: html`` }).toString()];
    for (const page of petrol) assert.deepEqual(start(page), { tag: '<html lang="de">', icon: '/favicon.svg' });
    // The public page is the same for everybody, also for whoever is signed in
    assert.doesNotMatch(publicPage(context({ user: { accent: 'blue' }, lang: 'de' }), [], new Date(NOW)).toString(), /data-accent|favicon-|accents\.css/);
});

// ---- The card and its save ----

const KEY = 'accent-test-'.padEnd(43, 'k');
const ROLES = ['Admin', 'Manager', 'Viewer', 'Staff'];
const USERS = [10, 11, 12, 13];

function setUp(t: { after(fn: () => void): void }) {
    const db = notifyDb(t);
    USERS.forEach((id, role) => person(db, id, role, `user${id}@example.test`));
    const sessions = createSessionStore(db, { now: () => NOW });
    const app = createApp(KEY, texts, () => {}, { assets, sessions, db: dbAccess(db), now: () => NOW });
    const tokenOf = (userId: number): string => sessions.start({ userId, username: `user${userId}`, persistent: false, replaces: [] })!;
    const call = async (method: string, token: string | null, role: string, o: { form?: Record<string, string>; path?: string; lang?: string } = {}) => {
        const accent = token === null ? 'petrol' : sessions.check(token)?.accent ?? 'petrol';
        const res = await app.request(new Request(`http://node${o.path ?? '/Account'}`, {
            method, headers: {
                [KEY_HEADER]: KEY, [CULTURE_HEADER]: o.lang ?? 'en', [ROLES_HEADER]: role, [SHELL_HEADER]: encodeShell(shell({ user: { accent }, path: '/Account' })),
                ...(token === null ? {} : { Cookie: `inv_session=${token}` }),
            }, ...(o.form === undefined ? {} : { body: new URLSearchParams(o.form) }),
        }));
        return { status: res.status, location: res.headers.get('location'), page: await res.text() };
    };
    const stored = () => Object.fromEntries(rows(db, 'SELECT Id, AccentColor FROM Users WHERE Id >= 10 ORDER BY Id').map((r) => [Number(r['Id']), r['AccentColor']]));
    const others = () => rows(db, 'SELECT Id, Username, Email, PasswordHash, Role, IsActive, CreatedAt, LastLoginAt, SecurityStamp FROM Users ORDER BY Id');
    return { db, sessions, tokenOf, call, stored, others };
}
const SAVE = '/Account?handler=Accent';
const chosen = (page: string) => [...page.matchAll(/<input class="form-check-input" type="radio" name="accent" value="(\w+)"( checked[^>]*)?>/g)].map((m) => [m[1], m[2] !== undefined]);

test('every role finds the seven colours and saves its own; nobody is signed out, and the other accounts keep theirs', async (t) => {
    const { sessions, tokenOf, call, stored, others } = setUp(t);
    const was = others(), want: Record<number, unknown> = { 10: null, 11: null, 12: null, 13: null };
    for (const [i, id] of USERS.entries()) {
        const token = tokenOf(id), role = ROLES[i]!, accent = ACCENTS[i + 1]!;
        const first = await call('GET', token, role);
        assert.equal(first.status, 200, role);
        assert.deepEqual(chosen(first.page), ACCENTS.map((a) => [a, a === 'petrol']), role);
        const form = first.page.slice(first.page.indexOf('id="account-accent"'), first.page.indexOf('</form>', first.page.indexOf('id="account-accent"')));
        assert.match(form, /<input name="__RequestVerificationToken" type="hidden" value="[^"]+"/);
        const saved = await call('POST', token, role, { path: SAVE, form: { accent, id: '10', userId: '10' } });
        assert.deepEqual([saved.status, saved.location, saved.page], [302, '/Account?success=saved', '']);
        want[id] = accent;
        assert.deepEqual(stored(), want, role);
        assert.equal(sessions.check(token)?.accent, accent, 'the sign-in goes on, and the next page has the colour');
        const next = (await call('GET', token, role)).page;
        assert.deepEqual(chosen(next), ACCENTS.map((a) => [a, a === accent]));
        assert.ok(next.includes(`<html lang="en" data-accent="${accent}">`));
    }
    assert.deepEqual(others(), was, 'nothing else of the accounts changed');
    // Back to petrol: nothing is kept
    assert.equal((await call('POST', tokenOf(13), 'Staff', { path: SAVE, form: { accent: 'petrol' } })).status, 302);
    assert.deepEqual(stored(), { ...want, 13: null });
    const german = (await call('GET', tokenOf(13), 'Staff', { lang: 'de' })).page;
    for (const text of ['Akzentfarbe', 'Petrol', 'Blau', 'Violett', 'Beere', 'Kupfer', 'Grün', 'Schiefer']) assert.ok(german.includes(text), text);
});

test('a colour that is not on the list, none at all, and a visitor without an account change nothing', async (t) => {
    const { db, tokenOf, call, stored } = setUp(t);
    const token = tokenOf(12);
    await call('POST', token, 'Viewer', { path: SAVE, form: { accent: 'slate' } });
    const kept = { 10: null, 11: null, 12: 'slate', 13: null };
    for (const form of [{ accent: 'pink' }, { accent: 'Blue' }, { accent: '' }, { accent: '#234b85' }, { shown: 'lost' }] as Record<string, string>[])
        assert.equal((await call('POST', token, 'Viewer', { path: SAVE, form })).status, 400, JSON.stringify(form));
    assert.equal((await call('POST', token, 'Viewer', { path: SAVE, form: { accent: 'x'.repeat(100_000) } })).status, 413);
    // The form of the emails does not touch it
    assert.equal((await call('POST', token, 'Viewer', { form: { shown: '', accent: 'blue' } })).status, 302);
    assert.deepEqual(stored(), kept);
    assert.equal((await call('POST', null, 'Viewer', { path: SAVE, form: { accent: 'blue' } })).status, 403);
    sql(db, 'UPDATE Users SET IsActive = 0 WHERE Id = 12');
    assert.equal((await call('POST', token, 'Viewer', { path: SAVE, form: { accent: 'blue' } })).status, 403);
    assert.equal(await dbAccess(db).write(SERVER, (d) => saveAccent(d, 12, 'blue')), false, 'suspended between the check and the write');
    assert.deepEqual(stored(), kept);
});

test('a colour in the database this release does not know shows as petrol', async (t) => {
    const { db, sessions, tokenOf, call } = setUp(t);
    sql(db, "UPDATE Users SET AccentColor = 'gold' WHERE Id = 10");
    const token = tokenOf(10);
    assert.equal(sessions.check(token)!.accent, 'petrol');
    const { page } = await call('GET', token, 'Admin');
    assert.ok(page.includes('<html lang="en">'));
    assert.deepEqual(chosen(page)[0], ['petrol', true]);
});
