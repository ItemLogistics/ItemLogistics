// The handlers of the Settings page (#65 step 11, modules/settings/{index,handlers,answer}.ts): the list against the route table, who
// may use which and what the others get, how ?handler= is read, the form, the answers against the recorded addresses, the
// fields of a form, the connection of a handler, the 503 when no lock or no turn comes in time, and the 500 after a save.
// Runs on both databases: what keeps a reader out is another lock in each
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hono } from 'hono';
import { SERVER } from '../src/audit/who.ts';
import { timeZones } from '../src/lib/time-zones.ts';
import { get, type Db } from '../src/db/db.ts';
import { setValue, setting as stored } from '../src/lib/settings.ts';
import { done, failed, flag, jsonAnswer, number, SETTINGS_PATH, signInAgain, textOrNull } from '../src/modules/settings/answer.ts';
import { MAX_BACKUP_BYTES } from '../src/modules/settings/database.ts';
import { GET_HANDLERS, POST_HANDLERS, READERS } from '../src/modules/settings/handlers.ts';
import type { Handler, Request, Run } from '../src/modules/settings/types.ts';
import { ROUTES } from '../src/routes/table.ts';
import { HashTurns } from '../src/signin/hash-turns.ts';
import type { Form } from '../src/signin/logout.ts';
import { execute, openDb, POSTGRES } from './any-db.ts';
import { recorded } from './contract-records.ts';
import { timed } from './helpers.ts';
import { texts } from './pages-helpers.ts';
import { rows } from './notify-helpers.ts';
import { settingsApp } from './settings-helpers.ts';
import { sentAgo } from './step7-helpers.ts';

const LOGIN = [302, '/Auth/Login', ''];
const REFUSED = { en: 'Insufficient permissions.', de: 'Keine Berechtigung.' } as const;
const BUSY = 'Signing in is not possible just now. Try again in a minute.';
/** The handlers of the item windows (#83) and of the check place (#9), which a script calls */
const JSON_REFUSAL = ['SetCheckPlace', 'SetItemCategory', 'SetItemLocation', 'SetItemTag', 'TogglePublicItem'];

const seen = async (res: Response): Promise<[number, string | null, string]> => [res.status, res.headers.get('location'), await res.text()];
/** One POST handler "Try" for every role of the page. */
const one = (run: Run, more: Partial<Handler> = {}) => ({ tables: { tabs: [], get: {}, post: { Try: { roles: ['Admin', 'Manager', 'Viewer'], run, ...more } } } });

test('every handler of the page has its line in the route table, which tests/contract reads, and no other', () => {
    const [get, post] = ['GET', 'POST'].map((method) => ROUTES.find((r) => r.method === method && r.pattern === SETTINGS_PATH)!);
    assert.deepEqual(get!.handlers, Object.keys(GET_HANDLERS).sort());
    assert.deepEqual(post!.handlers, Object.keys(POST_HANDLERS).sort());
    assert.deepEqual([get!.handlers!.length, post!.handlers!.length], [6, 35]);
    assert.deepEqual([get!.roles, post!.roles], [READERS.join(','), READERS.join(',')]);
    assert.equal(get!.upload, undefined);
    assert.deepEqual(post!.upload, { handler: 'RestoreBackup', roles: POST_HANDLERS['RestoreBackup']!.roles.join(','), maxBody: MAX_BACKUP_BYTES });
});

test('the role of each handler: who may, and what the others get', async (t) => {
    const { ask } = settingsApp(t);
    for (const [method, handlers] of [['GET', GET_HANDLERS], ['POST', POST_HANDLERS]] as const) for (const [name, handler] of Object.entries(handlers)) {
        assert.equal(handler.refusal === 'json', JSON_REFUSAL.includes(name), name);
        for (const roles of ['Admin', 'Manager', 'Viewer']) for (const lang of ['en', 'de'] as const) {
            const res = await ask(`?handler=${name}`, { method, roles, lang });
            const label = `${name} ${roles} ${lang}`;
            if (handler.roles.includes(roles)) assert.notDeepEqual([res.status, res.headers.get('location')], LOGIN.slice(0, 2), label);
            else if (handler.refusal === 'json') {
                assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
                assert.deepEqual([res.status, await res.json()], [403, { success: false, error: REFUSED[lang] }], label);
            } else assert.deepEqual(await seen(res), LOGIN, label);
        }
    }
    // The roles themselves, as the handlers of the .NET app checked them
    const admins = Object.entries(POST_HANDLERS).filter(([, h]) => h.roles.length === 1).map(([name]) => name).sort();
    assert.deepEqual(admins, ['AddUser', 'ClearHttpsCert', 'ClearNtfyToken', 'DeleteUser', 'EditUser', 'RestoreBackup', 'SaveGeneral',
        'SaveHttps', 'SaveInternet', 'SaveLetsEncrypt', 'SaveModule', 'SaveNotifications', 'SavePublicBaseUrl', 'SavePublicViewSetting',
        'ToggleModule', 'TogglePublicItem', 'ToggleSuspend']);
    assert.deepEqual(Object.entries({ ...GET_HANDLERS, ...POST_HANDLERS }).filter(([, h]) => h.roles.includes('Viewer')).map(([name]) => name).sort(),
        ['ChangePassword', 'LocationsJson']);
    assert.deepEqual(Object.entries(GET_HANDLERS).filter(([, h]) => h.roles.length === 1).map(([name]) => name), ['DownloadBackup', 'RestoreAnswer']);
});

test('?handler=: ignoring case, the first value; a GET name is none for a POST and the other way round', async (t) => {
    const say = (text: string): Handler => ({ roles: ['Admin'], run: () => new Response(text) });
    const { ask } = settingsApp(t, { tables: { tabs: [], get: { Read: say('read') }, post: { Try: say('try') } } });
    const which = async (query: string, method: string): Promise<string> => {
        const text = await (await ask(query, { method })).text();
        return text.startsWith('<!DOCTYPE html>') ? 'page' : text;
    };
    for (const [query, method, want] of [['?handler=try', 'POST', 'try'], ['?HANDLER=TRY', 'POST', 'try'], ['?handler=Try&handler=nope', 'POST', 'try'],
        ['?handler=nope&handler=Try', 'POST', 'page'], ['?handler=Read', 'POST', 'page'], ['?handler=', 'POST', 'page'], ['?handler=constructor', 'POST', 'page'],
        ['?handler=read', 'GET', 'read'], ['?handler=read', 'HEAD', ''], ['?handler=Try', 'GET', 'page']] as const)
        assert.equal(await which(query, method), want, `${method} ${query}`);
});

test('the form: read for a handler that wants it, 413 above 64 KB; a raw one gets the body itself', async (t) => {
    const read = settingsApp(t, one((r) => jsonAnswer({ name: textOrNull(r.form, 'name'), all: [...r.form('name')] })));
    const post = (a: Parameters<typeof read.ask>[1]) => read.ask('?handler=Try', a);
    assert.deepEqual(await (await post({ form: new URLSearchParams([['name', ' a '], ['name', 'b']]) })).json(), { name: ' a ', all: [' a ', 'b'] });
    const multipart = new FormData();
    multipart.append('name', 'c');
    assert.deepEqual(await (await post({ body: multipart })).json(), { name: 'c', all: ['c'] });
    assert.deepEqual(await (await post({ method: 'POST' })).json(), { name: null, all: [] });
    assert.deepEqual(await seen(await post({ form: { name: 'x'.repeat(70_000) } })), [413, null, '']);
    const raw = settingsApp(t, one(async (r) => jsonAnswer({ fields: r.form('name').length, bytes: (await r.c.req.arrayBuffer()).byteLength }), { body: 'raw' }));
    assert.deepEqual(await (await raw.ask('?handler=Try', { body: 'x'.repeat(200_000), headers: { 'Content-Type': 'application/octet-stream' } })).json(),
        { fields: 0, bytes: 200_000 });
});

test('back to a tab: the addresses as recorded, in both languages', () => {
    const t = { en: texts.translator('en'), de: texts.translator('de') };
    const cases = [
        ['add-category-empty', (x: typeof t.en) => failed('categories', x('Category name is required.'))],
        ['add-category-taken', (x: typeof t.en) => failed('categories', x("A category named '{0}' already exists.", 'Tools'))],
        ['add-number-template-no-digits', (x: typeof t.en) => failed('numbers', x('A template ends with its next number, for example K-0001.'))],
        ['delete-category-missing', (x: typeof t.en) => failed('categories', x('Category {0} not found.', 999))],
        ['delete-tag-missing', (x: typeof t.en) => failed('tags', x('Tag {0} not found.', 999))],
    ] as const;
    for (const [id, answer] of cases) for (const lang of ['en', 'de'] as const) {
        const { status, location } = recorded('unsafe-pages-settings', `${id}|admin|${lang}`) as unknown as { status: number; location: string };
        const got = answer(t[lang]);
        assert.deepEqual([got.status, got.headers.get('location'), got.headers.get('content-length')], [status, location, '0'], `${id} ${lang}`);
    }
    assert.equal(failed('modules', 'No & <b>', 'cost').headers.get('location'), '/Settings?tab=modules&error=No%20%26%20%3Cb%3E&section=cost');
    assert.equal(done('tags', t.de('Tag deleted.')).headers.get('location'), '/Settings?tab=tags&success=Schlagwort%20gel%C3%B6scht.');
    assert.equal(done('users', '', 'x').headers.get('location'), '/Settings?tab=users&section=x', 'nothing for an empty value');
    assert.ok(!done('users', 'a\r\nSet-Cookie: x=1').headers.get('location')!.includes('\n'));
});

test('the fields of a form as MVC bound them', () => {
    const values: Record<string, string[]> = { text: [' a ', 'b'], blank: [' \t\u00a0'], empty: ['', 'x'], yes: ['true', 'false'], Yes: [' TRUE '], no: ['False'], on: ['on'],
        five: [' 5 '], big: ['2147483648'], word: ['x'] };
    const form: Form = Object.assign((name: string) => values[name] ?? [], { names: [], files: [] });
    assert.deepEqual(['text', 'blank', 'empty', 'missing'].map((name) => textOrNull(form, name)), [' a ', null, null, null]);
    assert.deepEqual(['yes', 'Yes', 'no', 'on', 'blank', 'missing'].map((name) => flag(form, name)), [true, true, false, null, null, null]);
    assert.deepEqual(['five', 'big', 'word', 'blank', 'missing'].map((name) => number(form, name)), [5, null, null, null, null]);
});

test('signInAgain: the cookie of the sign-in goes, and the sign-in page says why', async () => {
    const app = new Hono();
    app.get('/', () => signInAgain('Password changed & saved.'));
    const res = await app.request('/');
    assert.deepEqual([res.status, res.headers.get('location')], [302, '/Auth/Login?success=Password%20changed%20%26%20saved.']);
    assert.deepEqual(res.headers.getSetCookie(), ['inv_session=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/']);
});

test('a write: one transaction, seen by the reads after it; a mistake in it leaves nothing and is no 503', async (t) => {
    const run: Run = async (r) => {
        const before = stored(r.db, 'k');
        await r.write((db) => setValue(db, 'k', 'v', new Date(r.deps.now())));
        if (r.form('fail').length > 0) await r.write((db) => {
            setValue(db, 'k', 'half', new Date(r.deps.now()));
            throw new Error('a mistake');
        });
        return jsonAnswer({ before: before ?? null, after: stored(r.db, 'k') ?? null, who: r.visitor.username, text: r.t('Settings'),
            users: Number(get(r.db, 'SELECT count(*) AS n FROM Users')!['n']) });
    };
    const { ask, file, lines } = settingsApp(t, one(run));
    assert.deepEqual(await (await ask('?handler=Try', { form: {}, lang: 'de' })).json(), { before: null, after: 'v', who: 'alex', text: 'Einstellungen', users: 3 });
    assert.equal((await ask('?handler=Try', { form: { fail: '1' } })).status, 500);
    assert.deepEqual(rows(file, "SELECT Value FROM AppSettings WHERE Key = 'k'").map((r) => r['Value']), ['v']);
    assert.deepEqual(lines.map((l) => [l.level, l['event']]), [['error', 'settings-after-save'], ['error', undefined]]);
});

test('the connection of a handler only reads, and is closed after its answer, also after a mistake', async (t) => {
    const seenDbs: Db[] = [];
    const { ask, file } = settingsApp(t, one((r) => {
        seenDbs.push(r.db);
        assert.equal(r.db, seenDbs.at(-1), 'one connection');
        if (r.form('fail').length > 0) throw new Error('a mistake');
        assert.throws(() => r.db.prepare('DELETE FROM Users').run(), POSTGRES ? /in a read-only transaction/ : /readonly/);
        return done('users', 'read');
    }));
    assert.equal((await ask('?handler=Try', { form: {} })).status, 302);
    assert.equal((await ask('?handler=Try', { form: { fail: '1' } })).status, 500);
    assert.equal(seenDbs.length, 2);
    for (const db of seenDbs) assert.throws(() => get(db, 'SELECT 1 AS n'), /database is not open/);
    assert.equal(rows(file, 'SELECT Id FROM Users').length, 3);
});

test('a busy database after something was saved is no 503: the visitor is not told to try again, the log says it is saved', async (t) => {
    const ways: Record<string, (r: Request) => Promise<unknown> | void> = {
        write: (r) => r.write((db) => setValue(db, 'k', 'v', new Date(r.deps.now()))),
        // As a function that is given the database, a stock change
        access: (r) => r.deps.db!.write(SERVER, (db) => setValue(db, 'k', 'v', new Date(r.deps.now()))),
        // As a restore
        saved: (r) => r.saved(),
    };
    for (const [name, change] of Object.entries(ways)) {
        const { ask, lines } = settingsApp(t, one(async (r) => {
            await change(r);
            throw Object.assign(new Error('database is locked'), { errcode: 5 });
        }));
        const res = await ask('?handler=Try', { form: {} });
        assert.deepEqual(await seen(res), [500, null, ''], name);
        assert.deepEqual(lines.map((l) => [l.level, l['event']]), [['error', 'settings-after-save'], ['error', undefined]], name);
    }
    // The real one: the store of the sign-ins waits for a lock another program took after the save
    const { ask, file, lines } = settingsApp(t, one(async (r) => {
        await r.write((db) => setValue(db, 'k', 'v', new Date(r.deps.now())));
        const lock = openDb(file);
        try {
            lock.prepare('BEGIN IMMEDIATE').run();
            r.deps.sessions!.keep('token', 'stamp');
        } finally {
            lock.close();
        }
        return done('account', 'saved');
    }));
    assert.equal((await ask('?handler=Try', { form: {} })).status, 500);
    assert.equal(lines[0]!['event'], 'settings-after-save');
    assert.deepEqual(rows(file, "SELECT Value FROM AppSettings WHERE Key = 'k'").map((r) => r['Value']), ['v']);
});

test('the time of a write is what the request has left when the write begins, not when it came', async (t) => {
    const { ask, file } = settingsApp(t, one(async (r) => {
        await new Promise((resolve) => setTimeout(resolve, 150)); // as a hash that waits for its turn
        await r.write((db) => setValue(db, 'k', 'v', new Date(r.deps.now())));
        return done('users', 'saved');
    }));
    // 0.1 s was left when it came. The database is free, so only the time can stop the write
    assert.equal((await ask('?handler=Try', { form: {}, headers: sentAgo(11_900) })).status, 503);
    assert.deepEqual(rows(file, "SELECT * FROM AppSettings WHERE Key = 'k'"), []);
    assert.equal((await ask('?handler=Try', { form: {} })).status, 302, 'enough left');
});

test('the pushes speak the language the page had when the notifications were saved', async (t) => {
    const { ask, file } = settingsApp(t), language = (): unknown[] => rows(file, "SELECT Value FROM AppSettings WHERE Key = 'ntfy.language'").map((r) => r['Value']);
    assert.deepEqual(language(), []);
    for (const lang of ['de', 'en', 'de']) {
        assert.equal((await ask('?handler=SaveNotifications', { form: { ntfyTopic: 'a' }, lang })).status, 302);
        assert.deepEqual(language(), [lang]);
    }
    await ask('?handler=ClearNtfyToken', { form: {}, lang: 'en' });
    assert.deepEqual(language(), ['de'], 'only the save of the card');
});

test('the time zones have their German names on the German page, with the same ids', async (t) => {
    const { ask } = settingsApp(t, { zones: timeZones(null, [{ id: 'Europe/Vienna', display: '(UTC+01:00) Central European Time (Vienna)', de: 'Mitteleuropäische Zeit (Wien)' }]) });
    const zones = async (lang: string): Promise<unknown> => [...(await (await ask('?tab=general', { lang })).text()).matchAll(/<option value="(Europe\/[^"]+)">([^<]+)</g)].map(([, id, name]) => [id, name]);
    assert.deepEqual(await zones('de'), [['Europe/Vienna', '(UTC+01:00) Mitteleuropäische Zeit (Wien)']]);
    assert.deepEqual(await zones('en'), [['Europe/Vienna', '(UTC+01:00) Central European Time (Vienna)']]);
});

test('a database another program holds: 503 in time, nothing written; a request without the app\'s time writes nothing', async (t) => {
    const { ask, file, lines } = settingsApp(t, one(async (r) => {
        await r.write((db) => setValue(db, 'k', 'v', new Date(r.deps.now())));
        return done('users', 'saved');
    }));
    const lock = openDb(file);
    t.after(() => lock.close());
    lock.prepare('BEGIN IMMEDIATE').run();
    // Sent 11 s ago, so one of its 12 s is left
    const took = await timed(4_000, async () => {
        const res = await ask('?handler=Try', { form: {}, headers: sentAgo(11_000) });
        assert.deepEqual([res.status, res.headers.get('content-type'), await res.text()], [503, 'text/plain; charset=utf-8', BUSY]);
    });
    assert.ok(took.every((ms) => ms > 500) && took.at(-1)! < 4_000, `${took.join(', ')} ms`);
    lock.prepare('COMMIT').run();
    assert.equal((await ask('?handler=Try', { form: {}, headers: { 'X-Internal-Sent': '' } })).status, 503);
    assert.deepEqual(rows(file, "SELECT * FROM AppSettings WHERE Key = 'k'"), []);
    assert.deepEqual(lines.map((l) => [l.level, l['event'], l['handler']]), [...took, null].map(() => ['warn', 'settings-busy', 'Try']));
    assert.equal((await ask('?handler=Try', { form: {} })).status, 302, 'free again');
});

test('a database that cannot be read when the module of a handler is checked: the same 503, nothing written', async (t) => {
    const { ask, file, lines } = settingsApp(t);
    const before = rows(file, 'SELECT * FROM AppSettings ORDER BY Key');
    const names = Object.entries(POST_HANDLERS).filter(([, handler]) => handler.module !== undefined).map(([name]) => name);
    assert.equal(names.length, 3);
    // A writer does not stop a reader, a lock of the whole file or of the table does
    const lock = openDb(file);
    try {
        if (lock.postgres === undefined) execute(lock, 'PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE');
        else lock.postgres.own('BEGIN; LOCK TABLE "AppSettings" IN ACCESS EXCLUSIVE MODE').run();
        for (const name of [names[0]!, 'SaveModule']) {
            const res = await ask(`?handler=${name}`, { form: { key: 'cost', currency: 'X' } });
            assert.deepEqual([res.status, res.headers.get('content-type'), await res.text()], [503, 'text/plain; charset=utf-8', BUSY], name);
        }
    } finally {
        lock.close();
    }
    assert.deepEqual(lines.map((l) => [l.level, l['event'], l['handler']]), [['warn', 'settings-busy', names[0]], ['warn', 'settings-busy', 'SaveModule']]);
    assert.deepEqual(rows(file, 'SELECT * FROM AppSettings ORDER BY Key'), before);
});

test('no turn for a password hash: 503 with the text in the visitor\'s language, nothing written', async (t) => {
    const turns = new HashTurns({ atOnce: 1, perSource: 0 });
    let free = (): void => {};
    void turns.run('other', () => new Promise<void>((resolve) => void (free = resolve)));
    const { ask, file } = settingsApp(t, one(async (r) => {
        const hash = await turns.run('me', () => Promise.resolve('hash'));
        await r.write((db) => setValue(db, 'k', hash, new Date(r.deps.now())));
        return done('users', 'saved');
    }));
    const res = await ask('?handler=Try', { form: {}, lang: 'de' });
    assert.deepEqual([res.status, await res.text()], [503, texts.translator('de')(BUSY)]);
    assert.deepEqual(rows(file, "SELECT * FROM AppSettings WHERE Key = 'k'"), []);
    free();
});
