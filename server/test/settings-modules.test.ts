// The tab "Modules" of the Settings page (#65 step 11, modules/settings/{modules,module-screen}.ts and modules/<key>/panel.ts)
// against what the contract test recorded of the page: the list and every section, with the modules on and off,
// in both languages. Then the script of each section, what the sections show of the saved values, who may switch the email
// module, and ToggleModule: its answers as recorded, the rows it writes, and an odd form. SaveModule: module-screen.test.ts.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { MODULES } from '../src/modules/registry.ts';
import { eventsOf } from '../src/modules/webhooks/panel.ts';
import { SOFTWARE_EVENT } from '../src/notify/due-plan.ts';
import type { At } from './any-db.ts';
import { contract, recorded, recordedPage } from './contract-records.ts';
import { beginHistory } from './db-helpers.ts';
import { rows, setting, sql } from './notify-helpers.ts';
import { fingerprintLib, isBrowserScript } from './pages-helpers.ts';
import { settingsApp } from './settings-helpers.ts';
import { ALEX } from './signin-helpers.ts';

const SECTIONS = ['sds', 'cost', 'maintenance', 'forecast', 'kits', 'email', 'webhooks', 'api', 'numbers', 'services', 'asset-number', 'machines', 'seals', 'scan-views', 'lookup', 'search', 'audit'];
const LANGS = ['en', 'de'] as const;
const OFF = ['asset-number', 'orders', 'services', 'software', 'seals', 'scan-views'];
/** As the contract test records the page: with every module on but those of the additional number (#457), of the prepared orders (#454), of the contracts (#461), of the software (#459) and of the seals (#460), which are off there as in a new installation. */
const asRecorded: typeof settingsApp = (t, options) => {
    const app = settingsApp(t, options);
    for (const key of OFF) setting(app.file, `module.${key}.enabled`, 'false');
    return app;
};
const section = (name: string): string => `?tab=modules&section=${name}`;

interface Digest { readonly forms: unknown[]; readonly headings: string[]; readonly alerts: string[]; readonly tabs: string[]; readonly nav: string[]; readonly buttons: string[] }
const digest = (await contract('lib/digest.mjs')).htmlDigest as (html: string) => Digest;
const recordedDigest = (area: string, key: string): Digest => (recorded(area, key) as unknown as { body: Digest }).body;
/** The page's content as the contract test writes it: a line for each tag and text */
const contentOf = (page: string, options?: object): { hash: string; text: string } => {
    const { record, parts } = fingerprintLib.fingerprint(page, options);
    return { hash: record.body, text: parts.find((part) => part.hash === record.body)!.lines.join('\n') };
};
const ownScripts = (page: string): string[] => [...page.matchAll(/<script src="(\/js\/(?:settings|mail)-[a-z-]+\.js)\?v=/g)].map((m) => m[1]!);
/** What the list shows of each module: the value its switch sends, whether it stands on, its label, and the text in place of the button */
const switchesOf = (page: string): Record<string, unknown> => Object.fromEntries(page.split('<li class="il-line il-mod"').slice(1).map((card) => [
    /name="key" value="([^"]*)"/.exec(card)?.[1],
    { sends: /name="enabled" value="([^"]*)"/.exec(card)?.[1], checked: /<input class="form-check-input"[^>]*? checked/.test(card),
        label: /<label class="form-check-label" for="module-[a-z-]+">([^<]*)</.exec(card)?.[1], button: /<\/form>\s*<a href="[^"]*&amp;section=/.test(card),
        hint: /<small class="il-mod-hint">([^<]*)<\/small>/.exec(card)?.[1] ?? null },
]));
/** The value of an AppSettings row: undefined without the row, null for NULL */
const stored = (file: At, key: string): unknown => rows(file, 'SELECT Value FROM AppSettings WHERE Key = ?', key)[0]?.['Value'];

/** PROFESSIONAL_SERVICES_HOSTED for one test */
function hosted(t: TestContext, value: string): void {
    const before = process.env['PROFESSIONAL_SERVICES_HOSTED'];
    t.after(() => {
        if (before === undefined) delete process.env['PROFESSIONAL_SERVICES_HOSTED'];
        else process.env['PROFESSIONAL_SERVICES_HOSTED'] = before;
    });
    process.env['PROFESSIONAL_SERVICES_HOSTED'] = value;
}

test('the list and every section with the modules on: the whole content is the recorded one', async (t) => {
    const { file, ask } = asRecorded(t);
    setting(file, 'module.kits.reconcile', 'true');
    // The contract test has a history, and nobody has checked it; how long it is, is not recorded (cases/fingerprints.mjs)
    beginHistory(file);
    for (const [name, query] of [['settings-modules', '?tab=modules'], ...SECTIONS.map((s) => [`settings-modules-${s}`, section(s)] as const)] as const)
        for (const lang of LANGS) {
            const key = `${name}|admin|${lang}`;
            const got = contentOf(await (await ask(query, { lang })).text(), name === 'settings-modules-audit' ? { maskIds: ['audit-entries', 'audit-size', 'audit-last'] } : {});
            assert.equal(`${got.text}\n`.trim(), recordedPage('fingerprints', key).trim(), key);
            assert.equal(got.hash, recorded('fingerprints', key).fingerprint!.body, key);
        }
});

test('with its module off the list has no button to a section, and the section says only that', async (t) => {
    // The digest holds no values, checked boxes or labels: the switches are compared on their own
    const WORDS = { en: { on: 'Enabled', off: 'Disabled', hint: 'Enable to configure' }, de: { on: 'Aktiviert', off: 'Deaktiviert', hint: 'Zum Einrichten aktivieren' } };
    for (const module of [...SECTIONS, 'reports', 'labels']) {
        const { file, ask } = asRecorded(t, { off: [module] });
        setting(file, 'module.kits.reconcile', 'true');
        for (const lang of LANGS) for (const name of (module === 'labels' ? [null] : [null, module === 'reports' ? 'maintenance' : module])) {
            const key = `settings/settings-modules${name === null ? '' : `-${name}`}|admin|${lang}|off:${module}`;
            const query = name === null ? '?tab=modules' : section(name);
            const want = recordedDigest(`modules-off-${module}`, key);
            const page = await (await ask(query, { lang, shell: { returnUrl: encodeURIComponent(`/Settings${query}`) } })).text();
            const got = digest(page);
            assert.deepEqual({ forms: got.forms, headings: got.headings, tabs: got.tabs, buttons: got.buttons, nav: got.nav, alerts: got.alerts },
                { forms: want.forms, headings: want.headings, tabs: want.tabs, buttons: want.buttons, nav: want.nav, alerts: want.alerts }, key);
            if (name === module) assert.deepEqual(ownScripts(page), [], key);
            if (name === null) assert.deepEqual(switchesOf(page), Object.fromEntries(MODULES.map((m) => {
                const [on, configure] = [m.key !== module && !OFF.includes(m.key), SECTIONS.includes(m.key)];
                return [m.key, { sends: on ? 'false' : 'true', checked: on, label: WORDS[lang][on ? 'on' : 'off'], button: on && configure,
                    hint: !on && configure ? WORDS[lang].hint : null }];
            })), key);
        }
    }
});

test('each section loads its own script; an unknown or differently spelled section shows nothing', async (t) => {
    const { ask } = settingsApp(t);
    const scripts: Record<string, string[]> = { sds: ['/js/settings-lookups.js', '/js/settings-sds.js'], lookup: ['/js/settings-lookups.js'], cost: ['/js/settings-cost.js'], forecast: ['/js/settings-forecast.js'],
        webhooks: ['/js/settings-webhooks.js'], api: ['/js/settings-apikeys.js'], email: ['/js/mail-settings.js', '/js/mail-notify.js'], maintenance: [], kits: [], numbers: [], services: [], 'asset-number': [], machines: [], seals: [], 'scan-views': [], search: [], audit: ['/js/settings-audit.js'] };
    for (const name of SECTIONS) assert.deepEqual(ownScripts(await (await ask(section(name))).text()), scripts[name], name);
    assert.deepEqual(ownScripts(await (await ask('?tab=modules')).text()), []);
    const nothing = contentOf(await (await ask(section('nothing'))).text());
    assert.ok(!nothing.text.includes('tab=modules&section='));
    for (const name of ['COST', 'jobs', '__proto__', 'constructor']) {
        const page = await (await ask(section(name))).text();
        assert.deepEqual([contentOf(page).hash, ownScripts(page)], [nothing.hash, []], name);
    }
    // Nobody but an admin gets the list, a section or its script
    for (const roles of ['Manager', 'Viewer']) {
        const none = contentOf(await (await ask('?tab=nothing', { roles })).text()).hash;
        for (const query of ['?tab=modules', ...SECTIONS.map(section)]) {
            const page = await (await ask(query, { roles })).text();
            assert.deepEqual([contentOf(page).hash, ownScripts(page)], [none, []], `${roles} ${query}`);
        }
    }
});

test('the values the sections show: the currency text exactly as entered, the days, the two kit settings, the lookup services', async (t) => {
    const { file, ask } = settingsApp(t);
    const text = '<b>"CHF"</b> & \'x\'';
    setting(file, 'module.cost.currency', text);
    const cost = await (await ask(section('cost'))).text();
    assert.ok(cost.includes('name="currency" value="&lt;b&gt;&quot;CHF&quot;&lt;/b&gt; &amp; &#39;x&#39;"'));
    assert.ok(!cost.includes('<b>"CHF"'));
    for (const [value, days] of [['45', '45'], [' 7 ', '7'], ['0', '30'], ['-3', '30'], ['x', '30'], ['2147483648', '30'], [null, '30']] as const) {
        setting(file, 'module.forecast.windowdays', value);
        assert.match(await (await ask(section('forecast'))).text(), new RegExp(`name="windowDays" value="${days}"`), String(value));
    }
    for (const [reconcile, mode, checked] of [['true', 'remain', ['kits-reconcileEnabled', 'kits-mode-remain']], [null, null, ['kits-mode-used']],
        ['false', 'other', ['kits-mode-used']]] as const) {
        setting(file, 'module.kits.reconcile', reconcile);
        setting(file, 'module.kits.reconcile.mode', mode);
        const page = await (await ask(section('kits'))).text();
        assert.deepEqual([...page.matchAll(/id="(kits-[a-zA-Z-]+)"[^>]*? checked/g)].map((m) => m[1]), checked, `${reconcile} ${mode}`);
    }
    // A service is on unless its switch says "false"; with the last one off the screen says that the module may go too
    const on = async (name: string): Promise<unknown[]> => {
        const page = await (await ask(section(name))).text();
        return [[...page.matchAll(/id="(?:lookup|sds)-([a-z]+)" name="\1"[^>]*? checked/g)].map((m) => m[1]), page.includes('id="lookup-all-off"')];
    };
    const services = ['openlibrary', 'upcitemdb', 'openfoodfacts'], left = [...services];
    assert.deepEqual([await on('lookup'), await on('sds')], [[services, false], [['pubchem'], false]]);
    for (const service of services) {
        setting(file, `privacy.lookup.${service}`, 'false');
        left.shift();
        assert.deepEqual([await on('lookup'), await on('sds')], [[left, left.length === 0], [['pubchem'], false]], service);
    }
    setting(file, 'privacy.lookup.pubchem', 'false');
    assert.deepEqual(await on('sds'), [[], false]);
});

test('the forms carry the token; the events of a new endpoint are all chosen', async (t) => {
    const { file, ask } = settingsApp(t);
    const tokens = (page: string, action: string): number =>
        [...page.matchAll(new RegExp(`action="/Settings\\?handler=${action}">[\\s\\S]*?name="__RequestVerificationToken" type="hidden" value="([\\w-]{86})"></form>`, 'g'))].length;
    assert.equal(tokens(await (await ask('?tab=modules')).text(), 'ToggleModule'), MODULES.length);
    for (const name of ['sds', 'cost', 'forecast', 'kits', 'lookup']) assert.equal(tokens(await (await ask(section(name))).text(), 'SaveModule'), 1, name);
    // Every event the app sends is offered, those of a module while it is on
    const chosen = async (): Promise<string[]> => [...(await (await ask(section('webhooks'))).text()).matchAll(/class="form-check-input wh-event" type="checkbox" value="([a-z.]+)" id="wh-ev-\1" checked/g)].map((m) => m[1]!);
    const all = eventsOf({ kits: true, maintenance: true, software: true }), ofItems = all.filter((event) => event.startsWith('item.'));
    for (const [kits, maintenance, software, more] of [['false', 'false', 'false', []], ['true', 'false', 'false', ['kit.checkout']], ['false', 'true', 'false', ['maintenance.out', 'maintenance.returned']],
        ['false', 'false', 'true', ['software.due']], ['true', 'true', 'true', ['kit.checkout', 'maintenance.out', 'maintenance.returned', 'software.due']]] as const) {
        setting(file, 'module.software.enabled', software);
        setting(file, 'module.kits.enabled', kits);
        setting(file, 'module.maintenance.enabled', maintenance);
        assert.deepEqual(await chosen(), [...ofItems, ...more], `kits ${kits}, maintenance ${maintenance}, software ${software}`);
    }
    const src = new URL('../src/', import.meta.url), sent = new Set<string>();
    for (const name of readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !isBrowserScript(f)))
        for (const [, event] of readFileSync(new URL(name, src), 'utf8').matchAll(/(?:change\.event\(|recordEvent\(change, )'([a-z.]+)'/g)) sent.add(event!);
    // That of the day about software and licences is no booking's (notify/due-plan.ts)
    assert.deepEqual([...sent, SOFTWARE_EVENT].sort(), [...all].sort(), 'the events of the bookings are those that can be chosen');
});

test('ToggleModule: the row of each module on and off, the message with its name, a key in any case', async (t) => {
    const { file, ask } = settingsApp(t);
    const toggle = async (form: Record<string, string>, lang: 'en' | 'de' = 'en') => (await ask('?handler=ToggleModule', { form, lang })).headers.get('location');
    for (const { key, enabledByDefault } of MODULES) for (const [enabled, value] of [['false', enabledByDefault ? 'false' : null], ['true', 'true']] as const) {
        assert.match(String(await toggle({ key, enabled })), /^\/Settings\?tab=modules&success=[^&]+$/);
        assert.equal(stored(file, `module.${key}.enabled`), value, `${key} ${enabled}`);
    }
    const answer = (key: string): string => (recorded('writes-page-config', key) as unknown as { location: string }).location;
    assert.equal(await toggle({ key: 'forecast', enabled: 'false' }), answer('toggle-module-en|admin|en'));
    assert.equal(await toggle({ key: 'forecast', enabled: 'true' }, 'de'), answer('toggle-module-de|admin|de'));
    // Without "enabled", or with something that is neither, it is off; the key's own spelling is stored
    await toggle({ key: 'SDS' });
    assert.deepEqual([stored(file, 'module.sds.enabled'), stored(file, 'module.SDS.enabled')], [null, undefined]);
    await toggle({ key: 'Cost', enabled: 'on' });
    assert.equal(stored(file, 'module.cost.enabled'), null);
    const before = rows(file, 'SELECT * FROM AppSettings ORDER BY Id');
    // The Kelvin sign is no k
    for (const form of [{ key: 'nope', enabled: 'true' }, {}, { key: ' ' }, { key: ' sds', enabled: 'true' }, { key: '\u212Aits', enabled: 'true' }] as Record<string, string>[])
        for (const lang of LANGS) {
            const want = (recorded('unsafe-pages-admin', `toggle-module-unknown|admin|${lang}`) as unknown as { location: string }).location;
            assert.equal(await toggle(form, lang), want, JSON.stringify(form));
        }
    assert.deepEqual(rows(file, 'SELECT * FROM AppSettings ORDER BY Id'), before, 'nothing written');
});

test('the email module and its card: for the account that may change the mail settings', async (t) => {
    const { file, ask } = settingsApp(t);
    sql(file, "INSERT INTO Users (Id, Username, PasswordHash, Role, IsActive, CreatedAt) VALUES (90, 'second', 'x', 0, 1, '2026-01-05 00:00:00')");
    const second = { id: 90, username: 'second', account: '90:1' };
    const first = { id: ALEX.id, username: ALEX.username, account: '1:1' };
    const seen = async (user: typeof second) => {
        const list = await (await ask('?tab=modules', { user })).text();
        const card = await (await ask(section('email'), { user })).text();
        const configure = list.includes('href="/Settings?tab=modules&amp;section=email"');
        return [list.includes('name="key" value="email"'), configure, list.includes('Managed by the system administrator'), ownScripts(card), card.includes('id="mail-settings"'), card.includes('id="mail-notify"')];
    };
    const toggle = async (key: string, user: typeof second) => (await ask('?handler=ToggleModule', { form: { key, enabled: 'false' }, user })).headers.get('location')!;
    // Who gets mails about what is there for every admin
    const all = [true, true, false, ['/js/mail-settings.js', '/js/mail-notify.js'], true, true];
    hosted(t, 'false');
    for (const user of [first, second]) assert.deepEqual(await seen(user), all);
    hosted(t, 'true');
    assert.deepEqual(await seen(first), all);
    assert.deepEqual(await seen(second), [false, true, true, ['/js/mail-notify.js'], false, true]);
    for (const key of ['email', 'Email']) assert.equal(await toggle(key, second), '/Auth/Login');
    assert.equal(stored(file, 'module.email.enabled'), 'true');
    assert.match(await toggle('sds', second), /success=/);
    assert.match(await toggle('EMAIL', first), /success=/);
    assert.deepEqual(await seen(second), [false, false, true, [], false, false]);
    assert.equal(stored(file, 'module.email.enabled'), null);
});
