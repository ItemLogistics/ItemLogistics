// The tabs "General", "Notifications" and "Vendors" of the Settings page (#65 step 11, modules/settings/{general,internet-list,
// notifications}.ts and modules/maintenance/vendors/tab.ts) against what the contract test recorded of the page: the whole content of each for every
// role and language, and with the email module off. Then the saved values the forms show, the card of the connections row by
// row, and the five handlers: the recorded forms again, with their answers and the rows they write, who may use them, odd
// forms and the protected address.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import type { HostState } from '../src/hosting/host-state.ts';
import { NO_ZONES } from '../src/lib/time-zones.ts';
import { NO_HOST } from '../src/modules/settings/index.ts';
import { type At, failing } from './any-db.ts';
import { contract, recorded, recordedPage } from './contract-records.ts';
import { rows, setting, sql } from './notify-helpers.ts';
import { fingerprintLib } from './pages-helpers.ts';
import { settingsApp, type Ask } from './settings-helpers.ts';
import { ALEX, NOW } from './signin-helpers.ts';

const LANGS = ['en', 'de'] as const;
const ROLES = { admin: 'Admin', manager: 'Manager', viewer: 'Viewer' } as const;
const GENERAL = '?tab=general';
const NOTIFICATIONS = '?tab=notifications';

/** The app of the contract run has a proxy in front */
function host(app: Partial<HostState['app']> = {}): HostState {
    return { ...NO_HOST, app: { ...NO_HOST.app, proxy: { enabled: true, redirectToTls: false }, ...app } };
}
const contentOf = (page: string, dropOptions?: string): { hash: string; text: string; scripts: string } => {
    const { record, parts } = fingerprintLib.fingerprint(page, dropOptions === undefined ? {} : { dropOptions });
    return { hash: record.body, scripts: record.scripts, text: parts.find((part) => part.hash === record.body)!.lines.join('\n') };
};
/** The value of an AppSettings row: undefined without the row, null for NULL */
const stored = (file: At, key: string): unknown => rows(file, 'SELECT Value FROM AppSettings WHERE Key = ?', key)[0]?.['Value'];
/** The rows below a prefix, by key */
const settingsOf = (file: At, prefix: string): Record<string, unknown> =>
    Object.fromEntries(rows(file, 'SELECT Key, Value FROM AppSettings ORDER BY Key').filter((r) => String(r['Key']).startsWith(prefix)).map((r) => [String(r['Key']), r['Value']]));
/** The address of the answer without its escaping */
const said = (res: Response): string => decodeURIComponent(res.headers.get('location') ?? `status ${res.status}`);

/** PROFESSIONAL_SERVICES_HOSTED for one test */
function hosted(t: TestContext): void {
    const before = process.env['PROFESSIONAL_SERVICES_HOSTED'];
    t.after(() => {
        if (before === undefined) delete process.env['PROFESSIONAL_SERVICES_HOSTED'];
        else process.env['PROFESSIONAL_SERVICES_HOSTED'] = before;
    });
    process.env['PROFESSIONAL_SERVICES_HOSTED'] = 'true';
}

test('the three tabs for every role and language: the whole content and the scripts are the recorded ones', async (t) => {
    // Without the module Software and licences (#459), as recorded: its box is on the tab only while it is on
    const { file, ask } = settingsApp(t, { host: host(), off: ['software'] });
    setting(file, 'general.timezone', 'Europe/Berlin');
    for (const tab of ['general', 'notifications', 'vendors']) for (const [identity, roles] of Object.entries(ROLES)) for (const lang of LANGS) {
        const key = `settings-${tab}|${identity}|${lang}`;
        const got = contentOf(await (await ask(`?tab=${tab}`, { roles, lang })).text(), 'timeZoneId');
        const want = recorded('fingerprints', key).fingerprint as unknown as { body: string; scripts: string };
        assert.equal(got.text.trim(), recordedPage('fingerprints', key).trim(), key);
        assert.deepEqual([got.hash, got.scripts], [want.body, want.scripts], key);
    }
});

test('the email module off: the line about the emails leads to the list of the modules, and nothing else changes, as recorded', async (t) => {
    const digest = (await contract('lib/digest.mjs')).htmlDigest as (html: string) => Record<string, unknown>;
    const on = settingsApp(t, { off: ['orders', 'services', 'software', 'seals', 'scan-views'] }), off = settingsApp(t, { off: ['email', 'orders', 'services', 'software', 'seals', 'scan-views'] });
    for (const lang of LANGS) {
        const key = `settings/settings-notifications|admin|${lang}|off:email`;
        const want = (recorded('modules-off-email', key) as unknown as { body: Record<string, unknown> }).body;
        const page = await (await off.ask(NOTIFICATIONS, { lang, shell: { returnUrl: encodeURIComponent(`/Settings${NOTIFICATIONS}`) } })).text();
        const got = digest(page);
        for (const part of ['forms', 'headings', 'buttons', 'alerts', 'nav', 'tabs']) assert.deepEqual(got[part], want[part], `${key} ${part}`);
        const usual = await (await on.ask(NOTIFICATIONS, { lang })).text(), name = lang === 'de' ? 'E-Mail-Versand' : 'Email Delivery';
        const link = (section: string): string => `<a href="/Settings?tab=modules${section}">${name}</a>`;
        assert.ok(usual.includes(link('&amp;section=email')) && !usual.includes('id="mail-notify"'));
        assert.equal(contentOf(page).text, contentOf(usual.replace(link('&amp;section=email'), link(''))).text);
    }
});

test('the time zones: the list of the server in its order, the saved one chosen', async (t) => {
    const { file, ask } = settingsApp(t);
    const options = async (): Promise<unknown[]> => [...(await (await ask(GENERAL)).text()).split('name="timeZoneId"')[1]!.split('</select>')[0]!
        .matchAll(/<option value="([^"]*)"( selected="selected")?>\s*([^<]*?)\s*<\/option>/g)].map((m) => [m[1], m[2] !== undefined, m[3]]);
    const list = (chosen: string | null): unknown[] => [['', chosen === '', 'Use each viewer&#39;s device time zone'],
        ['Europe/Berlin', chosen === 'Europe/Berlin', '(UTC+01:00) Berlin'], ['Etc/UTC', chosen === 'Etc/UTC', '(UTC) UTC']];
    for (const [saved, chosen] of [[null, ''], ['', ''], ['Etc/UTC', 'Etc/UTC'], ['Europe/Berlin', 'Europe/Berlin'], ['Mars/Olympus_Mons', null]] as const) {
        setting(file, 'general.timezone', saved);
        const [device, ...zones] = list(chosen);
        assert.deepEqual(await options(), [device, ...(chosen === null ? [[saved, true, saved]] : []), ...zones], String(saved));
    }
});

test('the saved values are shown as text, the token never, only that there is one', async (t) => {
    const { file, ask, lines } = settingsApp(t);
    const odd = '"><b>x</b>', escaped = '&quot;&gt;&lt;b&gt;x&lt;/b&gt;';
    setting(file, 'app.publicBaseUrl', `https://a.example.test/${odd}`);
    setting(file, 'ntfy.server', `https://b.example.test/${odd}`);
    setting(file, 'ntfy.topic', odd);
    setting(file, 'ntfy.token', 'tk_very-secret');
    setting(file, 'ntfy.notify.lost', 'true');
    setting(file, 'ntfy.notify.login', 'True');
    const general = await (await ask(GENERAL)).text(), notifications = await (await ask(NOTIFICATIONS)).text();
    assert.ok(general.includes(`value="https://a.example.test/${escaped}"`));
    assert.ok(general.includes(`<small>https://b.example.test/${escaped}</small>`));
    assert.ok(notifications.includes(`value="https://b.example.test/${escaped}"`) && notifications.includes(`name="ntfyTopic" class="form-control" value="${escaped}"`));
    assert.deepEqual([...notifications.matchAll(/id="ntfy-(\w+)"[^>]*? checked/g)].map((m) => m[1]), ['lost', 'software']);
    assert.ok(notifications.includes('onclick="clearToken()"') && notifications.includes('Token is set.'));
    // Nowhere: no tab of the page, no answer, no line of the log
    const pages = [general, notifications, ...await Promise.all(['account', 'network', 'modules', 'info', 'vendors'].map(async (tab) => (await ask(`?tab=${tab}`)).text()))];
    assert.ok(![...pages, JSON.stringify(lines)].some((text) => text.includes('tk_very-secret') || text.includes(odd)));
    for (const token of [null, '', ' ']) {
        setting(file, 'ntfy.token', token);
        assert.ok(!(await (await ask(NOTIFICATIONS)).text()).includes('clearToken()'), JSON.stringify(token));
    }
});

/** The rows of the card, [name, servers, link, state], and the names of its switches that are on */
async function card(ask: (query: string) => Promise<Response>) {
    const page = await (await ask(GENERAL)).text();
    return {
        page,
        on: Object.fromEntries([...page.matchAll(/<a href="([^"]*)">([^<]*)<\/a><small>([^<]*)<\/small><\/span>\s*<span class="il-st( il-st-ok| il-st-warn)?"><i class="bi [\w-]+" aria-hidden="true"><\/i>([^<]*)</g)]
            .map(([, link, name, servers, color, state]) => {
                assert.equal(color, state === 'On' ? ' il-st-ok' : state === 'Off' ? undefined : ' il-st-warn', name);
                // The product lookup has a row for each service, which is named by its server
                const row = name === 'Online Product Lookup' ? servers! : name!;
                return [row.replaceAll('&#39;', "'").replaceAll('&amp;', '&'), [state !== 'Off', servers, link!.replaceAll('&amp;', '&')]];
            })) as Record<string, [boolean, string, string]>,
        switches: [...page.matchAll(/id="inet-(\w+)"[^>]*? checked="checked"/g)].map((m) => m[1]),
    };
}

test('the card of the connections: each row is on exactly while its connection can be used', async (t) => {
    const state = host({ proxy: { enabled: false, redirectToTls: false } });
    const { file, ask } = settingsApp(t, { host: state });
    const isOn = async (name: string): Promise<boolean> => {
        const row = (await card(ask)).on[name];
        assert.ok(row !== undefined, name);
        return row[0];
    };
    const modules = { 'Safety Data Sheets': 'sds', 'Webhooks & Integrations': 'webhooks', 'Email Delivery': 'email', 'Open Library': 'lookup', 'UPC Item DB': 'lookup',
        'Open Food Facts': 'lookup', 'Product pictures': 'lookup' };
    assert.deepEqual(Object.keys((await card(ask)).on), [...Object.keys(modules), 'Notifications', "Automatic certificate (Let's Encrypt)"]);
    for (const [name, module] of Object.entries(modules)) for (const on of [false, true]) {
        setting(file, `module.${module}.enabled`, String(on));
        assert.equal(await isOn(name), on, `${name}: module ${on}`);
        // To the module's screen, or while there is nothing on it to the list, where it is switched on
        assert.equal((await card(ask)).on[name]![2], `/Settings?tab=modules${on ? `&section=${module}` : ''}`, name);
    }
    // Each service has its own switch; the pictures of saved products are loaded with all of them off
    const services = { openlibrary: 'Open Library', openfoodfacts: 'Open Food Facts', upcitemdb: 'UPC Item DB', pubchem: 'Safety Data Sheets' }, off: string[] = [];
    for (const [service, row] of Object.entries(services)) {
        setting(file, `privacy.lookup.${service}`, 'false');
        off.push(row);
        for (const name of Object.keys(modules)) assert.equal(await isOn(name), !off.includes(name), `${service}: ${name}`);
    }
    for (const [topic, on] of [[null, false], ['', false], [' ', false], ['alerts', true]] as const) {
        setting(file, 'ntfy.topic', topic);
        assert.equal(await isOn('Notifications'), on, JSON.stringify(topic));
    }
    for (const [enabled, mode, on] of [['true', 'letsencrypt', true], ['true', 'manual', false], ['false', 'letsencrypt', false], [null, null, false]] as const) {
        setting(file, 'https.enabled', enabled);
        setting(file, 'https.mode', mode);
        assert.equal(await isOn("Automatic certificate (Let's Encrypt)"), on, `${enabled} ${mode}`);
    }
    assert.deepEqual((await card(ask)).switches, ['maps'], 'on until it is switched off');
    setting(file, 'privacy.maps', 'false');
    assert.deepEqual((await card(ask)).switches, []);
});

test('the email module on, but nothing to send through: its row says so, until the mail server is entered', async (t) => {
    const { file, ask } = settingsApp(t);
    const state = async (lang: 'en' | 'de' = 'en'): Promise<string> =>
        /<small>(?:the mail server entered there|[^<]*Mailserver)<\/small><\/span>\s*<span class="([^"]*)"><i [^>]*><\/i>([^<]*)</.exec(await (await ask(GENERAL, { lang })).text())!.slice(1).join(': ');
    const missing = 'il-st il-st-warn: On, no mail server set';
    setting(file, 'module.email.enabled', 'true');
    assert.deepEqual([await state(), await state('de')], [missing, 'il-st il-st-warn: An, kein Mailserver eingetragen']);
    for (const [key, value] of [['smtpHost', 'mail.example.test'], ['smtpPort', '587'], ['smtpSecurity', 'starttls']] as const) {
        setting(file, `module.email.${key}`, value);
        assert.equal(await state(), missing, key);
    }
    setting(file, 'module.email.fromAddress', 'stock@example.test');
    assert.equal(await state(), 'il-st il-st-ok: On');
    setting(file, 'module.email.smtpHost', ' ');
    assert.equal(await state(), missing);
    setting(file, 'module.email.enabled', 'false');
    assert.equal(await state(), 'il-st: Off');
});

test('the webhooks module on, but no address that is used: its row says so', async (t) => {
    const { file, ask } = settingsApp(t);
    const state = async (lang: 'en' | 'de' = 'en'): Promise<string> =>
        /<small>(?:addresses entered there|[^<]*eingetragene[^<]*)<\/small><\/span>\s*<span class="([^"]*)"><i [^>]*><\/i>([^<]*)</.exec(await (await ask(GENERAL, { lang })).text())!.slice(1).join(': ');
    setting(file, 'module.webhooks.enabled', 'true');
    const missing = 'il-st il-st-warn: On, no active endpoint';
    assert.deepEqual([await state(), await state('de')], [missing, 'il-st il-st-warn: An, kein aktiver Endpunkt']);
    sql(file, "INSERT INTO WebhookEndpoints (Url, Events, Enabled, CreatedAt) VALUES ('https://hooks.example.test/in', 'all', 0, '2026-12-15 12:00:00')");
    assert.equal(await state(), missing, 'none that is switched on');
    sql(file, 'UPDATE WebhookEndpoints SET Enabled = 1');
    assert.equal(await state(), 'il-st il-st-ok: On');
    setting(file, 'module.webhooks.enabled', 'false');
    assert.equal(await state(), 'il-st: Off');
});

test('behind a proxy the certificate is not from Let\'s Encrypt', async (t) => {
    for (const proxy of [true, false]) {
        const { file, ask } = settingsApp(t, { host: host({ proxy: { enabled: proxy, redirectToTls: false } }) });
        setting(file, 'https.enabled', 'true');
        setting(file, 'https.mode', 'letsencrypt');
        assert.equal((await card(ask)).on["Automatic certificate (Let's Encrypt)"]![0], !proxy);
    }
});

const poster = (ask: (query?: string, a?: Ask) => Promise<Response>) => (handler: string, form: Record<string, string> = {}, more: Ask = {}): Promise<Response> =>
    ask(`?handler=${handler}`, { form, ...more });

test('SaveGeneral: only an id of the list, exactly as written there', async (t) => {
    const { file, ask } = settingsApp(t);
    const post = poster(ask);
    for (const zone of ['Mars/Olympus_Mons', 'europe/berlin', '../Europe/Berlin', '__proto__']) {
        const res = await post('SaveGeneral', { timeZoneId: zone });
        assert.deepEqual([said(res), stored(file, 'general.timezone')], ['/Settings?tab=general&error=Please choose a valid time zone.', undefined], zone);
    }
    await post('SaveGeneral', { timeZoneId: ' Europe/Berlin\t' });
    assert.equal(stored(file, 'general.timezone'), 'Europe/Berlin');
    const cleared = await post('SaveGeneral', { timeZoneId: '  ' });
    assert.deepEqual([said(cleared), stored(file, 'general.timezone')],
        ["/Settings?tab=general&success=Time zone cleared. Times now follow each viewer's device.", null]);
});

test('without a list of zones the stored one stays chosen, and saving the card keeps it', async (t) => {
    const { file, ask } = settingsApp(t, { zones: NO_ZONES });
    setting(file, 'general.timezone', 'Europe/Berlin');
    const page = await (await ask(GENERAL)).text();
    assert.deepEqual([...page.split('name="timeZoneId"')[1]!.split('</select>')[0]!.matchAll(/<option value="([^"]*)"( selected="selected")?/g)].map((m) => [m[1], m[2] !== undefined]),
        [['', false], ['Europe/Berlin', true]]);
    const save = async (timeZoneId: string): Promise<unknown[]> =>
        [said(await ask('?handler=SaveGeneral', { form: { timeZoneId } })), stored(file, 'general.timezone')];
    assert.deepEqual(await save('Europe/Berlin'), ['/Settings?tab=general&success=Time zone saved. Times now display in the selected zone.', 'Europe/Berlin']);
    assert.deepEqual(await save('Etc/UTC'), ['/Settings?tab=general&error=Please choose a valid time zone.', 'Europe/Berlin']);
});

interface Case { readonly name: string; readonly path: string; readonly form?: Record<string, string>; readonly lang?: string }
interface Row { readonly Key: string; readonly Value?: unknown }
interface Written { readonly answer: { status: number; location: string }; readonly db: { AppSettings?: { added?: Row[]; changed?: Row[] } } }
const HANDLERS = /handler=(SaveGeneral|SavePublicBaseUrl|SaveInternet|SaveNotifications|ClearNtfyToken)$/;

test('the recorded forms one after the other: the same answers, and the same rows written', async (t) => {
    const cases = ((await contract('writes/page-config.mjs')).default as Case[]).filter((c) => HANDLERS.test(c.path));
    assert.equal(cases.length, 15);
    const records = JSON.parse(readFileSync(new URL('../../tests/contract/expected/writes-page-config.json', import.meta.url), 'utf8')) as Record<string, Written>;
    const { file, ask } = settingsApp(t, { host: host() });
    setting(file, 'general.timezone', 'Europe/Berlin');
    const OLD = '2026-01-01 00:00:00';
    for (const { name, path, form = {}, lang = 'en' } of cases) {
        sql(file, 'UPDATE AppSettings SET UpdatedAt = ?', OLD);
        const { answer: want, db } = records[`${name}|admin|${lang}`]!;
        // The list of this test has two zones, the recorded one of the .NET app every zone of the computer
        const sent = Object.fromEntries(Object.entries(form).map(([key, value]) => [key, value === 'Asia/Tokyo' ? 'Etc/UTC' : value]));
        const res = await ask(path.replace('/Settings', ''), { form: sent, lang });
        assert.deepEqual([res.status, res.headers.get('location')], [want.status, want.location], name);
        // Every row that was written, also with the value it had
        const written = rows(file, 'SELECT Key, Value FROM AppSettings WHERE UpdatedAt <> ? ORDER BY Id', OLD);
        const { added = [], changed = [] } = db.AppSettings ?? {};
        assert.deepEqual(written.map((r) => r['Key']), [...added, ...changed].map((r) => r.Key), name);
        for (const { Key, Value } of [...added, ...changed]) {
            const value = Array.isArray(Value) ? Value[1] : Value;
            if (value === undefined) continue;
            assert.equal(stored(file, Key), value === 'Asia/Tokyo' ? 'Etc/UTC' : value === '<secret>' ? form['ntfyToken'] : value, `${name} ${Key}`);
        }
    }
});

test('the refused forms: the recorded answers, nothing written; other roles are sent to the sign-in page', async (t) => {
    const cases = ((await contract('cases/unsafe-pages-admin.mjs')).default as Case[]).filter((c) => HANDLERS.test(c.path) && !c.name.endsWith('-no-csrf'));
    assert.deepEqual(cases.map((c) => c.name), ['save-general-bad-zone', 'save-public-base-url-bad', 'save-internet', 'save-notifications', 'clear-ntfy-token']);
    const { file, ask } = settingsApp(t, { host: host() });
    const before = settingsOf(file, '');
    for (const { name, path, form = {} } of cases) for (const lang of LANGS) for (const [identity, roles] of Object.entries(ROLES)) {
        // What an admin may save has no recorded refusal
        if (identity === 'admin' && !name.includes('bad')) continue;
        const want = recorded('unsafe-pages-admin', `${name}|${identity}|${lang}`) as unknown as Written['answer'];
        const res = await ask(path.replace('/Settings', ''), { form, roles, lang });
        assert.deepEqual([res.status, res.headers.get('location')], [want.status, want.location], `${name} ${identity} ${lang}`);
    }
    assert.deepEqual(settingsOf(file, ''), before);
});

test('SavePublicBaseUrl: an absolute http or https address, without the slashes at its end', async (t) => {
    const { file, ask } = settingsApp(t);
    const post = poster(ask);
    const saves = async (publicBaseUrl: string): Promise<unknown> => {
        sql(file, "DELETE FROM AppSettings WHERE Key = 'app.publicBaseUrl'");
        const answer = said(await post('SavePublicBaseUrl', { publicBaseUrl }));
        const value = stored(file, 'app.publicBaseUrl');
        assert.ok(answer.includes(value === undefined ? '&error=Public base URL must be a valid http(s) URL' : '&success=Public base URL saved.'), publicBaseUrl);
        return value;
    };
    for (const [typed, value] of [['https://a.example.test', 'https://a.example.test'], [' http://10.0.0.5:5050/ ', 'http://10.0.0.5:5050'],
        ['HTTPS://a.example.test/base///', 'HTTPS://a.example.test/base'], ['https://[fd00::1]:8443', 'https://[fd00::1]:8443'], ['', null], [' \t', null]] as const)
        assert.equal(await saves(typed), value, typed);
    for (const typed of ['a.example.test', '/base', '//a.example.test', 'ftp://a.example.test', 'javascript:alert(1)', 'https://', 'https://a b', 'http://a:99999', 'file:///etc/passwd'])
        assert.equal(await saves(typed), undefined, typed);
});

test('the public address is a protected setting: who may not change it sees that instead of the form and is refused', async (t) => {
    hosted(t);
    const { file, ask } = settingsApp(t);
    sql(file, "INSERT INTO Users (Id, Username, PasswordHash, Role, IsActive, CreatedAt, SecurityStamp) VALUES (9, 'nina', 'x', 0, 1, '2026-01-01 00:00:00', 's')");
    setting(file, 'app.publicBaseUrl', 'https://a.example.test');
    const second: Ask = { user: { id: 9, username: 'nina', account: '9:1' } };
    const post = poster(ask);
    const page = await (await ask(GENERAL, second)).text();
    assert.ok(page.includes('Managed by the system administrator on this hosted instance.'));
    assert.ok(!page.includes('handler=SavePublicBaseUrl') && !page.includes('a.example.test') && page.includes('handler=SaveGeneral'));
    for (const publicBaseUrl of ['https://b.example.test', '', 'nonsense'])
        assert.equal(said(await post('SavePublicBaseUrl', { publicBaseUrl }, second)), '/Auth/Login', publicBaseUrl);
    assert.equal(stored(file, 'app.publicBaseUrl'), 'https://a.example.test');
    assert.ok((await (await ask(GENERAL)).text()).includes('handler=SavePublicBaseUrl'));
    assert.equal(said(await post('SavePublicBaseUrl', { publicBaseUrl: 'https://b.example.test' }, { user: { id: ALEX.id, username: ALEX.username, account: '1:1' } })),
        '/Settings?tab=general&success=Public base URL saved.');
    assert.equal(stored(file, 'app.publicBaseUrl'), 'https://b.example.test');
});

test('SaveInternet: the switch of the map links is saved, not sent is off, and nothing else is kept', async (t) => {
    const { file, ask } = settingsApp(t, { host: host() });
    const post = poster(ask);
    for (const [form, maps] of [[{ maps: 'x' }, 'false'], [{ maps: 'True' }, 'true'], [{}, 'false'], [{ maps: 'true', updates: 'true' }, 'true']] as const) {
        assert.equal(said(await post('SaveInternet', form)), '/Settings?tab=general&success=Connections saved.');
        assert.deepEqual(settingsOf(file, 'privacy.'), { 'privacy.maps': maps }, JSON.stringify(form));
    }
});

test('SaveNotifications: a typed token replaces the stored one, an empty field keeps it, and only ClearNtfyToken deletes it', async (t) => {
    const { file, ask } = settingsApp(t);
    const post = poster(ask);
    const token = (): unknown => stored(file, 'ntfy.token');
    await post('SaveNotifications', { ntfyServer: ' ', ntfyTopic: ' a ' });
    assert.deepEqual(settingsOf(file, 'ntfy.'), { 'ntfy.language': 'en', 'ntfy.notify.checkin': 'false', 'ntfy.notify.checkout': 'false', 'ntfy.notify.login': 'false', 'ntfy.notify.lost': 'false',
        'ntfy.notify.lowstock': 'false', 'ntfy.server': 'https://ntfy.sh', 'ntfy.topic': 'a' });
    await post('SaveNotifications', { ntfyToken: ' tk_1 ' });
    assert.equal(token(), 'tk_1');
    for (const blank of [undefined, '', ' \t']) {
        await post('SaveNotifications', blank === undefined ? {} : { ntfyToken: blank });
        assert.equal(token(), 'tk_1', JSON.stringify(blank));
    }
    const res = await post('ClearNtfyToken');
    assert.deepEqual([said(res), token()], ['/Settings?tab=notifications&success=Token cleared.', null]);
    assert.deepEqual(rows(file, "SELECT UpdatedAt FROM AppSettings WHERE Key = 'ntfy.token'")[0]!['UpdatedAt'], new Date(NOW).toISOString().replace('T', ' ').replace(/\.?0*Z$/, ''));
});

test('the push about software and licences (#459): on until it is switched off; its box is there and counts only while the module is on', async (t) => {
    const { file, ask } = settingsApp(t), post = poster(ask), key = 'ntfy.notify.software';
    const box = async (): Promise<string | undefined> => / id="ntfy-software" name="ntfyOnSoftware" value="true"( checked)?[^>]*><input type="hidden" name="ntfyOnSoftware" value="false" ?\/?>/.exec(await (await ask(NOTIFICATIONS)).text())?.[1] ?? '';
    // As a browser sends the form: the hidden field always, the box in front of it when it is ticked
    const save = async (...values: string[]): Promise<unknown> => {
        await ask('?handler=SaveNotifications', { form: new URLSearchParams([['ntfyTopic', 'a'], ...values.map((value) => ['ntfyOnSoftware', value])]) });
        return stored(file, key);
    };
    assert.deepEqual([await box(), await save(), await box()], [' checked', undefined, ' checked'], 'a page without the box');
    assert.deepEqual([await save('false'), await box(), await save(), await save('x')], ['false', '', 'false', 'false']);
    assert.deepEqual([await save('true', 'false'), await box()], ['true', ' checked']);
    setting(file, 'module.software.enabled', 'false');
    const page = await (await ask(NOTIFICATIONS)).text();
    assert.ok(!page.includes('ntfy-software') && !page.includes('Software or licence') && page.includes('id="ntfy-login"'));
    assert.equal(await save('false'), 'true', 'a page from before the module was switched off');
    assert.equal((await post('SaveNotifications', { ntfyTopic: 'b' })).status, 302);
    assert.equal(stored(file, key), 'true');
});

test('a save is all or nothing', async (t) => {
    const { file, ask } = settingsApp(t);
    const post = poster(ask);
    failing(file, 'BEFORE INSERT', 'AppSettings', 'full', `NEW."Key" IN ('ntfy.notify.login', 'privacy.maps')`);
    assert.deepEqual([(await post('SaveNotifications', { ntfyTopic: 'a', ntfyToken: 'tk' })).status, settingsOf(file, 'ntfy.')], [500, {}]);
    assert.deepEqual([(await post('SaveInternet')).status, settingsOf(file, 'privacy.')], [500, {}]);
});
