// An update from files in the tab "App Info" (modules/settings/info-update.ts, #103), the line about it on the overview (modules/
// updates/notice.ts), and what the page says about how it ended: every code of root in both languages, and none that root does not
// know. The way through all steps is a browser test, tests/e2e/t-update.sh.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import vm from 'node:vm';
import { DATABASE } from '../src/db/place.ts';
import type { HostState } from '../src/hosting/host-state.ts';
import type { UpdaterState } from '../src/hosting/updater.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { NO_HOST } from '../src/modules/settings/index.ts';
import { dashboardPage } from '../src/modules/dashboard/view/page.ts';
import type { DashboardSummary } from '../src/modules/dashboard/summary.ts';
import type { LastRun, Uploads } from '../src/modules/updates/state.ts';
import { updateNotice } from '../src/modules/updates/notice.ts';
import { CODES, RESULTS, type Answer } from '../src/update/web-files.ts';
import { assets, context, texts, webText } from './pages-helpers.ts';
import { settingsApp, type Ask } from './settings-helpers.ts';
import { ALEX, NOW, signinDb } from './signin-helpers.ts';
import { sql } from './step7-helpers.ts';
import { updateServer } from './updates-helpers.ts';
import { NEW, OLD } from './update-root.ts';

const STATUS = 'sudo itemlogistics-update status';
const NONE_HERE = 'Updates are not installed here but where this server is managed.';
const SCRIPTS = (['/js/update-notice.js', '/js/settings-update.js'] as const).map((script) => assets.asset(script));
const NOTICE = assets.asset('/js/update-notice.js');

const hosted = (t: TestContext): void => {
    const before = process.env['PROFESSIONAL_SERVICES_HOSTED'];
    process.env['PROFESSIONAL_SERVICES_HOSTED'] = 'true';
    t.after(() => { if (before === undefined) delete process.env['PROFESSIONAL_SERVICES_HOSTED']; else process.env['PROFESSIONAL_SERVICES_HOSTED'] = before; });
};
const hostOf = (state: UpdaterState, proxy = false): HostState =>
    ({ ...NO_HOST, app: { ...NO_HOST.app, version: OLD, supervised: true, proxy: { enabled: proxy, redirectToTls: false } }, updates: () => state });

interface Parts { form: boolean; blocked: boolean; last: boolean; scripts: boolean }
const partsOf = (page: string): Parts => ({
    form: page.includes('id="update-form"'), blocked: page.includes('id="update-blocked"'), last: page.includes('id="update-last"'),
    scripts: SCRIPTS.every((script) => page.includes(script)),
});
const NOTHING: Parts = { form: false, blocked: false, last: false, scripts: false };

test('App Info: the form only for an admin where updates can be installed, the last update where an updater is', async (t) => {
    const WANT: Record<UpdaterState, Parts> = {
        dev: NOTHING, none: NOTHING, terminal: { ...NOTHING, last: true, scripts: true }, restart: { ...NOTHING, last: true, scripts: true },
        ready: { form: true, blocked: false, last: true, scripts: true },
    };
    for (const state of Object.keys(WANT) as UpdaterState[]) {
        const { ask } = settingsApp(t, { host: hostOf(state) });
        for (const roles of ['Admin', 'Manager', 'Viewer']) {
            const page = await (await ask('?tab=info', { roles, shell: { https: true } })).text();
            assert.deepEqual(partsOf(page), roles === 'Admin' ? WANT[state] : NOTHING, `${state} ${roles}`);
            assert.equal(/update/i.test(page.slice(page.indexOf('</dl>'), page.indexOf('</main>'))), roles === 'Admin' && state !== 'dev', `${state} ${roles}: a word of it`);
        }
    }
});

test('App Info: every step is there and hidden until the script shows the one the update is at; the second field waits for the first', async (t) => {
    const page = await (await settingsApp(t, { host: hostOf('ready') }).ask('?tab=info', { shell: { https: true } })).text();
    for (const id of ['update-form', 'update-about', 'update-sending', 'update-go', 'update-last'])
        assert.match(page, new RegExp(`<[^>]* id="${id}"[^>]* hidden>`), id);
    assert.match(page, /<input type="file" id="update-package"[^>]* disabled \/>/);
    assert.doesNotMatch(page, /<input type="file" id="update-signature"[^>]* disabled/);
    assert.match(page, /id="update-say" role="status"/, 'what happens is read out');
});

test('App Info: with PostgreSQL the page says before the update that the data is not in the backup and does not go back', async (t) => {
    const before = process.env[DATABASE];
    t.after(() => { if (before === undefined) delete process.env[DATABASE]; else process.env[DATABASE] = before; });
    const { ask } = settingsApp(t, { host: hostOf('ready') });
    const about = async (address: string, lang: string): Promise<string> => {
        process.env[DATABASE] = address;
        const page = await (await ask('?tab=info', { shell: { https: true }, lang })).text();
        assert.ok(!page.includes('geheim'), 'nothing of the address');
        return page.slice(page.indexOf('id="update-about"'), page.indexOf('id="update-sending"'));
    };
    const address = 'postgres://geheim@db.example/inventar';
    assert.match(await about(address, 'en'), /A backup is taken first, but the data in the PostgreSQL database is not in it\..* but the data does not go back: .*under backups\./);
    assert.match(await about(address, 'de'), /aber ohne die Daten der PostgreSQL-Datenbank\..*die Daten aber nicht: .*unter backups\./);
    for (const none of ['', ' ']) assert.match(await about(none, 'en'), /A backup is taken first\. If the new version does not start, the old one comes back by itself\.</);
});

test('App Info: over plain HTTP from another computer the way at the server instead of the form', async (t) => {
    const parts = async (proxy: boolean, shell: Ask['shell']): Promise<Parts> => partsOf(await (await settingsApp(t, { host: hostOf('ready', proxy) }).ask('?tab=info', { shell: shell! })).text());
    const form = { form: true, blocked: false, last: true, scripts: true }, blocked = { form: false, blocked: true, last: true, scripts: true };
    assert.deepEqual(await parts(false, { https: false, client: '192.0.2.7' }), blocked);
    assert.deepEqual(await parts(false, { https: true, client: '192.0.2.7' }), form);
    assert.deepEqual(await parts(false, { https: false, client: '127.0.0.1' }), form, 'a browser on the server itself');
    assert.deepEqual(await parts(true, { https: false, client: '127.0.0.1' }), blocked, 'behind a proxy that address says nothing');
});

test('App Info: on a site run by a provider only the first admin installs; for another one that is done where it is managed', async (t) => {
    hosted(t);
    const { file, ask } = settingsApp(t, { host: hostOf('ready') });
    sql(file, "INSERT INTO Users (Id, Username, PasswordHash, Role, IsActive, CreatedAt) VALUES (77, 'second', 'x', 0, 1, '2026-01-01 00:00:00')");
    const pageFor = async (id: number, username: string): Promise<string> =>
        (await ask('?tab=info', { user: { id, username, account: `${id}:1` }, shell: { https: true } })).text();
    const first = await pageFor(ALEX.id, ALEX.username), second = await pageFor(77, 'second');
    assert.deepEqual([partsOf(first).form, first.includes(NONE_HERE)], [true, false]);
    assert.deepEqual([partsOf(second), second.includes(NONE_HERE)], [NOTHING, true]);
});

// ── How it ended, in words ───────────────────────────────────────────────

type Said = { tone: string; parts: (string | { command?: string; details?: string[] })[] };
const LAST = { id: 'a'.repeat(32), kind: 'update', state: 'done', result: 'refused', code: null, from: OLD, to: NEW, needMb: 900, freeMb: 100,
    next: '2026-12-27T10:15:30.000Z', message: null, started: '2026-12-27T10:00:00.000Z', finished: '2026-12-27T10:01:00.000Z' };

function words(lang: string): (last: Record<string, unknown>) => Said {
    const page = vm.createContext({ t: texts.translator(lang), fmtUtc: (at: Date | string, format: string) => `${format} ${new Date(at).toISOString()}`, document: { getElementById: () => null } }) as { window?: unknown; updateResult?: (last: unknown, version: string) => Said };
    page.window = page;
    vm.runInContext(webText('/js/update-notice.js'), page as vm.Context);
    return (last) => JSON.parse(JSON.stringify(page.updateResult!({ ...LAST, ...last }, OLD))) as Said;
}

test('every reason of root has its words in both languages, and there are none for one that root does not know', () => {
    const en = words('en'), de = words('de'), AT_SERVER = ['request', 'unknown', 'inbox', 'start', 'other'];
    const refused = en({}).parts;
    assert.deepEqual(refused, ['The update was refused. Nothing was changed.']);
    const seen = new Map<string, string>();
    for (const code of CODES) {
        const [head, reason, ...rest] = en({ code }).parts, german = de({ code }).parts;
        assert.equal(head, refused[0], code);
        assert.ok(typeof reason === 'string' && reason !== '', `${code}: a sentence`);
        assert.ok(typeof german[1] === 'string' && german[1] !== reason && !/\{\d\}/.test(german[1] + reason), `${code}: German, and no number is missing`);
        assert.deepEqual(rest, AT_SERVER.includes(code) || code === 'open' ? [{ command: STATUS }] : [], `${code}: the command where only the server knows more`);
        seen.set(code, reason);
    }
    assert.equal(new Set(seen.values()).size, CODES.length - AT_SERVER.length + 1, 'a sentence of its own for all but those that say "at the server"');
    const source = webText('/js/update-notice.js');
    const reasons = source.slice(source.indexOf('function updateReason'), source.indexOf('window.updateResult'));
    assert.deepEqual([...reasons.matchAll(/case '([a-z-]+)'/g)].map((m) => m[1]).sort(), [...CODES].sort());
});

test('every result of root has its words, and so has what was put back at the terminal', () => {
    const en = words('en'), de = words('de');
    const heads = [...RESULTS, 'reverted'].map((result) => {
        const [head] = en({ result }).parts, [german] = de({ result }).parts;
        assert.ok(typeof head === 'string' && typeof german === 'string' && german !== head, result);
        assert.ok(!head.includes('could not be read'), result);
        return head;
    });
    assert.equal(new Set(heads).size, RESULTS.length + 1);
    assert.equal(en({ result: 'updated' }).parts[0], `Version ${NEW} is installed.`);
    assert.equal(en({ result: 'reverted', from: NEW, to: OLD }).parts[0], `Version ${OLD} was put back at the server; version ${NEW} ran before.`);
    assert.equal(en({ result: 'interrupted' }).parts[0], `The update was interrupted. The app runs version ${OLD}.`);
    // The version that did not start says it all; another reason stands below
    assert.deepEqual(en({ result: 'rolled-back', code: 'start' }).parts, [`Version ${NEW} did not start. Version ${OLD} runs again with the data from before the update.`]);
    assert.equal(en({ result: 'rolled-back', code: 'database' }).parts.length, 2);
    // Data in PostgreSQL did not go back, and nothing says that it did (#50)
    assert.deepEqual(en({ result: 'rolled-back', code: 'kept' }).parts, [`Version ${NEW} did not start. Version ${OLD} runs again.`,
        'The data in the PostgreSQL database stays as it is. What was entered is still there.']);
    assert.deepEqual(de({ result: 'rolled-back', code: 'kept' }).parts, [`Version ${NEW} ist nicht gestartet. Version ${OLD} läuft wieder.`,
        'Die Daten in der PostgreSQL-Datenbank bleiben, wie sie sind. Alle Eingaben sind noch da.']);
    // Nothing that can be read, or of a newer updater
    for (const result of [undefined, null, 'something-new']) assert.deepEqual(en({ result }).parts, ['The result could not be read. At the server:', { command: STATUS }]);
    assert.deepEqual(en({ code: 'something-new' }).parts.slice(1), en({ code: 'other' }).parts.slice(1));
});

test('the reasons with numbers and times say them, and without them the server is named; the sentence of root is only in the details', () => {
    const en = words('en');
    assert.equal(en({ code: 'space' }).parts[1], 'There is not enough room on the server: 100 MB are free, 900 MB are needed.');
    assert.equal(en({ code: 'wait' }).parts[1], 'The server takes the next request from time 2026-12-27T10:16:00.000Z on.', 'at the minute it names it works');
    for (const fields of [{ code: 'space', freeMb: null }, { code: 'wait', next: null }]) assert.deepEqual(en(fields).parts.slice(1), en({ code: 'other' }).parts.slice(1));
    assert.deepEqual(en({ code: 'busy', message: 'the lock is held' }).parts.at(-1),
        { details: [`datetime ${LAST.started} – datetime ${LAST.finished}`, 'the lock is held'] });
});

// ── What the page reads of the status, and the line on the overview ──────

test('the status keeps the names a page of the release before reads while it waits', async (t) => {
    const s = updateServer(t), id = await s.upload();
    assert.equal((await s.ask(`${id}/install`)).status, 202);
    const asked = await s.status();
    assert.equal(asked.version, OLD);
    assert.equal(asked.waiting, false);
    assert.ok('until' in asked);
    assert.deepEqual([asked.upload!['id'], asked.upload!['kind'], asked.upload!['phase']], [id, 'update', 'requested']);
    s.time.now += 31_000;
    assert.deepEqual([(await s.status()).waiting, typeof (await s.status()).until], [true, 'string']);
    s.answered(id, { result: 'refused', code: 'busy' });
    const { last } = await s.status();
    assert.deepEqual(['id', 'kind', 'state', 'result', 'code', 'from', 'to'].map((name) => last![name]), [id, 'update', 'done', 'refused', 'busy', OLD, NEW]);
});

const EMPTY = { count: 0, rows: [] };
const SUMMARY = { totalItems: 9, totalQuantity: 0, checkedOutCount: 0, inCheckCount: 0, installedCount: 0, overdue: EMPTY, inCheck: EMPTY, expiring: EMPTY,
    maintenance: EMPTY, lowStock: EMPTY, otherOut: EMPTY, lost: EMPTY, items: { free: 0, out: 0, lost: 0 }, activity: [] } as DashboardSummary;

test('the overview says how the last update from the browser ended: for admins, seven days long', async (t) => {
    const DAY = 86_400_000, db = dbAccess(signinDb(t)), finished = (ago: number): string => new Date(NOW - ago).toISOString();
    const notice = (last: Partial<Answer> | null | 'unreadable', o: { roles?: string[]; userId?: number; run?: LastRun } = {}) => updateNotice({
        host: { ...hostOf('ready'), uploads: { last: async () => (last === null || last === 'unreadable' ? last : { ...LAST, format: 1, stopped: false, finished: finished(DAY), ...last }),
            lastRun: async () => o.run ?? null } as unknown as Uploads },
        db, roles: o.roles ?? ['Admin'], userId: o.userId ?? ALEX.id, now: NOW,
    });
    const shown = await notice({ result: 'updated' });
    assert.deepEqual([shown?.last.id, shown?.last.result, shown?.version], [LAST.id, 'updated', OLD]);
    assert.ok(await notice({ finished: finished(7 * DAY - 1) }));
    assert.equal(await notice({ finished: finished(7 * DAY) }), null, 'after seven days');
    for (const [what, last] of Object.entries({ nothing: null, unreadable: 'unreadable', running: { state: 'running', finished: null }, certificate: { kind: 'cert' } } as const))
        assert.equal(await notice(last as Partial<Answer>), null, what);
    // The run for the request itself ends a moment before its answer; a later one at the terminal may have put another version there
    const run = (at: string | null, result = 'reverted'): LastRun => ({ command: 'rollback', result, from: NEW, to: OLD, finished: at });
    for (const at of [finished(DAY + 1000), finished(DAY), null]) assert.ok(await notice({ result: 'updated' }, { run: run(at) }), `a run that ended ${at}`);
    for (const result of ['reverted', 'updated']) assert.equal(await notice({ result: 'rolled-back' }, { run: run(finished(DAY - 1), result) }), null, `${result} at the terminal since then`);
    for (const roles of [['Manager'], ['Staff'], ['Viewer'], []]) assert.equal(await notice({}, { roles }), null, roles.join());
    assert.equal(await updateNotice({ host: NO_HOST, db, roles: ['Admin'], userId: ALEX.id, now: NOW }), null, 'where nothing can be sent');
    hosted(t);
    assert.ok(await notice({}));
    assert.equal(await notice({}, { userId: 77 }), null, 'a site run by a provider: only the first admin');

    const pageOf = (n: typeof shown): string => dashboardPage(context({ user: {} }), SUMMARY, '2026-12-27', n).toString();
    const page = pageOf({ ...shown!, last: { ...shown!.last, message: '"><img src=x>' } });
    assert.match(page, /id="update-notice" data-last="[^"<>]*" data-version="[^"]*" hidden>/, 'a value in the page, not markup');
    assert.ok(page.includes(NOTICE) && !page.includes('<img src=x>'));
    assert.ok(!pageOf(null).includes('update-notice'));
});
