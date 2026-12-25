// The own password on "My Account" (#200, pages/account.ts with modules/settings/account.ts) on a real createApp: every role
// changes it there with the form of the tab in the Settings, with the same answers and wrong passwords counted together, only
// its own and only with the present one; what the address may say; and the Settings stay closed for Staff, each handler of them.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { GET_HANDLERS, POST_HANDLERS } from '../src/modules/settings/handlers.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { Brakes } from '../src/signin/brake.ts';
import { sessionId } from '../src/signin/rules.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { addSession, ALEX, clock, KIM, NOW, SAM, signinDb } from './signin-helpers.ts';
import { justSent, longer, rows, setting, sql } from './step7-helpers.ts';

const KEY = 'password-test-'.padEnd(43, 'k'), OLD = 'Old-Password-1', NEW = 'New-Password-1';
const MINE = 'm'.repeat(43), OTHER = 'o'.repeat(43), OF_ALEX = 'a'.repeat(43);
const ACCOUNT = '/Account?handler=ChangePassword', TAB = '/Settings?handler=ChangePassword';
const SAVED = [302, '/Account?success=password'], WRONG = [302, '/Account?error=wrong'];

interface Sent { readonly path?: string; readonly role?: string; readonly token?: string; readonly user?: typeof SAM | typeof ALEX | null; readonly lang?: string; readonly method?: string }

function setUp(t: TestContext) {
    const file = signinDb(t), time = clock(), lines: string[] = [], hashed: string[] = [];
    // What happens while the new password is hashed: after the check of the present one, before the change is written
    const meanwhile = { run: (): void => {} };
    setting(file, 'module.audit.enabled', 'true');
    sql(file, 'UPDATE Users SET PasswordHash = ?', `h:${OLD}`);
    for (const token of [MINE, OTHER]) addSession(file, { Id: sessionId(token), UserId: SAM.id });
    addSession(file, { Id: sessionId(OF_ALEX), UserId: ALEX.id });
    const sessions = createSessionStore(file, { now: () => NOW });
    const app = createApp(KEY, texts, (level, msg, fields = {}) => void lines.push(JSON.stringify([level, msg, fields])), {
        assets, sessions, db: longer(dbAccess(file)), now: time.now,
        signin: {
            brakes: new Brakes((level, msg) => void lines.push(`${level} ${msg}`), { now: time.now }),
            hash: async (p) => (hashed.push(p), meanwhile.run(), `h:${p}`), verify: async (stored, p) => (hashed.push(p), stored === `h:${p}`), dummy: async (p) => (hashed.push(p), false),
        },
    });
    const send = async (form: Record<string, string> | null, o: Sent = {}) => {
        const user = o.user === undefined ? SAM : o.user, path = o.path ?? ACCOUNT;
        const res = await app.request(`http://node${path}`, {
            method: o.method ?? (form === null ? 'GET' : 'POST'), ...(form === null ? {} : { body: new URLSearchParams(form) }),
            headers: {
                [KEY_HEADER]: KEY, [CULTURE_HEADER]: o.lang ?? 'en', [ROLES_HEADER]: o.role ?? 'Staff', Cookie: `inv_session=${o.token ?? MINE}`, ...justSent(),
                [SHELL_HEADER]: encodeShell(shell({ user: {}, path: '/Account', returnUrl: '%2FAccount' })),
                ...(user === null ? {} : { [USER_HEADER]: Buffer.from(JSON.stringify({ id: user.id, username: user.username, account: `${user.id}:1` })).toString('base64url') }),
            },
        });
        return { status: res.status, location: res.headers.get('location'), page: await res.text(), cookies: res.headers.getSetCookie() };
    };
    const change = async (current: string, next = NEW, again = next, o: Sent = {}) => {
        const { status, location } = await send({ CurrentPassword: current, NewPassword: next, ConfirmPassword: again }, o);
        return [status, location];
    };
    return {
        file, time, lines, hashed, sessions, meanwhile, send, change, signedIn: () => [MINE, OTHER].map((token) => sessions.check(token) !== null),
        hash: (id: number = SAM.id) => rows(file, 'SELECT PasswordHash FROM Users WHERE Id = ?', id)[0]!['PasswordHash'],
    };
}
const alert = (page: string): string | null => /<div class="alert alert-(\w+)"[^>]*><i [^>]*><\/i>([^<]*)<\/div>/.exec(page)?.slice(1).join(': ') ?? null;
const passwordForm = (page: string): string => /<form method="post" action="\/\w+\?handler=ChangePassword">.*?<\/form>/s.exec(page)![0];

test('every role has the form of the tab on its own page and changes its password there; this device goes on, the other one ends', async (t) => {
    for (const role of ['Admin', 'Manager', 'Staff', 'Viewer']) {
        const { file, send, change, signedIn, hash, lines } = setUp(t);
        const { status, page } = await send(null, { path: '/Account', role });
        assert.equal(status, 200, role);
        assert.ok(!page.includes('/Settings?tab=account'), 'no way through the Settings');
        if (role !== 'Staff') {
            const bare = (html: string) => passwordForm(html).replace(/ value="[^"]*"/, '');
            assert.equal(bare(page).replace('/Account?', '/Settings?'), bare((await send(null, { path: '/Settings?tab=account', role })).page), `${role}: one form`);
        }
        assert.deepEqual(await change(OLD, NEW, NEW, { role }), SAVED, role);
        assert.deepEqual([hash(), hash(ALEX.id), signedIn()], [`h:${NEW}`, `h:${OLD}`, [true, false]], role);
        assert.equal(alert((await send(null, { path: '/Account?success=password', role })).page), 'success: Password updated successfully.');
        // The log and the history say that it was changed and by whom, never a value
        assert.deepEqual(rows(file, 'SELECT UserId, Username, Action, Details FROM ActivityLogs'), [{ UserId: 2, Username: 'sam', Action: 'PasswordReset', Details: "Password reset for user 'sam'" }]);
        const history = [...rows(file, "SELECT * FROM AuditEntries WHERE UserId = 2 AND Action <> 'HistoryStarted'"), ...rows(file, 'SELECT * FROM AuditValues WHERE EntryId = 2')];
        assert.equal(history.length, 2, role);
        assert.ok(JSON.stringify(history).includes('PasswordHash') && ![OLD, NEW].some((p) => JSON.stringify([history, lines]).includes(p)));
        assert.deepEqual(await change(OLD, NEW, NEW, { role }), WRONG, 'the old one is over');
    }
});

test('the refusals in the order of the tab, each with its sentence in both languages, and nothing written', async (t) => {
    const { send, change, hash, signedIn, file } = setUp(t);
    const cases: [[string, string, string], string, string, string | null][] = [
        [['', 'short', 'other'], 'wrong', 'Current password is incorrect.', 'Das aktuelle Passwort ist falsch.'], [['x', 'short', 'other'], 'wrong', 'Current password is incorrect.', null],
        [[OLD, 'short', 'other'], 'short', 'Password must be at least 8 characters.', null], [[OLD, NEW, 'other'], 'different', 'Passwords do not match.', null],
    ];
    for (const [form, word, en, de] of cases) {
        assert.deepEqual(await change(...form), [302, `/Account?error=${word}`]);
        assert.deepEqual(await change(...form, { path: TAB, role: 'Viewer' }), [302, `/Settings?tab=account&error=${encodeURIComponent(en)}`], 'as the tab');
        assert.equal(alert((await send(null, { path: `/Account?error=${word}` })).page), `danger: ${en}`);
        assert.equal(alert((await send(null, { path: `/Account?error=${word}`, lang: 'de' })).page), `danger: ${de ?? texts.translator('de')(en)}`);
    }
    assert.deepEqual([hash(), signedIn(), rows(file, 'SELECT * FROM ActivityLogs')], [`h:${OLD}`, [true, true], []]);
    // No link can put a sentence of its own on the page
    for (const query of ['error=Call+this+number', 'error=%3Cb%3E', 'error=wait-123', 'error=wait-', 'success=wrong', 'error=password', 'error=constructor'])
        assert.equal(alert((await send(null, { path: `/Account?${query}` })).page), null, query);
});

test('wrong passwords on both pages are counted together; then the right one waits too, on both', async (t) => {
    const { send, change, time, hashed, hash } = setUp(t);
    for (let i = 0; i < 3; i++) assert.deepEqual(await change('guess'), WRONG);
    for (let i = 0; i < 2; i++) assert.equal((await change('guess', NEW, NEW, { path: TAB, role: 'Viewer' }))[1], '/Settings?tab=account&error=Current%20password%20is%20incorrect.');
    hashed.length = 0;
    assert.deepEqual(await change(OLD), [302, '/Account?error=wait-15']);
    assert.deepEqual(await change(OLD, NEW, NEW, { token: OTHER }), [302, '/Account?error=wait-15'], 'another sign-in of the account as well');
    assert.equal((await change(OLD, NEW, NEW, { path: TAB, role: 'Viewer' }))[1], '/Settings?tab=account&error=Too%20many%20failed%20sign-ins.%20Try%20again%20in%2015%20minutes.');
    assert.deepEqual([hashed, hash()], [[], `h:${OLD}`]);
    assert.equal(alert((await send(null, { path: '/Account?error=wait-15' })).page), 'danger: Too many failed sign-ins. Try again in 15 minutes.');
    assert.equal(alert((await send(null, { path: '/Account?error=wait-1' })).page), 'danger: Too many failed sign-ins. Try again in 1 minute.');
    assert.deepEqual(await change(OLD, NEW, NEW, { user: ALEX, token: OF_ALEX, role: 'Admin' }), SAVED, 'another account does not wait');
    time.add(15 * 60_000 + 1);
    assert.deepEqual(await change(OLD), SAVED);
});

test('only the own account: nothing in the form or the address names another one, and without its own sign-in there is no change', async (t) => {
    const { file, send, change, hash, hashed } = setUp(t);
    const form = { CurrentPassword: OLD, NewPassword: NEW, ConfirmPassword: NEW, id: '1', userId: '1', username: 'alex', 'edit.UserId': '1' };
    assert.equal((await send(form, { path: `${ACCOUNT}&userId=1&id=1` })).location, '/Account?success=password');
    assert.deepEqual([hash(ALEX.id), hash()], [`h:${OLD}`, `h:${NEW}`]);
    hashed.length = 0;
    // Another account's name with this sign-in, no name, no sign-in, and one that has ended
    for (const o of [{ user: ALEX }, { user: null }, { token: 'x'.repeat(43) }, { token: OTHER }] as const) assert.deepEqual(await change(NEW, OLD, OLD, o), [403, null], JSON.stringify(o));
    // Suspended meanwhile, and an account that was suspended before
    sql(file, 'UPDATE Users SET IsActive = 0 WHERE Id = 2');
    assert.deepEqual(await change(NEW, OLD), [403, null]);
    addSession(file, { Id: sessionId('k'.repeat(43)), UserId: KIM.id });
    assert.deepEqual(await change(OLD, NEW, NEW, { user: KIM as unknown as typeof ALEX, token: 'k'.repeat(43) }), [403, null]);
    assert.deepEqual([hashed, hash(), hash(KIM.id)], [[], `h:${NEW}`, `h:${OLD}`]);
    assert.equal((await send({ ...form, more: 'x'.repeat(70_000) }, { user: ALEX, token: OF_ALEX, role: 'Admin' })).status, 413);
    assert.equal(hash(ALEX.id), `h:${OLD}`);
});

test('the password is changed, but this sign-in cannot go on: its cookie goes, and the sign-in page says that it was changed', async (t) => {
    const form = { CurrentPassword: OLD, NewPassword: NEW, ConfirmPassword: NEW };
    const cases: [string, (u: ReturnType<typeof setUp>) => void][] = [
        ['it ended meanwhile', ({ file }) => sql(file, 'DELETE FROM Sessions WHERE Id = ?', sessionId(MINE))],
        ['the database stays locked', ({ sessions }) => t.mock.method(sessions, 'keep', () => { throw Object.assign(new Error('database is locked'), { errcode: 5 }); })],
    ];
    for (const [name, happens] of cases) {
        const u = setUp(t);
        u.meanwhile.run = () => happens(u);
        const { status, location, cookies } = await u.send(form);
        assert.deepEqual([status, location], [302, '/Auth/Login?success=Password%20changed.%20Sign%20in%20again%20with%20the%20new%20password.'], name);
        assert.ok(cookies.some((cookie) => cookie.startsWith('inv_session=;')), name);
        assert.deepEqual([u.hash(), u.signedIn()], [`h:${NEW}`, [false, false]], name);
    }
});

test('the address of a GET changes nothing', async (t) => {
    const { send, hash } = setUp(t);
    const { status, page } = await send(null, { path: `${ACCOUNT}&CurrentPassword=${OLD}&NewPassword=${NEW}&ConfirmPassword=${NEW}` });
    assert.deepEqual([status, hash(), page.includes(OLD), page.includes(NEW)], [200, `h:${OLD}`, false, false]);
});

test('the Settings stay closed for Staff: the page and every handler of it, also when it is named on My Account', async (t) => {
    const { file, send, hash } = setUp(t);
    const tables = ['Users', 'AppSettings', 'Categories', 'Tags', 'Locations', 'NumberTemplates', 'ActivityLogs', 'AuditEntries'];
    const all = () => JSON.stringify(tables.map((table) => rows(file, `SELECT * FROM ${table}`)));
    const before = all(), form = { CurrentPassword: OLD, NewPassword: NEW, ConfirmPassword: NEW, name: 'New', key: 'cost', enabled: 'true', userId: '1', suspend: 'true' };
    for (const tab of ['', '?tab=account', '?tab=users']) assert.deepEqual(await send(null, { path: `/Settings${tab}` }), { status: 403, location: null, page: '', cookies: [] }, tab);
    for (const name of Object.keys(GET_HANDLERS)) assert.deepEqual(await send(null, { path: `/Settings?handler=${name}` }), { status: 403, location: null, page: '', cookies: [] }, name);
    for (const name of Object.keys(POST_HANDLERS)) {
        assert.deepEqual(await send(form, { path: `/Settings?handler=${name}` }), { status: 403, location: null, page: '', cookies: [] }, name);
        // My Account knows only its own two; any other name is a save of the mails, which lists none
        if (name !== 'ChangePassword') assert.equal((await send(form, { path: `/Account?handler=${name}` })).location, '/Account?success=saved', name);
    }
    assert.equal(all(), before);
    assert.equal(hash(), `h:${OLD}`);
});
