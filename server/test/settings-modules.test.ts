// The tab "Modules" of the Settings page (#65 step 11, modules/settings/{modules,module-sections,module-webhooks,module-api}.ts)
// against what the contract test recorded of the page: the list and every section, with the modules on and off,
// in both languages. Then the script of each section, what the sections show of the saved values, who may switch the email
// module, and the four handlers: their answers as recorded, the rows they write, and an odd form.
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { MODULES } from '../src/modules/registry.ts';
import { EVENTS } from '../src/modules/settings/module-webhooks.ts';
import { contract, recorded, recordedPage } from './contract-records.ts';
import { rows, setting, sql } from './notify-helpers.ts';
import { fingerprintLib } from './pages-helpers.ts';
import { settingsApp } from './settings-helpers.ts';
import { ALEX } from './signin-helpers.ts';

const SECTIONS = ['sds', 'cost', 'maintenance', 'forecast', 'kits', 'email', 'webhooks', 'api'];
const LANGS = ['en', 'de'] as const;
const section = (name: string): string => `?tab=modules&section=${name}`;

interface Digest { readonly forms: unknown[]; readonly headings: string[]; readonly alerts: string[]; readonly tabs: string[]; readonly nav: string[]; readonly buttons: string[] }
const digest = (await contract('lib/digest.mjs')).htmlDigest as (html: string) => Digest;
const recordedDigest = (area: string, key: string): Digest => (recorded(area, key) as unknown as { body: Digest }).body;
/** The page's content as the contract test writes it: a line for each tag and text */
const contentOf = (page: string): { hash: string; text: string } => {
    const { record, parts } = fingerprintLib.fingerprint(page);
    return { hash: record.body, text: parts.find((part) => part.hash === record.body)!.lines.join('\n') };
};
const ownScripts = (page: string): string[] => [...page.matchAll(/<script src="(\/js\/(?:settings|mail)-[a-z-]+\.js)\?v=/g)].map((m) => m[1]!);
/** What the list shows of each module: the value its switch sends, whether it stands on, its label, and the text in place of the button */
const switchesOf = (page: string): Record<string, unknown> => Object.fromEntries(page.split('<div class="col-12 col-md-6 col-xl-4">').slice(1).map((card) => [
    /name="key" value="([^"]*)"/.exec(card)?.[1],
    { sends: /name="enabled" value="([^"]*)"/.exec(card)?.[1], checked: /<input class="form-check-input"[^>]*? checked/.test(card),
        label: /<label class="form-check-label">([^<]*)</.exec(card)?.[1], button: /<\/form>\s*<a href="[^"]*&amp;section=/.test(card),
        hint: /<\/form>\s*<span class="text-muted small">([^<]*)<\/span>/.exec(card)?.[1] ?? null },
]));
/** The value of an AppSettings row: undefined without the row, null for NULL */
const stored = (file: string, key: string): unknown => rows(file, 'SELECT Value FROM AppSettings WHERE Key = ?', key)[0]?.['Value'];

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
    const { file, ask } = settingsApp(t);
    setting(file, 'module.kits.reconcile', 'true');
    for (const [name, query] of [['settings-modules', '?tab=modules'], ...SECTIONS.map((s) => [`settings-modules-${s}`, section(s)] as const)] as const)
        for (const lang of LANGS) {
            const key = `${name}|admin|${lang}`;
            const got = contentOf(await (await ask(query, { lang })).text());
            assert.equal(`${got.text}\n`.trim(), recordedPage('fingerprints', key).trim(), key);
            assert.equal(got.hash, recorded('fingerprints', key).fingerprint!.body, key);
        }
});

test('with its module off the list has no button to a section, and the section says only that', async (t) => {
    // The digest holds no values, checked boxes or labels: the switches are compared on their own
    const WORDS = { en: { on: 'Enabled', off: 'Disabled', hint: 'Enable to configure' }, de: { on: 'Aktiviert', off: 'Deaktiviert', hint: 'Zum Einrichten aktivieren' } };
    for (const module of [...SECTIONS, 'reports']) {
        const { file, ask } = settingsApp(t, { off: [module] });
        setting(file, 'module.kits.reconcile', 'true');
        for (const lang of LANGS) for (const name of [null, module === 'reports' ? 'maintenance' : module]) {
            const key = `settings/settings-modules${name === null ? '' : `-${name}`}|admin|${lang}|off:${module}`;
            const query = name === null ? '?tab=modules' : section(name);
            const want = recordedDigest(`modules-off-${module}`, key);
            const page = await (await ask(query, { lang, shell: { returnUrl: encodeURIComponent(`/Settings${query}`) } })).text();
            const got = digest(page);
            assert.deepEqual({ forms: got.forms, headings: got.headings, tabs: got.tabs, buttons: got.buttons, nav: got.nav, alerts: got.alerts },
                { forms: want.forms, headings: want.headings, tabs: want.tabs, buttons: want.buttons, nav: want.nav, alerts: want.alerts }, key);
            if (name === module) assert.deepEqual(ownScripts(page), [], key);
            if (name === null) assert.deepEqual(switchesOf(page), Object.fromEntries(MODULES.map((m) => {
                const [on, configure] = [m.key !== module, SECTIONS.includes(m.key)];
                return [m.key, { sends: on ? 'false' : 'true', checked: on, label: WORDS[lang][on ? 'on' : 'off'], button: on && configure,
                    hint: !on && configure ? WORDS[lang].hint : null }];
            })), key);
        }
    }
});

test('each section loads its own script; an unknown or differently spelled section shows nothing', async (t) => {
    const { ask } = settingsApp(t);
    const table = '/js/settings-modules.js';
    const scripts: Record<string, string[]> = { sds: [table], cost: [table], forecast: [table], webhooks: ['/js/settings-webhooks.js'],
        api: ['/js/settings-apikeys.js'], email: ['/js/mail-settings.js'], maintenance: [], kits: [] };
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

test('the values the sections show: the currency text exactly as entered, the days, the two kit settings', async (t) => {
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
    for (const [reconcile, mode, checked] of [['true', 'remain', ['kits-reconcile', 'kits-mode-remain']], [null, null, ['kits-mode-used']],
        ['false', 'other', ['kits-mode-used']]] as const) {
        setting(file, 'module.kits.reconcile', reconcile);
        setting(file, 'module.kits.reconcile.mode', mode);
        const page = await (await ask(section('kits'))).text();
        assert.deepEqual([...page.matchAll(/id="(kits-[a-z-]+)"[^>]*? checked/g)].map((m) => m[1]), checked, `${reconcile} ${mode}`);
    }
});

test('the forms carry the token; the events of a new endpoint are all chosen', async (t) => {
    const { ask } = settingsApp(t);
    const tokens = (page: string, action: string): number =>
        [...page.matchAll(new RegExp(`action="/Settings\\?handler=${action}">[\\s\\S]*?name="__RequestVerificationToken" type="hidden" value="([\\w-]{86})"></form>`, 'g'))].length;
    assert.equal(tokens(await (await ask('?tab=modules')).text(), 'ToggleModule'), MODULES.length);
    for (const [name, action] of [['cost', 'SaveCostSettings'], ['forecast', 'SaveForecastSettings'], ['kits', 'SaveKitsSettings']] as const)
        assert.equal(tokens(await (await ask(section(name))).text(), action), 1, name);
    const chosen = [...(await (await ask(section('webhooks'))).text()).matchAll(/class="form-check-input wh-event" type="checkbox" value="([a-z.]+)" id="wh-ev-\1" checked/g)];
    assert.deepEqual(chosen.map((m) => m[1]), [...EVENTS]);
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
        return [list.includes('name="key" value="email"'), list.includes('Managed by the system administrator'), ownScripts(card).length, card.includes('id="mail-settings"')];
    };
    const toggle = async (key: string, user: typeof second) => (await ask('?handler=ToggleModule', { form: { key, enabled: 'false' }, user })).headers.get('location')!;
    hosted(t, 'false');
    for (const user of [first, second]) assert.deepEqual(await seen(user), [true, false, 1, true]);
    hosted(t, 'true');
    assert.deepEqual(await seen(first), [true, false, 1, true]);
    assert.deepEqual(await seen(second), [false, true, 0, false]);
    for (const key of ['email', 'Email']) assert.equal(await toggle(key, second), '/Auth/Login');
    assert.equal(stored(file, 'module.email.enabled'), 'true');
    assert.match(await toggle('sds', second), /success=/);
    assert.match(await toggle('EMAIL', first), /success=/);
    assert.equal(stored(file, 'module.email.enabled'), null);
});

test('the three forms of the sections: the recorded answers, and what they store', async (t) => {
    const { file, ask } = settingsApp(t);
    const save = async (handler: string, form: Record<string, string>, lang: 'en' | 'de' = 'en') => (await ask(`?handler=${handler}`, { form, lang })).headers.get('location');
    for (const [handler, id] of [['SaveCostSettings', 'save-cost-settings'], ['SaveForecastSettings', 'save-forecast-settings'], ['SaveKitsSettings', 'save-kits-settings']] as const)
        for (const lang of LANGS) assert.equal(await save(handler, {}, lang), (recorded('writes-page-config', `${id}-${lang}|admin|${lang}`) as unknown as { location: string }).location);
    for (const [currency, value] of [[' € ', '€'], ['', '$'], [' \u00a0', '$'], ['<b>CHF</b>', '<b>CHF</b>'], [' a b ', 'a b']] as const) {
        await save('SaveCostSettings', { currency });
        assert.equal(stored(file, 'module.cost.currency'), value, JSON.stringify(currency));
    }
    for (const [windowDays, value] of [['45', '45'], [' 007 ', '7'], ['1', '1'], ['0', '30'], ['-1', '30'], ['x', '30'], ['', '30'], ['1.5', '30'], ['2147483648', '30']] as const) {
        await save('SaveForecastSettings', { windowDays });
        assert.equal(stored(file, 'module.forecast.windowdays'), value, windowDays);
    }
    for (const [form, reconcile, mode] of [[{ reconcileEnabled: 'true', mode: 'remain' }, 'true', 'remain'], [{ mode: 'used' }, null, 'used'],
        [{ reconcileEnabled: 'false', mode: 'Remain' }, null, 'used'], [{ reconcileEnabled: 'TRUE' }, 'true', 'used'], [{}, null, 'used']] as [Record<string, string>, string | null, string][]) {
        await save('SaveKitsSettings', form);
        assert.deepEqual([stored(file, 'module.kits.reconcile'), stored(file, 'module.kits.reconcile.mode')], [reconcile, mode], JSON.stringify(form));
    }
});

test('the form of a module that is off: 404 before the form is read, and nothing is stored (#85)', async (t) => {
    const { file, ask } = settingsApp(t, { off: ['cost', 'forecast', 'kits'] });
    for (const [handler, form, keys] of [['SaveCostSettings', { currency: '€' }, ['module.cost.currency']], ['SaveForecastSettings', { windowDays: '45' }, ['module.forecast.windowdays']],
        ['SaveKitsSettings', { reconcileEnabled: 'true', mode: 'remain' }, ['module.kits.reconcile', 'module.kits.reconcile.mode']]] as [string, Record<string, string>, string[]][]) {
        const before = keys.map((key) => stored(file, key)), answer = await ask(`?handler=${handler}`, { form });
        assert.deepEqual([answer.status, await answer.text(), keys.map((key) => stored(file, key))], [404, '', before], handler);
        // With the module on, a form of this size is a 413
        const large = await ask(`?handler=${handler}`, { form: { ...form, more: 'x'.repeat(70_000) } });
        assert.deepEqual([large.status, large.headers.get('cache-control')], [404, 'no-store'], handler);
    }
});
