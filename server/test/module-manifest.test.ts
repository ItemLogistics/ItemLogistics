// The manifests of the modules (modules/<key>/module.ts, #65 step 15b): what read() makes of every stored form of every
// setting, that a key of AppSettings is written down once, that a manifest is plain data without code of the app, and that
// its defaults, limits, texts, links, tables and connections fit the rest of the server. What the code that asks makes of the forms is in
// module-settings.test.ts.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';
import { LOCAL_KEY_FILE, LOCAL_KEY_HEADER } from '../src/accounts/local-key.ts';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { hasTable, run } from '../src/db/db.ts';
import { SERVICES } from '../src/lib/outbound/get.ts';
import { email } from '../src/modules/email/module.ts';
import { read, readStored, switchText, type Module, type Setting } from '../src/modules/manifest.ts';
import { MODULES } from '../src/modules/registry.ts';
import { TABS as REPORT_TABS } from '../src/modules/reports/tabs.ts';
import { TABS as SETTINGS_TABS } from '../src/modules/settings/tabs.ts';
import { DEFAULT_LANGUAGE, LANGUAGES } from '../src/modules/texts/catalog.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { ROUTES } from '../src/routes/table.ts';
import { ROLES } from '../src/signin/rules.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { accessTo, folderOf, openDb, testPlace } from './any-db.ts';
import { newKey } from './helpers.ts';
import { SECOND, setting, sql } from './notify-helpers.ts';
import { assets, isBrowserScript, shell, texts, webText } from './pages-helpers.ts';
import { addConsumable, addKey, STAMP } from './public-api-helpers.ts';
import { settingsApp, ZONES } from './settings-helpers.ts';
import { ALEX, NOW, signinDb } from './signin-helpers.ts';
import { sentAgo } from './step7-helpers.ts';

const SRC = new URL('../src/', import.meta.url).pathname;
const sources = readdirSync(SRC, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.ts'))
    .map((e) => relative(SRC, join(e.parentPath, e.name))).filter((file) => !isBrowserScript(file)).sort();
const manifests = sources.filter((file) => /^modules\/[a-z-]+\/module\.ts$/.test(file));
/** The source without its comments */
const code = (file: string): string => readFileSync(join(SRC, file), 'utf8').replace(/^\s*(?:\/\/|\/?\*).*$/gm, '').replace(/\s\/\/ .*$/gm, '');
/** A script of the pages */
const script = (file: string): string => webText(`/js/${file}`);

const settingsOf = (module: Module): [name: string, setting: Setting][] => Object.entries({ ...module.form, ...module.own });
const SETTINGS = MODULES.flatMap((module) => settingsOf(module).map(([name, setting]) => ({ module: module.key, name, setting })));

/** What each form means, by the kind of the setting; undefined: no row */
function forms(s: Setting): [stored: string | null | undefined, value: unknown][] {
    const none = s.type === 'secret' ? null : s.default;
    const without: [undefined | null, unknown][] = [[undefined, none], [null, none]];
    switch (s.type) {
        case 'switch': return [...without, ['', s.default], ['true', true], ['false', false], ['True', s.default], ['FALSE', s.default], [' true', s.default], ['1', s.default], ['0', s.default]];
        case 'text': case 'secret': return [...without, ['', ''], [' ', ' '], ['Text', 'Text'], [' a ', ' a '], ['x'.repeat(s.max + 1), 'x'.repeat(s.max + 1)]];
        case 'number': return [...without, ['', none], [String(s.min), s.min], [String(s.min - 1), none], ['-3', none], [` ${s.min + 6} `, s.min + 6], ['+7', 7], ['007', 7], ['7.5', none], ['seven', none],
            ['2147483647', 2_147_483_647], ['2147483648', none]];
        case 'choice': return [...without, ['', none], ...s.options.flatMap(({ value }): [string, unknown][] => [[value, value], [value.toUpperCase(), /[a-z]/.test(value) ? none : value], [` ${value}`, none]]), ['other', none]];
    }
}

test('read: every stored form of every setting; a value outside the limits is read as it is', (t) => {
    const db = openDb(testPlace(t));
    t.after(() => db.close());
    for (const { module, name, setting: s } of SETTINGS) for (const [stored, value] of forms(s)) {
        run(db, 'DELETE FROM AppSettings');
        if (stored !== undefined) run(db, "INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES (?, ?, '2026-01-01 00:00:00')", s.key, stored);
        assert.deepEqual([read(db, s), readStored(db, s)], [value, stored ?? null], `${module}.${name}: ${JSON.stringify(stored)?.slice(0, 40)}`);
    }
});

test('the settings: the keys, the kinds, the defaults and the limits; how a switch is stored', () => {
    const limits = (s: Setting): string => (s.type === 'number' ? ` ${s.min}..${s.max}` : 'max' in s ? ` ..${s.max}` : s.type === 'choice' ? ` ${s.options.map((o) => o.value).join('|')}` : '');
    const shown = SETTINGS.map(({ module, name, setting: s }) => `${module}.${name} ${s.type} ${s.key} ${s.type === 'secret' ? '-' : JSON.stringify(s.default)}${limits(s)}`);
    assert.deepEqual(shown, [
        'sds.pubchem switch privacy.lookup.pubchem true',
        'cost.currency text module.cost.currency "$" ..8',
        'forecast.windowDays number module.forecast.windowdays 30 1..3650',
        'kits.reconcileEnabled switch module.kits.reconcile false',
        'kits.mode choice module.kits.reconcile.mode "used" used|remain',
        'services.name text module.services.name "" ..40',
        'asset-number.name text module.asset-number.name "" ..40',
        'machines.ask switch module.machines.ask false',
        'seals.note text module.seals.note "" ..60',
        'scan-views.returns choice module.scan-views.returns "ask" ask|stock|check',
        'email.host text module.email.smtpHost "" ..253',
        'email.port number module.email.smtpPort 587 1..65535',
        'email.security choice module.email.smtpSecurity "starttls" starttls|tls|none',
        'email.user text module.email.smtpUser "" ..320',
        'email.password secret module.email.smtpPassword - ..1024',
        'email.fromAddress text module.email.fromAddress "" ..1024',
        'email.fromName text module.email.fromName "" ..1024',
        'email.roles text email.roles "" ..26',
        'email.recipients text email.recipients "" ..8000',
        'email.checkout switch email.notify.checkout false',
        'email.checkin switch email.notify.checkin false',
        'email.lost switch email.notify.lost true',
        'email.lowstock switch email.notify.lowstock true',
        'email.login switch email.notify.login false',
        'email.software switch email.notify.software true',
        'email.summary choice email.summary.mode "off" off|daily|weekly',
        'email.language choice email.language "en" en|de',
        'lookup.openlibrary switch privacy.lookup.openlibrary true',
        'lookup.upcitemdb switch privacy.lookup.upcitemdb true',
        'lookup.openfoodfacts switch privacy.lookup.openfoodfacts true',
        'search.product switch module.search.product true',
        'search.hazard switch module.search.hazard true',
        'search.serials switch module.search.serials true',
        'search.checkouts switch module.search.checkouts true',
        'search.closed switch module.search.closed false',
        'search.log switch module.search.log false',
        'search.similar switch module.search.similar true',
        'audit.keep choice module.audit.keep "forever" forever|1|2|3|5|10',
    ]);
    assert.equal(new Set(SETTINGS.map(({ setting: s }) => s.key)).size, SETTINGS.length, 'a key twice');
    for (const { module, name, setting: s } of SETTINGS) {
        const at = `${module}.${name}`;
        if (s.type === 'choice') assert.ok(s.options.some((o) => o.value === s.default), at);
        if (s.type === 'number') assert.ok(s.min <= s.default && s.default <= s.max, at);
        if (s.type === 'text') assert.ok(s.default.length <= s.max, at);
        // Without "false", a switch that is on by default could never be stored as off
        if (s.type === 'switch') assert.deepEqual([switchText(s, true), switchText(s, false)], ['true', at === 'kits.reconcileEnabled' || at === 'machines.ask' ? null : 'false'], at);
    }
    assert.equal(email.own.roles.max, ROLES.join(',').length, 'all roles ticked');
    const language = SETTINGS.find(({ setting: s }) => s.key === 'email.language')!.setting;
    assert.ok(language.type === 'choice' && language.default === DEFAULT_LANGUAGE);
    assert.deepEqual(language.options.map((o) => o.value), LANGUAGES, 'the languages of the texts');
});

test('the compiler refuses a secret in the generated form', () => {
    const secret = { type: 'secret', key: 'module.x.secret', label: 'x', max: 1 } as const;
    const base = { key: 'x', name: 'x', description: 'x', icon: 'bi-x', enabledByDefault: false } as const;
    const own: Module = { ...base, own: { secret } };
    // @ts-expect-error a page would show it
    const form: Module = { ...base, form: { secret } };
    assert.ok(own.own !== undefined && form.form !== undefined);
});

test('a key of a manifest is written only there', () => {
    // Also the start of one that is put together: 'module.email.' + name, `email.notify.${event}`
    const starts = [...new Set(SETTINGS.map(({ setting: s }) => s.key.slice(0, s.key.lastIndexOf('.') + 1)))].filter((start) => !['email.'].includes(start));
    const spelled = (text: string): string[] => [
        ...SETTINGS.map(({ setting: s }) => s.key).filter((key) => ["'", '"', '`'].some((q) => text.includes(q + key + q))),
        ...starts.filter((start) => ["'", '"', '`'].some((q) => text.includes(`${q}${start}${q}`)) || text.includes(`\`${start}\${`)),
    ];
    assert.deepEqual(spelled("a('email.roles'); b(`email.notify.${event}`); c('module.email.' + name)"), ['email.roles', 'module.email.', 'email.notify.']);
    const found = sources.flatMap((file) => spelled(code(file)).map((key) => `${file}: ${key}`));
    assert.deepEqual(found.sort(), MODULES.flatMap((m) => settingsOf(m).map(([, s]) => `modules/${m.key}/module.ts: ${s.key}`)).sort());
});

test('a manifest imports only its types, N and its translations, and the registry no package', () => {
    assert.equal(manifests.length, MODULES.length);
    const imports = (file: string): RegExpMatchArray[] => [...code(file).matchAll(/^(?:import|export)\s+(type\s)?[^;]*?from\s+'([^']+)'(?: with \{ type: 'json' \})?;/gm)];
    for (const file of manifests) assert.deepEqual(imports(file).map((m) => m[0]), ["import { N, type Module } from '../manifest.ts';", "import de from './de.json' with { type: 'json' };"], file);
    const seen = new Set<string>(), packages: string[] = [];
    const follow = (file: string): void => {
        if (seen.has(file)) return;
        seen.add(file);
        for (const [, type, from] of imports(file)) {
            if (type !== undefined) continue;
            if (from!.endsWith('.json')) continue;
            if (from!.startsWith('.')) follow(join(dirname(file), from!)); else if (!from!.startsWith('node:')) packages.push(`${file}: ${from}`);
        }
    };
    follow('modules/registry.ts');
    assert.deepEqual(packages, []);
    assert.ok(seen.has('modules/manifest.ts') && seen.has('lib/settings.ts') && manifests.every((file) => seen.has(file)));
    assert.deepEqual([...seen].filter((file) => /^(?:pages|front|notify|signin|routes)\/|routes\.ts$/.test(file)), []);
});

test('the tables are in the database, each with one module', (t) => {
    const db = openDb(testPlace(t));
    t.after(() => db.close());
    const tables = MODULES.flatMap((m) => m.tables ?? []);
    assert.deepEqual(tables.filter((table) => !hasTable(db, table)), []);
    assert.equal(new Set(tables).size, tables.length);
});

test('the connections: their hosts are those the lookups ask, their switch is one in the form of the module, and the overview shows them', async (t) => {
    const connections = MODULES.flatMap((m) => (m.connections ?? []).map((c) => ({ module: m, ...c })));
    const page = await (await settingsApp(t).ask('?tab=general')).text();
    for (const { module, name, servers, switch: by } of connections) {
        assert.ok(by === undefined || module.form?.[by]?.type === 'switch', `${module.key}: ${by}`);
        assert.ok(page.includes(`>${name.replaceAll('&', '&amp;')}</a><small>${servers}</small>`), `${module.key}: ${name}, ${servers}`);
    }
    for (const [service, { origin, domain }] of Object.entries(SERVICES)) {
        const host = new URL(origin).hostname, own = SETTINGS.find((s) => s.name === service)!.setting;
        assert.deepEqual(connections.filter((c) => c.switch === service).map((c) => c.hosts), [[host]], service);
        assert.equal(own.hint, `${host}, *.${domain}`, service);
    }
    assert.equal(connections.flatMap((c) => c.hosts).length, Object.keys(SERVICES).length);
});

/** A text as a page shows it */
const escaped = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
const quoted = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test('the forms: each label, hint and option stands at its field on the screen of its module', async (t) => {
    const { ask } = settingsApp(t);
    for (const module of MODULES) for (const [name, s] of Object.entries(module.form ?? {})) {
        const page = await (await ask(`?tab=modules&section=${module.key}`)).text(), at = `${module.key}.${name}`;
        const label = (text: string): string => `<label[^>]*>${quoted(escaped(text))}</label>`;
        const input = (value = ''): string => `<input[^>]* name="${name}"${value === '' ? '' : `[^>]* value="${value}"`}[^>]*>`;
        // A switch and an option have their label behind the field, a number and a text before it, a choice a heading
        const field = s.type === 'switch' ? `${input()}\\s*<div>\\s*${label(s.label)}` : s.type === 'choice' ? `id="(${module.key}-${name}-label)">${quoted(escaped(s.label))}</span>\\s*<div role="radiogroup" aria-labelledby="\\1"`
            : `${label(s.label)}\\s*<div>\\s*${input()}`;
        assert.match(page, new RegExp(field), at);
        if (s.type === 'choice') for (const o of s.options) assert.match(page, new RegExp(`${input(o.value)}\\s*${label(o.count === undefined ? o.label : o.label.replace('{0}', String(o.count)))}`), `${at}: ${o.value}`);
        if (s.hint !== undefined) assert.ok(page.includes(`class="form-text">${escaped(s.hint)}`), at);
    }
});

test('the texts of the mail settings are those their scripts show at the field', () => {
    const server = script('mail-settings.js'), notify = script('mail-notify.js');
    const labelled = (id: string, at = 'grid') => (label: string): string => `field(${at}, '${id}', t('${label}')`;
    const event = (key: string) => (label: string): string => `['${key}', t('${label}')]`;
    const fields: Record<Exclude<keyof typeof email.own, 'language'>, [script: string, shown: (label: string) => string]> = {
        host: [server, labelled('host')], port: [server, labelled('port')], security: [server, labelled('security')], user: [server, labelled('user')],
        password: [server, labelled('password')], fromAddress: [server, labelled('from')], fromName: [server, labelled('name')],
        roles: [notify, (label) => `var to = group(form, t('${label}')`], recipients: [notify, labelled('recipients', 'form')], summary: [notify, labelled('summary', 'form')],
        checkout: [notify, event('checkout')], checkin: [notify, event('checkin')], lost: [notify, event('lost')], lowstock: [notify, event('lowstock')], login: [notify, event('login')], software: [notify, event('software')],
    };
    // The language is no field
    assert.deepEqual(Object.keys(email.own).filter((name) => !(name in fields)), ['language']);
    for (const [name, [source, shown]] of Object.entries(fields)) {
        const s: Setting = email.own[name as keyof typeof fields], from = source.indexOf(shown(s.label));
        assert.ok(from >= 0, `${name}: ${s.label}`);
        // The hint is in the same call, the options are just above it
        if (s.hint !== undefined) assert.ok(source.slice(from, source.indexOf(';', from)).includes(`t('${s.hint}')`), `${name}: ${s.hint}`);
        if (s.type === 'choice') assert.ok(source.slice(0, from).includes(`[${s.options.map((o) => `['${o.value}', t('${o.label}')]`).join(', ')}]`), name);
    }
});

test('the links: a tab that is there, shown on the screen of the module, and gone with the module they need', async (t) => {
    const links = MODULES.flatMap((m) => (m.links ?? []).map((link) => ({ module: m.key, ...link })));
    assert.ok(links.length > 0);
    const tabs: Record<string, readonly string[]> = { '/Settings': SETTINGS_TABS.map((tab) => tab.key), '/Reports': REPORT_TABS.map((tab) => tab.name) };
    for (const { module, label, href, needs } of links) {
        const { pathname, searchParams } = new URL(href, 'http://node');
        assert.ok(tabs[pathname]?.includes(searchParams.get('tab')!), href);
        const shown = async (off: readonly string[]): Promise<boolean> => {
            const page = await (await settingsApp(t, { off }).ask(`?tab=modules&section=${module}`)).text();
            return new RegExp(`<a href="${quoted(escaped(href))}"[^>]*>(?:<i [^>]*></i>)?${quoted(escaped(label))}</a>`).test(page);
        };
        assert.equal(await shown([]), true, `${href}: ${label}`);
        assert.equal(pathname === '/Reports' ? needs : undefined, needs, href);
        if (needs !== undefined) assert.deepEqual([MODULES.some((m) => m.key === needs), await shown([needs])], [true, false], href);
    }
});

test('no page, no GET route and no log line holds a secret, for an admin and for a guest', async (t) => {
    const secrets = SETTINGS.filter(({ setting: s }) => s.type === 'secret');
    assert.ok(secrets.length > 0);
    const marker = 'M4RK3R-secret', key = newKey(), local = 'A'.repeat(64), file = signinDb(t), lines: unknown[] = [];
    const log = (level: string, msg: string, fields = {}): void => void lines.push({ level, msg, ...fields });
    const now = (): number => NOW;
    for (const module of MODULES) setting(file, `module.${module.key}.enabled`, 'true');
    for (const { setting: s } of secrets) setting(file, s.key, marker);
    // What the routes with a number ask for
    addConsumable(file, 'Drill', { sku: 'x' });
    sql(file, `INSERT INTO Clients (Id, FirstName, LastName, CreatedAt, UpdatedAt) VALUES (1, 'Ada', 'Mueller', ?, ?)`, STAMP, STAMP);
    sql(file, "INSERT INTO ClientMachines (Id, ClientId, Name, Number, NumberKey, CreatedAt) VALUES (1, 1, 'Office PC', 'pc-1', 'PC-1', ?)", STAMP);
    sql(file, `INSERT INTO Vendors (Id, Name, CreatedAt, UpdatedAt) VALUES (1, 'Acme', ?, ?)`, STAMP, STAMP);
    sql(file, "INSERT INTO PreparedOrders (Id, ForName, ReviewOn, CreatedAt, CreatedBy) VALUES (1, 'Ada', '2099-01-01', ?, 'alex')", STAMP);
    sql(file, "INSERT INTO ClientServices (Id, ClientId, Name, CreatedAt, UpdatedAt) VALUES (1, 1, 'Maintenance', ?, ?)", STAMP, STAMP);
    sql(file, "INSERT INTO SoftwareEntries (Id, Name, Seats, LicenceKey, CreatedAt, UpdatedAt) VALUES (1, 'Adobe CC', 5, ?, ?, ?)", marker, STAMP, STAMP);
    writeFileSync(join(folderOf(file), LOCAL_KEY_FILE), local);
    const sessions = createSessionStore(file, { now });
    const cookie = `inv_session=${sessions.start({ userId: ALEX.id, username: ALEX.username, persistent: false, replaces: [] })}`;
    const app = createApp(key, texts, log, { assets, db: accessTo(file), sessions, now, zones: ZONES, notify: { place: file, second: SECOND, outbound: 'loopback', now, log } });
    const admin = { [ROLES_HEADER]: 'Admin', [USER_HEADER]: Buffer.from(JSON.stringify({ id: ALEX.id, username: ALEX.username, account: '1:1' })).toString('base64url'),
        Cookie: cookie, 'X-Api-Key': addKey(file, 'marker').key, [LOCAL_KEY_HEADER]: local };
    const ask = async (path: string, as: Record<string, string>): Promise<number> => {
        const page = { user: as === admin ? {} : null, path: path.split('?')[0]!, returnUrl: encodeURIComponent(path) };
        const answer = await app.request(path, { headers: { [KEY_HEADER]: key, [CULTURE_HEADER]: 'en', ...sentAgo(), ...as, [SHELL_HEADER]: encodeShell(shell(page)) } });
        const text = await answer.text();
        assert.ok(!(text + JSON.stringify([...answer.headers])).includes(marker), path);
        if (path === '/api/mail/settings' && as === admin) assert.equal((JSON.parse(text) as { smtp: { passwordSet: boolean } }).smtp.passwordSet, true);
        return answer.status;
    };
    const values: Record<string, string> = { id: '1', itemId: '1', kitCheckoutId: '1', code: 'de', requestId: 'x', sku: 'x' };
    const queries: Record<string, readonly string[]> = {
        '/Settings': [...SETTINGS_TABS.map((tab) => `?tab=${tab.key}`), ...MODULES.map((m) => `?tab=modules&section=${m.key}`)],
        '/Reports': REPORT_TABS.map((tab) => `?tab=${tab.name}`), '/api/inventory/status': ['?sku=x'], '/api/scan': ['?code=x'],
    };
    const other: string[] = [];
    for (const { method, pattern, handlers, extra } of ROUTES) {
        if (method !== 'GET' || extra === true) continue;
        const path = pattern.replace(/\{(?:\*\*)?(\w+)(?::int)?\}/g, (_, name: string) => values[name] ?? assert.fail(`${pattern}: no value`));
        // A backup is the whole database with the password in it, as the card of the mail server says
        const files = (handlers ?? []).filter((name) => name !== 'DownloadBackup').map((name) => `?handler=${name}`);
        for (const query of ['', ...(queries[pattern] ?? []), ...files]) {
            const status = await ask(path + query, admin);
            if (status !== 200) other.push(`${status} ${path}${query}`);
            assert.ok(await ask(path + query, {}) < 500, path + query);
        }
    }
    // Else a route was not reached, and this test says nothing about it
    assert.deepEqual(other, ['302 /language/de', '302 /Auth/Login', '302 /Auth/ForgotPassword',
        '302 /Auth/Setup', '400 /api/inventory/status', '400 /api/scan',
        // No piece with a serial number, and without HTTPS no certificate for the devices (ca-file.test.ts)
        '404 /api/seals/1', '404 /ca.crt', '404 /ca.pem', '404 /ca-new.crt']);
    assert.ok(!JSON.stringify(lines).includes(marker));
});
