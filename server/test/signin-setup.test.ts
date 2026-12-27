// The first-run setup page in Node (#65 step 8j, signin/pages/setup.ts) on a real createApp and database file: the
// page as recorded from the Razor page, its zones from the list, the form rules as the Razor page checked them, the
// first admin with its rows, its zone and its sign-in written in one transaction, the order of the POST (hash in its
// turn with no lock held, then one write), and two processes sending the form at the same moment.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER } from '../src/app.ts';
import { SERVER } from '../src/audit/who.ts';
import { efDate } from '../src/db/db.ts';
import { NO_ZONES, timeZones, type TimeZones } from '../src/lib/time-zones.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { HashTurns, NoTurn } from '../src/signin/hash-turns.ts';
import type { SignInParts } from '../src/signin/pages/login.ts';
import { createFirst } from '../src/signin/pages/setup.ts';
import { hashPassword, verifyPassword } from '../src/signin/password.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { accessTo, execute, folderOf, type At } from './any-db.ts';
import { ownHeaders } from './contract-records.ts';
import { endsFirst } from './db-helpers.ts';
import { rows, type LogLine } from './notify-helpers.ts';
import { assets, fingerprintLib, shell, texts, type FingerprintRecord } from './pages-helpers.ts';
import { holdLock, NOW, open, signinDb, write } from './signin-helpers.ts';

const KEY = 'setup-test-'.padEnd(43, 'k');
const PASSWORD = 'a long password';
const ZONES = timeZones(null, [{ id: 'America/New_York', display: '(UTC-05:00) Eastern Time (New York)', de: 'Nordamerika Ostküste (New York)' },
    { id: 'Europe/Berlin', display: '(UTC+01:00) Central European Time (Berlin)', de: 'Mitteleuropa (Berlin)' }]);
const EXPECTED = new URL('../../tests/contract/expected/', import.meta.url);
const firstRun = JSON.parse(readFileSync(new URL('first-run.json', EXPECTED), 'utf8')) as Record<string, { fingerprint: FingerprintRecord; names: string[] }>;

/** A database file of this release without accounts, as a fresh install has it. */
function freshDb(t: { after(fn: () => void): void }): At {
    const file = signinDb(t);
    write(file, ['DELETE FROM Users']);
    return file;
}

function setUp(t: { after(fn: () => void): void }, signin: Partial<SignInParts> = {}, options: { db?: boolean; file?: At; zones?: TimeZones } = {}) {
    const file = options.file ?? freshDb(t);
    const lines: LogLine[] = [];
    const log = (level: string, msg: string, fields = {}) => void lines.push({ level, msg, ...fields });
    const hashes: string[] = [];
    const app = createApp(KEY, texts, log, {
        assets, db: options.db === false ? null : accessTo(file), sessions: options.db === false ? null : createSessionStore(file, { now: () => NOW }),
        now: () => NOW, zones: options.zones ?? ZONES, signin: { hash: async (pw) => (hashes.push(pw), hashPassword(pw)), ...signin },
    });
    return { file, app, lines, hashes };
}

const requestHeaders = (lang = 'en', cookie?: string): Record<string, string> => ({
    [KEY_HEADER]: KEY, [CULTURE_HEADER]: lang, ...(cookie === undefined ? {} : { Cookie: cookie }),
    [SHELL_HEADER]: encodeShell({ ...shell({ path: '/Auth/Setup', returnUrl: '%2FAuth%2FSetup', tz: '' }), client: '192.0.2.10' }),
});
const get = (lang = 'en'): Request => new Request('http://node/Auth/Setup', { headers: requestHeaders(lang) });
const post = (form: [string, string][] | Record<string, string>, query = '', cookie?: string): Request => new Request(`http://node/Auth/Setup${query}`, {
    method: 'POST', body: new URLSearchParams(form).toString(),
    headers: { ...requestHeaders('en', cookie), 'Content-Type': 'application/x-www-form-urlencoded' },
});
const account = (extra: Record<string, string> = {}): Record<string, string> =>
    ({ 'Input.Username': 'admin', 'Input.Password': PASSWORD, 'Input.ConfirmPassword': PASSWORD, ...extra });
const users = (file: At) => rows(file, 'SELECT * FROM Users');
const counts = (file: At) => rows(file, `SELECT (SELECT count(*) FROM Users) AS users, (SELECT count(*) FROM ActivityLogs) AS logs,
    (SELECT count(*) FROM Sessions) AS sessions, (SELECT count(*) FROM AppSettings WHERE Key = 'general.timezone') AS zones`)[0];
const selected = (page: string): string[] => [...page.matchAll(/<option value="([^"]*)" selected="selected">/g)].map((m) => m[1]!);

test('GET: the page as recorded in en and de, its zones from the list; once there is an account 302 to /; 503 without the database', async (t) => {
    const { app, file } = setUp(t);
    for (const lang of ['en', 'de']) {
        const res = await app.request(get(lang));
        assert.equal(res.status, 200);
        const page = await res.text();
        assert.deepEqual(fingerprintLib.fingerprint(page, { dropOptions: 'setup-timezone' }).record, firstRun[`setup|anonymous|${lang}`]!.fingerprint, lang);
        if (lang === 'en') {
            assert.deepEqual([...res.headers.keys()].sort(), ownHeaders(firstRun['setup-headers|anonymous|en']!.names));
            assert.equal(res.headers.get('cache-control'), 'no-cache, no-store');
            const options = [...page.matchAll(/<option value="([^"]*)">([^<]*)<\/option>/g)].map((m) => [m[1], m[2]]);
            assert.deepEqual(options, [['', 'Use each viewer&#39;s device time zone'], ['America/New_York', '(UTC-05:00) Eastern Time (New York)'],
                ['Europe/Berlin', '(UTC+01:00) Central European Time (Berlin)']]);
            assert.deepEqual(selected(page), []);
        } else assert.deepEqual([...page.matchAll(/<option value="([^"]+)">([^<]*)<\/option>/g)].map((m) => [m[1], m[2]]),
            [['America/New_York', '(UTC-05:00) Nordamerika Ostküste (New York)'], ['Europe/Berlin', '(UTC+01:00) Mitteleuropa (Berlin)']]);
    }
    const none = await setUp(t, {}, { file, zones: NO_ZONES }).app.request(get());
    assert.equal((await none.text()).match(/<option /g)?.length, 1, 'without a list only the device time zone');
    write(file, ["INSERT INTO Users (Username, PasswordHash, Role, IsActive, CreatedAt) VALUES ('first', 'x', 0, 1, '2026-01-01 00:00:00')"]);
    const done = await app.request(get());
    assert.deepEqual([done.status, done.headers.get('location'), await done.text()], [302, '/', '']);
    assert.equal((await setUp(t, {}, { db: false }).app.request(get())).status, 503);
});

test('POST: the form rules as the Razor page checked them; the form again, with no hash and nothing written', async (t) => {
    const { app, file, hashes } = setUp(t);
    const cases: [[string, string][] | Record<string, string>, RegExp[], string[], string?][] = [
        [{ 'Input.Username': 'ab', 'Input.Email': 'bad', 'Input.FirstName': 'A<b>"', 'Input.LastName': "O'x", 'Input.TimeZoneId': 'Europe/Berlin' }, [
            /id="Input_FirstName" name="Input.FirstName" value="A&lt;b&gt;&quot;" \/>/, /name="Input.LastName" value="O&#39;x" \/>/,
            /<input class="form-control input-validation-error" autocomplete="username"[^>]*value="ab" \/>\s*<span class="text-danger small field-validation-error" data-valmsg-for="Input.Username" data-valmsg-replace="true">Use at least 3 characters\.<\/span>/,
            /<input class="form-control input-validation-error" type="email"[^>]*value="bad" \/>\s*<\/div>/,
            /data-valmsg-for="Input.ConfirmPassword" data-valmsg-replace="true">This field is required\./], ['Europe/Berlin']],
        [account({ 'Input.Username': 'x'.repeat(101) }), [/field-validation-error" data-valmsg-for="Input.Username" data-valmsg-replace="true">Use at most 100 characters\./], []],
        [account({ 'Input.Username': '   ' }), [/value="   " \/>\s*<span class="text-danger small field-validation-error" data-valmsg-for="Input.Username" data-valmsg-replace="true">This field is required\./], []],
        [account({ 'Input.Email': 'a@b@c' }), [/<input class="form-control input-validation-error" type="email"[^>]*value="a@b@c" \/>/], []],
        [account({ 'Input.Email': 'a@b\nc' }), [/<input class="form-control input-validation-error" type="email"/], []],
        [account({ 'Input.Email': '@b' }), [/<input class="form-control input-validation-error" type="email"/], []],
        // MinLength counts the text as sent: "  ab  " passes, white space only is required
        [{ 'Input.Username': '  ab  ', 'Input.Password': ' ', 'Input.ConfirmPassword': ' ' },
            [/name="Input.Username" value="  ab  " \/>\s*<span class="text-danger small field-validation-valid"/,
                /data-valmsg-for="Input.Password" data-valmsg-replace="true">This field is required\./], []],
        [account({ 'Input.ConfirmPassword': `${PASSWORD} `, 'Input.TimeZoneId': 'America/New_York' }),
            [/<\/div>\s*<div class="alert alert-danger">Passwords do not match\.<\/div>\s*<form method="post">/], ['America/New_York']],
        // The zone shown chosen: the value as sent, case ignored; '' the device time zone, white space none, the first of two
        [[['Input.Username', 'ab'], ['Input.TimeZoneId', '']], [], ['']],
        [[['Input.Username', 'ab'], ['Input.TimeZoneId', '  ']], [], []],
        [[['Input.Username', 'ab'], ['Input.TimeZoneId', 'europe/berlin'], ['Input.FirstName', '  ']], [/name="Input.FirstName" value="  " \/>/], ['Europe/Berlin']],
        [[['Input.Username', 'ab'], ['Input.TimeZoneId', 'America/New_York'], ['Input.TimeZoneId', 'Europe/Berlin']], [], ['America/New_York']],
        // bound by the bare names: the values MVC bound, no messages and no error classes
        [{ Username: 'ab', TimeZoneId: 'europe/berlin', FirstName: '  x ', LastName: '  ', Password: 'longenough' },
            [/name="Input.FirstName" value="  x " \/>/, /name="Input.LastName" value="" \/>/, /name="Input.Username" value="ab" \/>/], ['Europe/Berlin']],
        // the query binds too
        [{ 'Input.Username': 'ab' }, [/name="Input.FirstName" value="Q" \/>/], ['Europe/Berlin'], '?Input.FirstName=Q&Input.TimeZoneId=Europe/Berlin'],
    ];
    for (const [form, shown, zones, query] of cases) {
        const res = await app.request(post(form, query));
        const what = JSON.stringify(form);
        assert.equal(res.status, 200, what);
        const page = await res.text();
        for (const pattern of shown) assert.match(page, pattern, what);
        assert.deepEqual(selected(page), zones, what);
        if (!Array.isArray(form) && 'Username' in form) assert.doesNotMatch(page, /field-validation-error|input-validation-error/, what);
        assert.doesNotMatch(page, /value="(a long password|longenough| )"/, 'a password is never written back');
    }
    assert.deepEqual([hashes.length, counts(file)], [0, { users: 0, logs: 0, sessions: 0, zones: 0 }]);
});

test('POST: the first admin, trimmed, with its System row, the zone, a sign-in, and the reload of the zone', async (t) => {
    const { app, file, hashes } = setUp(t);
    const res = await app.request(post(account({ 'Input.Username': '  admin  ', 'Input.FirstName': '  Ada ', 'Input.LastName': '   ',
        'Input.Email': ' ada@example.org ', 'Input.TimeZoneId': ' Europe/Berlin ' }), '', '.AspNetCore.Cookies=old; inv_session=gone'));
    assert.deepEqual([res.status, res.headers.get('location'), await res.text()], [302, '/', '']);
    const cookies = res.headers.getSetCookie();
    assert.equal(cookies.length, 1, 'a .NET cookie is ignored');
    assert.match(cookies[0]!, /^inv_session=[A-Za-z0-9_-]{43}; path=\/; samesite=lax; httponly$/);
    const [user] = users(file);
    assert.deepEqual({ ...user, Id: undefined, PasswordHash: undefined, SecurityStamp: undefined }, {
        Id: undefined, Username: 'admin', FirstName: 'Ada', LastName: null, Email: 'ada@example.org', PasswordHash: undefined, Role: 0,
        IsActive: 1, CreatedAt: efDate(new Date(NOW)), LastLoginAt: null, SecurityStamp: undefined, AccentColor: null,
    });
    assert.match(String(user!['SecurityStamp']), /^[0-9A-F]{32}$/);
    assert.ok(await verifyPassword(String(user!['PasswordHash']), PASSWORD));
    assert.deepEqual(hashes, [PASSWORD]);
    assert.deepEqual(rows(file, 'SELECT UserId, Username, Action, EntityType, EntityId, Details, Timestamp FROM ActivityLogs'), [{
        UserId: user!['Id'], Username: 'admin', Action: 'System', EntityType: null, EntityId: null, Details: 'Initial admin account created',
        Timestamp: efDate(new Date(NOW)),
    }]);
    assert.deepEqual(rows(file, "SELECT Value, UpdatedAt FROM AppSettings WHERE Key = 'general.timezone'"), [{ Value: 'Europe/Berlin', UpdatedAt: efDate(new Date(NOW)) }]);
    const sessions = rows(file, 'SELECT UserId, Persistent, EndedAt FROM Sessions');
    assert.deepEqual(sessions, [{ UserId: user!['Id'], Persistent: 0, EndedAt: null }]);
    assert.deepEqual(rows(file, 'SELECT Name FROM Notifications'), [], 'no "User Login" push');

    // once there is an account: 302 to / without a sign-in, nothing hashed or written
    const again = await app.request(post(account({ 'Input.Username': 'second', 'Input.TimeZoneId': 'America/New_York' })));
    assert.deepEqual([again.status, again.headers.get('location'), again.headers.getSetCookie()], [302, '/', []]);
    assert.deepEqual([hashes.length, counts(file)], [1, { users: 1, logs: 1, sessions: 1, zones: 1 }]);
});

test('POST: a zone outside the list, or any without a list, is not stored and asks for no reload; a stored one is replaced', async (t) => {
    for (const [zone, zones] of [['europe/berlin', ZONES], ['Mars/Olympus', ZONES], ['W. Europe Standard Time', ZONES], ['', ZONES], ['Europe/Berlin', NO_ZONES]] as const) {
        const { app, file } = setUp(t, { hash: async (pw) => `fast:${pw}` }, { zones });
        const res = await app.request(post(account({ 'Input.TimeZoneId': zone })));
        assert.equal(res.status, 302, zone);
        assert.deepEqual(counts(file), { users: 1, logs: 1, sessions: 1, zones: 0 }, zone);
    }
    const { app, file } = setUp(t, { hash: async (pw) => `fast:${pw}` });
    write(file, ["INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('general.timezone', 'UTC', '2026-01-01 00:00:00')"]);
    assert.equal((await app.request(post(account({ 'Input.TimeZoneId': 'America/New_York' })))).status, 302);
    assert.deepEqual(rows(file, "SELECT Value, UpdatedAt FROM AppSettings WHERE Key = 'general.timezone'"), [{ Value: 'America/New_York', UpdatedAt: efDate(new Date(NOW)) }]);
});

test('the hash runs in the turns of the sign-in page with no lock held; no turn or a lock held too long: 503, nothing written', async (t) => {
    const free: boolean[] = [];
    const s = setUp(t, { hash: async (pw) => {
        // a write lock taken now is not blocked by the setup
        const db = accessTo(s.file);
        free.push(await db.write(SERVER, () => true, { deadlineMs: 50 }));
        return `fast:${pw}`;
    } });
    assert.equal((await s.app.request(post(account()))).status, 302);
    assert.deepEqual(free, [true]);

    const none = setUp(t, { turns: { run: () => Promise.reject(new NoTurn()) } as unknown as HashTurns });
    const res = await none.app.request(post(account()));
    assert.deepEqual([res.status, await res.text()], [503, 'Signing in is not possible just now. Try again in a minute.']);
    const locked = setUp(t, { writeMs: 300, turns: new HashTurns() }, { file: none.file });
    const lock = await holdLock(none.file);
    t.after(lock.release);
    assert.equal((await locked.app.request(post(account()))).status, 503);
    await lock.release();
    assert.deepEqual(locked.lines.filter((l) => l['event'] === 'setup-busy').map((l) => l.level), ['warn']);
    assert.deepEqual(counts(none.file), { users: 0, logs: 0, sessions: 0, zones: 0 });
    assert.equal((await locked.app.request(post(account()))).status, 302, 'the setup is still open');
});

test('the write adds no account once Users holds one, whatever the page read before: nothing written, no sign-in', (t) => {
    const file = signinDb(t);
    const before = counts(file);
    const db = open(file);
    try {
        execute(db, 'BEGIN IMMEDIATE');
        const token = createFirst(db, { username: 'late', firstName: null, lastName: null, email: null, passwordHash: 'x', zone: 'Europe/Berlin' }, [], NOW, NOW);
        execute(db, 'COMMIT');
        assert.equal(token, null);
    } finally {
        db.close();
    }
    assert.deepEqual(counts(file), before);
    assert.equal(users(file).some((u) => u['Username'] === 'late'), false);
});

test('two processes send the form at the same moment, 50 times on one database each: exactly one admin, both answers 302 to /', async (t) => {
    const child = fileURLToPath(new URL('signin-setup-child.ts', import.meta.url));
    const start = (name: string) => {
        const proc = spawn(process.execPath, [child, name], { stdio: ['pipe', 'pipe', 'inherit'] });
        endsFirst(t, { kill: () => void proc.kill(), exited: new Promise((resolve) => proc.once('exit', (code, signal) => resolve({ code, signal }))) });
        const lines = createInterface({ input: proc.stdout! })[Symbol.asyncIterator]();
        return {
            async say(line: string): Promise<string> {
                proc.stdin!.write(`${line}\n`);
                const next = await lines.next();
                if (next.done === true) throw new Error(`${name} ended`);
                return next.value;
            },
            end: () => proc.stdin!.end(),
        };
    };
    const [one, two] = [start('first-one'), start('first-two')];
    for (let round = 0; round < 50; round++) {
        // The database goes with its round: 50 of PostgreSQL at once are half a gigabyte, in the memory all tests share in the CI
        const ends: (() => void)[] = [];
        try {
            const file = freshDb({ after: (end) => void ends.push(end) });
            assert.deepEqual(await Promise.all([one, two].map((process) => process.say(`open ${JSON.stringify([file, folderOf(file)])}`))), ['ready', 'ready']);
            const answers = (await Promise.all([one.say('go'), two.say('go')])).map((a) => JSON.parse(a) as {
                status: number; location: string | null; cookies: string[]; body: string; });
            assert.deepEqual(answers.map((a) => [a.status, a.location, a.body]), [[302, '/', ''], [302, '/', '']], `round ${round}`);
            assert.deepEqual(answers.map((a) => a.cookies.length).sort(), [0, 1], `round ${round}: one sign-in`);
            assert.deepEqual(counts(file), { users: 1, logs: 1, sessions: 1, zones: 1 }, `round ${round}`);
            const [user] = users(file);
            const winner = answers.findIndex((a) => a.cookies.length === 1) === 0 ? 'first-one' : 'first-two';
            assert.equal(user!['Username'], winner, `round ${round}: the account of the answer with the sign-in`);
            assert.deepEqual(await Promise.all([one.say('leave'), two.say('leave')]), ['left', 'left']);
        } finally {
            for (const end of ends) end();
        }
    }
    one.end();
    two.end();
});
