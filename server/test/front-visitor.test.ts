// Who the visitor is (src/front/visitor.ts, #65 step 12): the language, the sign-in, the roles, the answers of a
// refusal, and the headers the app gets. The expected values are those the .NET server gave (its recorded front door,
// and a probe of ToTitleCase and of the request localization of .NET 11).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Context } from 'hono';
import { createApp, KEY_HEADER } from '../src/app.ts';
import type { FrontCall } from '../src/front/pipeline.ts';
import {
    accountKey, appHeaders, checkVisitor, chooseLanguage, decodedPath, isBelow, requestLanguage, shellOf, titleCase, withoutInternalHeaders,
} from '../src/front/visitor.ts';
import { sentMsAgo } from '../src/visitor.ts';
import { decodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { ROLES } from '../src/signin/rules.ts';
import { call, cookieOf, NOBODY, OTHER_METHOD, parts, route, seen, signedInAs, signIn, TABLES, UNKNOWN, type CallOptions } from './front-call-helpers.ts';
import { texts } from './pages-helpers.ts';
import { ALEX, holdLock, KIM, open, SAM, sessions, signinDb, write } from './signin-helpers.ts';

const SIDE = { key: 'front-test-'.padEnd(43, 'k'), build: '0a1b2c3d' };
const REFUSED = { status: 401, location: null, body: '' };

test('the path is decoded once, but for %2F; a folder ends at a slash', () => {
    for (const [raw, path] of [['/Re%70orts', '/Reports'], ['/%2552', '/%52'], ['/a%2Fb%2fc', '/a%2Fb%2fc'], ['/%C3%A4%2F%C3', '/ä%2F%C3'], ['/%ZZ%', '/%ZZ%']])
        assert.equal(decodedPath(raw!), path);
    for (const path of ['/api', '/api/x', '/API/X']) assert.ok(isBelow(path, '/api'), path);
    for (const path of ['/apix', '/ap', '/', '/x/api', '/api%2Fx']) assert.ok(!isBelow(path, '/api'), path);
});

test('the language: the cookie, then Accept-Language, then English; the Public API in English', () => {
    const culture = (value: string): Record<string, string> => ({ Cookie: `a=b; .AspNetCore.Culture=${encodeURIComponent(value)}` });
    const cases: [Record<string, string>, string][] = [
        [{}, 'en'], [{ 'Accept-Language': 'de' }, 'de'], [{ 'Accept-Language': 'DE' }, 'de'], [{ 'Accept-Language': 'de-AT' }, 'de'],
        [{ 'Accept-Language': 'fr' }, 'en'], [{ 'Accept-Language': 'fr, de;q=0.5' }, 'de'], [{ 'Accept-Language': 'en;q=0.4, de;q=0.9' }, 'de'],
        [{ 'Accept-Language': 'de;q=0.4, en;q=0.9' }, 'en'], [{ 'Accept-Language': 'en, de' }, 'en'], [{ 'Accept-Language': '*' }, 'en'],
        // Only the first three entries count, and what is no entry is passed over
        [{ 'Accept-Language': 'fr, es, it, de' }, 'en'], [{ 'Accept-Language': 'fr, es, de' }, 'de'], [{ 'Accept-Language': ';;q=x' }, 'en'],
        [{ 'Accept-Language': 'en;q=1.5, de;q=0.1' }, 'de'], [{ 'Accept-Language': 'en;q=x, de' }, 'de'], [{ 'Accept-Language': 'en;q=0.123456789, de;q=0.1' }, 'de'],
        // Only the regions .NET knows for German, and no script
        ...['AT', 'BE', 'CH', 'DE', 'IT', 'LI', 'LU', 'at'].map((region): [Record<string, string>, string] => [{ 'Accept-Language': `de-${region}` }, 'de']),
        ...['de-US', 'de-Latn-DE', 'de-', 'deutsch', 'de-ATT'].map((name): [Record<string, string>, string] => [{ 'Accept-Language': name }, 'en']),
        [{ 'Accept-Language': 'en-GB, de;q=0.5' }, 'en'], [{ 'Accept-Language': 'english, de;q=0.5' }, 'de'],
        [culture('c=de|uic=de'), 'de'], [{ Cookie: '.AspNetCore.Culture=c=de|uic=de' }, 'de'], [culture('c=de-CH|uic=de-CH'), 'de'], [culture('c=de|uic='), 'de'],
        [{ ...culture('c=en|uic=en'), 'Accept-Language': 'de' }, 'en'], [{ ...culture('c=fr|uic=fr'), 'Accept-Language': 'de' }, 'de'],
        [{ ...culture('de'), 'Accept-Language': 'de' }, 'de'], [culture('c=de'), 'en'], [culture('uic=de'), 'en'], [culture('c=en|uic=de'), 'de'],
        [{ ...culture('c=de|uic=fr'), 'Accept-Language': 'de' }, 'en'], [culture('uic=de|c=de'), 'en'], [culture('c=de|uic=de|x'), 'en'],
    ];
    for (const [headers, language] of cases) assert.equal(requestLanguage('/Auth/Login', new Headers(headers)), language, JSON.stringify(headers));
    for (const path of ['/api/v1', '/API/V1/consumables']) assert.equal(requestLanguage(path, new Headers({ 'Accept-Language': 'de' })), 'en');
    assert.equal(requestLanguage('/api/v10', new Headers({ 'Accept-Language': 'de' })), 'de');
    // The step looks at the decoded path
    for (const [path, language] of [['/%61pi/vendors', 'de'], ['/%61pi/v1/consumables', 'en']] as const) {
        const asked = call({ path, headers: { 'Accept-Language': 'de' }, language: 'fr' });
        assert.equal(chooseLanguage(asked, parts(null)), null);
        assert.equal(asked.language, language, path);
    }
});

test('a long Accept-Language is read in one go', () => {
    const header = (length: number): Headers => new Headers({ 'Accept-Language': `${'a'.repeat(length)}@` });
    // Forty times the length may take far more than forty times as long on a busy machine, but not the 1600 times of reading it anew from every letter
    const time = (length: number): number => Math.min(...Array.from({ length: 5 }, () => {
        const [headers, started] = [header(length), performance.now()];
        assert.equal(requestLanguage('/', headers), 'en');
        return performance.now() - started;
    }));
    time(4_000);
    const [short, long] = [time(4_000), time(160_000)];
    assert.ok(long < 400 * Math.max(short, 0.01), `${short} ms, ${long} ms`);
    for (const text of ['a;'.repeat(16_000), 'a@'.repeat(16_000)]) assert.equal(requestLanguage('/', new Headers({ 'Accept-Language': text })), 'en');
});

test('the cookie inv_session signs in, however it is written; anything that is no token is no cookie', async (t) => {
    const file = signinDb(t);
    const token = signIn(file);
    const p = parts(file);
    const check = p.sessions!.check;
    let asked = 0;
    const counted = parts(file, { sessions: { ...p.sessions!, check: (given) => { asked++; return check(given); } } });
    const signedIn = [`inv_session=${token}`, `INV_SESSION=${token}`, `inv_session=${NOBODY}; inv_session=${token}`, `a=b ;  inv_session=${token} ; c`,
        `inv_session=${token}; .AspNetCore.Cookies=CfDJ8rubbish`];
    for (const cookie of signedIn) {
        const asker = call({ match: route('GET /Account'), headers: { Cookie: cookie } });
        assert.equal(checkVisitor(asker, counted), null, cookie);
        assert.equal(asker.user?.username, 'alex');
    }
    assert.equal(asked, signedIn.length);
    // In the right shape but not one the store knows: asked and refused
    for (const cookie of [`inv_session=${NOBODY}`, `inv_session=${token}; inv_session=${NOBODY}`])
        assert.deepEqual(await seen(await checkVisitor(call({ match: route('GET /api/vendors'), headers: { Cookie: cookie } }), counted)), REFUSED, cookie);
    // Not a token at all, or the cookie of the server before: the store is not asked
    asked = 0;
    for (const cookie of ['', `inv_session=${token.slice(1)}`, `inv_session=${token}A`, `inv_session="${token}"`, `inv_session=${token.slice(1)}!`, 'inv_session=',
        '.AspNetCore.Cookies=CfDJ8rubbish'])
        assert.deepEqual(await seen(await checkVisitor(call({ match: route('GET /api/vendors'), headers: { Cookie: cookie } }), counted)), REFUSED, cookie);
    assert.equal(asked, 0);
    assert.deepEqual(counted.lines, []);
});

test('an ended sign-in, a suspended account and a new stamp count no more at the next request', async (t) => {
    const file = signinDb(t);
    const p = parts(file);
    const [ended, suspended, changed] = [signIn(file), signIn(file, SAM), signIn(file)];
    const ask = async (token: string): Promise<unknown> => seen(await checkVisitor(call({ match: route('GET /api/vendors'), headers: cookieOf(token) }), p));
    for (const token of [ended, suspended, changed]) assert.equal(await ask(token), null);
    p.sessions!.end([ended]);
    write(file, ['UPDATE Users SET IsActive = 0 WHERE Id = ?', SAM.id]);
    assert.deepEqual([await ask(ended), await ask(suspended), await ask(changed)], [REFUSED, REFUSED, null]);
    write(file, ['UPDATE Users SET SecurityStamp = ? WHERE Id = ?', 'S2', ALEX.id]);
    assert.deepEqual(await ask(changed), REFUSED);
    assert.throws(() => signIn(file, KIM));
});

test('a visitor who is not signed in goes to the sign-in page and back, a script gets 401', async () => {
    const p = parts(null);
    const to = async (options: CallOptions): Promise<unknown> => (await seen(await checkVisitor(call({ match: route('GET /Account'), ...options }), p)));
    const page = (location: string): unknown => ({ status: 302, location, body: '' });
    for (const [path, query, back] of [
        ['/Account', '?tab=a%20b&x=%C3%A4', '%2FAccount%3Ftab%3Da%2520b%26x%3D%25C3%25A4'], ['/rEPORTS/', '', '%2FrEPORTS%2F'], ['/Reports', '?', '%2FReports%3F'],
        ['/Re%70orts', '?a=1', '%2FReports%3Fa%3D1'], ['/guide/..%2finternal%2fhealth', '', '%2Fguide%2F..%252finternal%252fhealth'],
        ['/Reports', '?a=%ZZ&b=%', '%2FReports%3Fa%3D%25ZZ%26b%3D%25'], ['/a%20b%C3%A4', '', '%2Fa%2520b%25C3%25A4'], ['/apix', '', '%2Fapix'],
    ] as const) assert.deepEqual(await to({ path, query }), page(`http://shop.test/Auth/Login?ReturnUrl=${back}`), path);
    // The address the visitor sees, as the headers of a proxy give it
    assert.deepEqual(await to({ address: { scheme: 'https', host: 'inventar.example.test:8443' } }),
        page('https://inventar.example.test:8443/Auth/Login?ReturnUrl=%2FAccount'));
    for (const path of ['/api/vendors', '/API/vendors', '/%61pi/vendors']) assert.deepEqual(await to({ path }), REFUSED, path);
});

test('every route of both tables: open to the roles it names, closed to every other and to nobody', async (t) => {
    const file = signinDb(t);
    const token = signIn(file);
    const p = parts(file);
    for (const entry of TABLES) {
        const api = entry.pattern.startsWith('/api/');
        const name = `${entry.method} ${entry.pattern}`;
        const outcome = async (headers: Record<string, string>): Promise<unknown> => {
            const answer = await seen(await checkVisitor(call({ match: { kind: 'route', entry, path: entry.pattern }, headers }), p));
            return answer === null ? 'open' : `${answer.status} ${answer.location?.replace(/\?.*/, '') ?? ''}`.trim();
        };
        assert.equal(await outcome({}), entry.roles === null ? 'open' : api ? '401' : '302 http://shop.test/Auth/Login', name);
        for (const [number, role] of ROLES.entries()) {
            write(file, ['UPDATE Users SET Role = ? WHERE Id = ?', number, ALEX.id]);
            const open = entry.roles === null || entry.roles === '*' || entry.roles.split(',').includes(role);
            assert.equal(await outcome(cookieOf(token)), open ? 'open' : api ? '403' : '302 /Auth/Login', `${name} ${role}`);
        }
    }
    // The whole name counts
    for (const role of ['Man', 'Admin,Manager', 'admin', '']) {
        const p = parts(null, { sessions: { check: () => signedInAs(role) } as never });
        assert.equal((await checkVisitor(call({ match: route('GET /api/forecast'), headers: cookieOf(NOBODY) }), p))?.status, 403, role);
    }
    // A role this release does not know opens only what every sign-in may use
    write(file, ['UPDATE Users SET Role = 9 WHERE Id = ?', ALEX.id]);
    assert.equal(await checkVisitor(call({ match: route('GET /api/vendors'), headers: cookieOf(token) }), p), null);
    assert.equal((await checkVisitor(call({ match: route('GET /api/forecast'), headers: cookieOf(token) }), p))?.status, 403);
});

test('an unknown path and a method a path does not take need no sign-in; without a match nothing passes', async () => {
    for (const match of [UNKNOWN, OTHER_METHOD]) assert.equal(await checkVisitor(call({ match, path: '/api/x' }), parts(null)), null);
    assert.equal((await checkVisitor(call({ match: null }), parts(null)))?.status, 503);
});

test('a locked database: 503 where a sign-in is needed, the sign-in and its cookie stay', async (t) => {
    const file = signinDb(t, { wal: false });
    const token = signIn(file);
    const before = sessions(file);
    const p = parts(file);
    const holder = open(file);
    holder.exec('BEGIN EXCLUSIVE');
    try {
        const asker = call({ match: route('GET /Account'), headers: cookieOf(token), language: 'de' });
        const answer = (await checkVisitor(asker, p))!;
        assert.deepEqual([answer.status, Object.fromEntries(answer.headers)],
            [503, { 'retry-after': '5', 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' }]);
        assert.equal(await answer.text(), 'Anmelden ist gerade nicht möglich. In einer Minute noch einmal versuchen.');
        assert.deepEqual([asker.user, asker.signInUnknown], [null, true]);
        assert.deepEqual(p.lines.map((l) => [l.level, l.fields['event']]), [['warn', 'sign-in-not-checked']]);
        assert.ok(!JSON.stringify(p.lines).includes(token));
    } finally {
        holder.exec('ROLLBACK');
        holder.close();
    }
    assert.deepEqual(sessions(file), before);
    assert.equal(await checkVisitor(call({ match: route('GET /Account'), headers: cookieOf(token) }), p), null);
});

test('another program that writes does not stop the check', async (t) => {
    const file = signinDb(t);
    const token = signIn(file);
    const { gone } = await holdLock(file, 200);
    assert.equal(await checkVisitor(call({ match: route('GET /Account'), headers: cookieOf(token) }), parts(file)), null);
    await gone;
});

test('a store that fails or is not there: 503 only for who has a sign-in to check, open routes go on', async () => {
    const broken = parts(null, { sessions: { check: () => { throw new Error('disk I/O error'); } } as never });
    for (const p of [broken, parts(null)]) {
        assert.equal((await checkVisitor(call({ match: route('GET /api/vendors'), headers: cookieOf(NOBODY) }), p))?.status, 503);
        assert.equal((await checkVisitor(call({ match: route('GET /api/vendors') }), p))?.status, 401);
        const open = call({ match: route('GET /Offline'), headers: cookieOf(NOBODY), user: signedInAs('Admin') });
        assert.equal(await checkVisitor(open, p), null);
        assert.deepEqual([open.user, open.signInUnknown], [null, true]);
    }
    assert.deepEqual(broken.lines.map((l) => l.level), ['error', 'error']);
});

test('the name in the user menu, as ToTitleCase writes the lower-cased name', () => {
    for (const [name, shown] of [
        ["O'NEIL mcdonald", "O'neil Mcdonald"], ['van der berg', 'Van Der Berg'], ['ß STRAẞE großmann', 'ß Straße Großmann'], ['3com 2ND x4y', '3Com 2Nd X4y'],
        ['DJ IJ nj', 'Dj Ij Nj'], ['ÄRGER élan ØRSTED', 'Ärger Élan Ørsted'], ['ǆungla ﬁn ŉa', 'ǅungla ﬁn ŉa'], ['anna-lena smith_jones a.b.', 'Anna-Lena Smith_Jones A.B.'],
        ['"x" l’été d\'arc', '"X" L’Été D\'arc'], ['İpek ılgaz IŞIK', 'Ipek Ilgaz Işik'], ['ΟΔΥΣΣΕΥΣ σας', 'Οδυσσευσ Σας'], ['иван 李 小龙', 'Иван 李 小龙'],
        ['max   von   x', 'Max   Von   X'], ['<b>a</b> &amp; "c"', '<B>A</B> &Amp; "C"'], ['H-Login.name', 'H-Login.Name'], ['', ''],
        ['ſam a\u0301b a\u00adb', 'Sam A\u0301b A\u00adB'], ['ǉ ǌ ǳ ᾳ', 'ǈ ǋ ǲ ᾼ'], ['𐐨𐐩', '𐐀𐐩'],
    ]) assert.equal(titleCase(name!), shown);
});

test('the account key: the id and the ticks of its creation, for every way a date is stored', () => {
    for (const [userId, createdAt, key] of [
        [7, '2026-01-01 00:00:00', '7-8de48c8b4f80000'], [8, '2026-01-02 03:04:05.1234567', '8-8de49ab96c9d707'], [9, '2026-01-02 03:04:05.5', '9-8de49ab97034bc0'],
        [10, '2026-01-02T03:04:05Z', '10-8de49ab96b70080'], [11, '2026-01-02T03:04:05.123+02:00', '11-8de499ad340f530'],
    ] as const) assert.equal(accountKey({ userId, createdAt }), key);
});

const page = (options: CallOptions = {}): FrontCall => call({ match: route('GET /Account'), user: signedInAs('Staff'), ...options });

test('the frame of a page gets the request, the sign-in and the time zone as it is now', (t) => {
    const file = signinDb(t);
    const p = parts(file);
    const user = signedInAs('Staff');
    const shell = shellOf(page({ path: '/acc%6funt', query: '?Tab=a+b&success=Saved&error=x&importResult=1&n=%C3%A4&x', user, address: { scheme: 'https', host: 'shop.test:81' } }), p, SIDE);
    assert.match(shell.trace, /^[0-9A-V]{13}:[0-9A-F]{8}$/);
    assert.deepEqual({ ...shell, trace: '', zone: '' }, {
        v: 1, path: '/account', returnUrl: '%2Faccount%3FTab%3Da%2520b%26n%3D%25C3%25A4%26x%3D', https: true, host: 'shop.test:81', client: '203.0.113.7',
        trace: '', year: new Date().getFullYear(), tz: '', zone: '', sw: '/sw.js?v=26.1222.0735-il-0a1b2c3d', update: null,
        user: { displayName: "Sam O'neil", name: "sam O'NEIL", account: '7-8de49ab96c9d707', csrf: user.csrf },
    });
    assert.equal(shell.zone, new Intl.DateTimeFormat().resolvedOptions().timeZone);
    const zone = (value: string): string[] => {
        write(file, ["INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('general.timezone', ?, '') ON CONFLICT (Key) DO UPDATE SET Value = excluded.Value", value]);
        const { tz, zone } = shellOf(page(), p, SIDE);
        return [tz, zone];
    };
    // A change counts at the next page
    assert.deepEqual([zone('Asia/Tokyo'), zone('Europe/Berlin'), zone('Nowhere/Land')],
        [['Asia/Tokyo', 'Asia/Tokyo'], ['Europe/Berlin', 'Europe/Berlin'], ['Nowhere/Land', shell.zone]]);
    // A database that cannot be read just now: the zone read last, and the page goes on
    let away = false;
    const db = { ...p.db!, read: <T>(body: (d: never) => T): T => { if (away) throw new Error('busy'); return p.db!.read(body as never); } };
    zone('Asia/Tokyo');
    const shaky = parts(file, { db });
    shellOf(page(), shaky, SIDE);
    away = true;
    assert.equal(shellOf(page(), shaky, SIDE).tz, 'Asia/Tokyo');
    const anonymous = shellOf(page({ user: null }), parts(null), { ...SIDE, update: { version: '27.1', url: 'https://example.invalid/r' } });
    assert.deepEqual([anonymous.user, anonymous.tz, anonymous.update], [null, '', { version: '27.1', url: 'https://example.invalid/r' }]);
    assert.notEqual(anonymous.trace, shell.trace);
});

test('the messages of the page before are left out of the way back by their exact names only', () => {
    const back = (query: string): string => decodeURIComponent(shellOf(page({ query }), parts(null), SIDE).returnUrl);
    for (const [query, kept] of [['?success=1', '/Account'], ['', '/Account'], ['?Success=1&%73uccess=2', '/Account'], ['?success=1&Success=2', '/Account?Success=1&Success=2'],
        ['?Success=1', '/Account?Success=1'], ['?a=1&b=2&a=3', '/Account?a=1&a=3&b=2'], ['?&=x&a', '/Account?=x&a='], ['?q="<>', '/Account?q=%22%3C%3E']])
        assert.equal(back(query!), kept, query);
});

test('the app gets the sign-in, the language, the time and its key from the front alone', (t) => {
    const p = parts(signinDb(t));
    const lies = {
        'X-Internal-Key': 'x', 'x-internal-roles': 'Admin', 'X-INTERNAL-USER': 'eyJpZCI6MX0', 'X-Internal-Culture': 'de', 'X-Internal-Shell': 'e30', 'X-Internal-Sent': '1',
        'X-Internal-New': '1', 'X_Internal_Roles': 'Admin', 'X-Internal_User': 'x', 'X-Forwarded-For': '1.2.3.4', 'x-forwarded-proto': 'https', 'X-FORWARDED-HOST': 'a',
        'X_Forwarded_For': '1.2.3.4', 'X-Original-For': '1.2.3.4', 'x-original-host': 'a', Forwarded: 'for=1.2.3.4',
    };
    const kept = { accept: 'text/html', cookie: 'a=b', 'x-api-key': 'inv_1', 'x-internally': 'kept', 'x-forwarded': 'kept' };
    const names = (headers: Headers): string[] => [...headers.keys()].filter((name) => /internal[-_]|forwarded|original/.test(name) && name !== 'x-forwarded').sort();
    // Not signed in, on a route that is no page: nothing says who it is, whatever the client wrote
    const nobody = appHeaders(call({ match: route('GET /language/{code}'), headers: { ...lies, ...kept } }), p, SIDE);
    assert.deepEqual(names(nobody), ['x-internal-culture', 'x-internal-key', 'x-internal-sent']);
    for (const [name, value] of Object.entries(kept)) assert.equal(nobody.get(name), value, name);
    assert.deepEqual([nobody.get(KEY_HEADER), nobody.get('X-Internal-Culture')], [SIDE.key, 'en']);
    assert.ok(process.hrtime.bigint() - BigInt(nobody.get('X-Internal-Sent')!) < 5_000_000_000n);
    // Signed in, on a page
    const user = { ...signedInAs('Staff'), username: 'süß' };
    const signed = appHeaders(page({ headers: lies, language: 'de', user }), p, SIDE);
    assert.deepEqual(names(signed), ['x-internal-culture', 'x-internal-key', 'x-internal-roles', 'x-internal-sent', 'x-internal-shell', 'x-internal-user']);
    assert.deepEqual([signed.get('X-Internal-Roles'), signed.get('X-Internal-Culture')], ['Staff', 'de']);
    // The login name, never the display name
    assert.deepEqual(JSON.parse(Buffer.from(signed.get('X-Internal-User')!, 'base64url').toString()), { id: 7, username: 'süß', account: '7-8de49ab96c9d707' });
    assert.equal(decodeShell(signed.get(SHELL_HEADER)!).user?.name, "sam O'NEIL");
    // A form of a page gets the frame too; a route that is no page, another method and an unknown path do not
    assert.ok(appHeaders(call({ match: route('POST /Auth/Login') }), p, SIDE).has(SHELL_HEADER));
    for (const match of [route('GET /api/vendors'), OTHER_METHOD, UNKNOWN]) assert.ok(!appHeaders(call({ match, user }), p, SIDE).has(SHELL_HEADER));
});

test('the app takes the headers: a page in the frame of the sign-in, and nobody without them', async (t) => {
    const file = signinDb(t);
    const p = parts(file);
    const app = createApp(SIDE.key, texts, () => {}, { sessions: p.sessions, db: p.db });
    const asker = call({ match: route('GET /Account'), headers: { ...cookieOf(signIn(file)), 'Accept-Language': 'de' } });
    chooseLanguage(asker, p);
    assert.equal(await checkVisitor(asker, p), null);
    const answer = await app.request('/Account', { headers: appHeaders(asker, p, SIDE) });
    const text = await answer.text();
    assert.equal(answer.status, 200);
    assert.match(text, /<html lang="de"/);
    assert.match(text, /Alex Admin/);
    // When it was sent on, as a booking reads it
    const ago = sentMsAgo(new Context(new Request('http://app.internal/', { headers: appHeaders(call(), p, SIDE) })));
    assert.ok(ago !== null && ago >= 0 && ago < 5_000);
    const lied = await app.request('/api/apikeys', { headers: appHeaders(call({ match: route('GET /api/apikeys'), headers: { 'X-Internal-Roles': 'Admin' } }), p, SIDE) });
    assert.equal(lied.status, 403);
});

test('no internal header of the app leaves with the answer', async () => {
    const plain = new Response('a', { headers: { 'X-Frame-Options': 'SAMEORIGIN' } });
    assert.equal(withoutInternalHeaders(plain), plain);
    const headers = new Headers({ 'X-Internal-Reload': 'timezone', 'x-internal-echo': 'node', X_Internal_Key: 'x', Location: '/' });
    headers.append('Set-Cookie', 'a=1');
    headers.append('Set-Cookie', 'b=2');
    const answer = withoutInternalHeaders(new Response('body', { status: 302, headers }));
    assert.deepEqual([...answer.headers], [['content-type', 'text/plain;charset=UTF-8'], ['location', '/'], ['set-cookie', 'a=1'], ['set-cookie', 'b=2']]);
    assert.deepEqual([answer.status, await answer.text()], [302, 'body']);
    assert.equal(withoutInternalHeaders(new Response(null, { status: 304, headers: { 'X-Internal-Echo': '1' } })).status, 304);
});
