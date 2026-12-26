// The screen of a module, made from its manifest (#65 step 15d, modules/settings/{module-screen,panels}.ts): that every module
// has the parts its manifest names, and SaveModule: the recorded answers, what each form stores, the values it refuses below,
// at and above the limits, and a module that is off or unknown. The markup against the records: settings-modules.test.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { urlEncode } from '../src/lib/url-encode.ts';
import { hasScreen, type FormSetting } from '../src/modules/manifest.ts';
import { MODULES } from '../src/modules/registry.ts';
import { PANELS } from '../src/modules/settings/panels.ts';
import type { At } from './any-db.ts';
import { recorded } from './contract-records.ts';
import { rows, setting, sql } from './notify-helpers.ts';
import { settingsApp } from './settings-helpers.ts';

type Form = Record<string, string>;
const FORMS = MODULES.filter((m) => m.form !== undefined);
const stored = (file: At, key: string): unknown => rows(file, 'SELECT Value FROM AppSettings WHERE Key = ?', key)[0]?.['Value'];
const everything = (file: At): unknown => rows(file, 'SELECT * FROM AppSettings ORDER BY Key');

function savesIn(t: { after(fn: () => void): void }, off: readonly string[] = []) {
    const { file, ask } = settingsApp(t, { off });
    const send = (form: Form, lang = 'en'): Promise<Response> => ask('?handler=SaveModule', { form, lang });
    return { file, ask, send, save: async (form: Form, lang = 'en'): Promise<string | null> => (await send(form, lang)).headers.get('location') };
}
const to = (query: Record<string, string>): string => `/Settings?${Object.entries({ tab: 'modules', ...query }).map(([k, v]) => `${k}=${urlEncode(v)}`).join('&')}`;
/** Where the red message leads */
const refusedBy = (key: string, error: string): string => to({ error, section: key });
/** A form with the default of every setting */
const usual = (form: Readonly<Record<string, FormSetting>>): Form =>
    Object.fromEntries(Object.entries(form).map(([name, s]) => [name, String(s.default)]));

test('each module with panel: true has a hand-written part, and no other', () => {
    assert.deepEqual([...PANELS.keys()].sort(), MODULES.filter((m) => m.panel === true).map((m) => m.key).sort());
});

test('a form: no field is called "key", no text holds markup, and it is on the screen with the key of its module', async (t) => {
    const { ask } = settingsApp(t);
    assert.deepEqual(FORMS.map((m) => m.key), ['sds', 'cost', 'forecast', 'kits', 'machines', 'lookup', 'search', 'audit']);
    for (const module of MODULES.filter(hasScreen)) {
        const page = await (await ask(`?tab=modules&section=${module.key}`)).text(), form = module.form ?? {};
        assert.equal(page.includes(`action="/Settings?handler=SaveModule">\n                <input type="hidden" name="key" value="${module.key}" />`), module.form !== undefined, module.key);
        assert.ok(!('key' in form), module.key);
        for (const s of Object.values(form)) assert.doesNotMatch([s.label, s.hint, ...(s.type === 'choice' ? s.options.map((o) => o.label) : [])].join(), /[<>]|&\w+;/, s.key);
    }
});

test('SaveModule: the recorded answers, in both languages', async (t) => {
    const { save } = savesIn(t);
    const answer = (name: string, lang: string): string => (recorded('writes-page-config', `${name}|admin|${lang}`) as unknown as { location: string }).location;
    // The contract test has no case that saves the keep time of the audit history: audit-cut.test.ts
    for (const module of FORMS.filter(({ key }) => key !== 'audit')) for (const lang of ['en', 'de'])
        assert.equal(await save({ key: module.key, ...usual(module.form!) }, lang), answer(`save-module-${module.key}-${lang}`, lang), `${module.key} ${lang}`);
});

test('what each form stores: the values at the limits, trimmed; an empty text is the default, a missing switch is off', async (t) => {
    const { file, save } = savesIn(t);
    const saved = (key: string): string => to({ success: 'Settings saved.', section: key });
    for (const [currency, value] of [[' € ', '€'], ['', '$'], [' \u00a0', '$'], ['<b>$</b>', '<b>$</b>'], ['Rp 1,-/x', 'Rp 1,-/x'], [`  ${'x'.repeat(8)}  `, 'x'.repeat(8)]] as const) {
        assert.equal(await save({ key: 'cost', currency }), saved('cost'), currency);
        assert.equal(stored(file, 'module.cost.currency'), value, JSON.stringify(currency));
    }
    // No field at all: the default as well
    await save({ key: 'cost' });
    assert.equal(stored(file, 'module.cost.currency'), '$');
    for (const [windowDays, value] of [['45', '45'], [' 007 ', '7'], ['1', '1'], ['3650', '3650']] as const) {
        assert.equal(await save({ key: 'forecast', windowDays }), saved('forecast'), windowDays);
        assert.equal(stored(file, 'module.forecast.windowdays'), value, windowDays);
    }
    for (const [form, reconcile, mode] of [[{ reconcileEnabled: 'true', mode: 'remain' }, 'true', 'remain'], [{ mode: 'used' }, null, 'used'],
        [{ reconcileEnabled: 'TRUE', mode: 'used' }, 'true', 'used'], [{ reconcileEnabled: 'false', mode: 'remain' }, null, 'remain']] as [Form, string | null, string][]) {
        assert.equal(await save({ key: 'kits', ...form }), saved('kits'));
        assert.deepEqual([stored(file, 'module.kits.reconcile'), stored(file, 'module.kits.reconcile.mode')], [reconcile, mode], JSON.stringify(form));
    }
    // The lookup services: stored as "true" or "false", as before they were here; the other module's are left alone
    const services = (): unknown[] => ['openlibrary', 'upcitemdb', 'openfoodfacts', 'pubchem'].map((service) => stored(file, `privacy.lookup.${service}`));
    for (const [form, want] of [[{ key: 'lookup', openlibrary: 'true', openfoodfacts: 'true' }, ['true', 'false', 'true', undefined]],
        [{ key: 'lookup' }, ['false', 'false', 'false', undefined]], [{ key: 'sds' }, ['false', 'false', 'false', 'false']],
        [{ key: 'sds', pubchem: 'true', openlibrary: 'true' }, ['false', 'false', 'false', 'true']]] as [Form, unknown[]][]) {
        assert.equal(await save(form), saved(form['key']!));
        assert.deepEqual(services(), want, JSON.stringify(form));
    }
    // The key in any case, as ToggleModule
    assert.equal(await save({ key: 'FORECAST', windowDays: '12' }), saved('forecast'));
    assert.equal(stored(file, 'module.forecast.windowdays'), '12');
});

test('a value outside the limits: the message names the field, and nothing of the form is saved', async (t) => {
    const { file, ask, save } = savesIn(t);
    setting(file, 'module.kits.reconcile', 'true');
    const before = everything(file);
    const days = "'Usage window (days)': enter a whole number from 1 to 3650. Nothing was saved.";
    for (const windowDays of ['0', '-1', 'x', '', ' ', '1.5', '1e3', '3651']) assert.equal(await save({ key: 'forecast', windowDays }), refusedBy('forecast', days), windowDays);
    assert.equal(await save({ key: 'forecast' }), refusedBy('forecast', days));
    assert.equal(await save({ key: 'forecast', windowDays: '0' }, 'de'),
        refusedBy('forecast', '„Zeitraum (Tage)“: eine ganze Zahl von 1 bis 3650 eingeben. Es wurde nichts gespeichert.'));
    for (const currency of ['x'.repeat(9), '<b>CHF</b>']) assert.equal(await save({ key: 'cost', currency }), refusedBy('cost', "'Currency symbol': at most 8 characters. Nothing was saved."), currency);
    // The switch of the same form is right, and is not saved either
    for (const form of [{}, { mode: '' }, { mode: 'Remain' }, { mode: 'other' }] as Form[])
        assert.equal(await save({ key: 'kits', ...form }), refusedBy('kits', "'At check-in, count items that were…': choose one of the options. Nothing was saved."), JSON.stringify(form));
    assert.deepEqual(everything(file), before);
    // The page it leads to shows the message above the form
    const page = await (await ask(refusedBy('forecast', days).slice('/Settings'.length))).text();
    assert.match(page, /class="alert alert-danger[^>]*>[^<]*(?:<i [^>]*><\/i>)?[^<]*&#39;Usage window \(days\)&#39;: enter a whole number[\s\S]*name="windowDays" value="30"/);
});

test('a write that fails takes the whole form back: all rows are saved in one transaction', async (t) => {
    const { file, send, save } = savesIn(t);
    const before = everything(file), form = { key: 'kits', reconcileEnabled: 'true', mode: 'remain' };
    // The second row of the form cannot be written
    sql(file, "CREATE TRIGGER fault BEFORE INSERT ON AppSettings WHEN NEW.Key = 'module.kits.reconcile.mode' BEGIN SELECT RAISE(ABORT, 'fault'); END");
    assert.equal((await send(form)).status, 500);
    assert.deepEqual(everything(file), before);
    sql(file, 'DROP TRIGGER fault');
    assert.equal(await save(form), to({ success: 'Settings saved.', section: 'kits' }));
    assert.deepEqual([stored(file, 'module.kits.reconcile'), stored(file, 'module.kits.reconcile.mode')], ['true', 'remain']);
});

test('an unknown module, and one without a form: the message of ToggleModule, nothing is saved', async (t) => {
    const { file, save } = savesIn(t);
    const before = everything(file);
    for (const form of [{}, { key: '' }, { key: 'nope' }, { key: ' cost', currency: '€' }, { key: '__proto__' }, { key: 'email', host: 'x', password: 'y' }] as Form[])
        assert.equal(await save(form), to({ error: 'Unknown module.' }), JSON.stringify(form));
    assert.deepEqual(everything(file), before);
});

test('a module that is off: an empty 404 without a look at the values, and nothing is saved (#85)', async (t) => {
    const { file, send } = savesIn(t, FORMS.map((m) => m.key));
    const before = everything(file);
    for (const module of FORMS) for (const form of [usual(module.form!), {}]) {
        const res = await send({ key: module.key, ...form });
        assert.deepEqual([res.status, await res.text(), res.headers.get('cache-control')], [404, '', 'no-store'], module.key);
    }
    assert.deepEqual(everything(file), before);
});

test('a setting that needs another module: neither shown nor changed while that one is off', async (t) => {
    const on = savesIn(t), off = savesIn(t, ['lookup']);
    const fields = async (s: ReturnType<typeof savesIn>): Promise<string[]> => [...(await (await s.ask('?tab=modules&section=search')).text()).matchAll(/ name="(product|hazard|serials|similar)"/g)].map((m) => m[1]!);
    assert.deepEqual([await fields(on), await fields(off)], [['product', 'hazard', 'serials', 'similar'], ['hazard', 'serials', 'similar']]);
    for (const [s, want] of [[on, 'false'], [off, undefined]] as const) {
        await s.save({ key: 'search', serials: 'true' });
        assert.deepEqual([stored(s.file, 'module.search.product'), stored(s.file, 'module.search.hazard'), stored(s.file, 'module.search.similar')], [want, 'false', 'false']);
    }
});
