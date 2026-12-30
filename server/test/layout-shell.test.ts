// Node's frame (pages/layout) against every frame the contract test recorded from the .NET app (#65 step 8c): for each
// recorded page with a frame, the same role, language, module state, cost currency and display zone give the same
// shell (tests/contract/expected/shells) and the same lifted page values (title, active links, return address, names).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { html } from '../src/pages/html.ts';
import { MODULES } from '../src/modules/registry.ts';
import { layout, type Active, type Page } from '../src/pages/layout/index.ts';
import { context, fingerprintLib, recordedModules, type FingerprintRecord } from './pages-helpers.ts';

const EXPECTED = new URL('../../tests/contract/expected/', import.meta.url);
const shells = new Set(readdirSync(new URL('shells/', EXPECTED)).map((f) => f.replace(/\.txt$/, '')));
const { HOSTILE_CURRENCY } = (await import(new URL('../lib/data-fixtures.mjs', EXPECTED).href)) as {
    HOSTILE_CURRENCY: Record<string, string>;
};

const ROLES: Readonly<Record<string, string | null>> = {
    admin: 'Admin', manager: 'Manager', staff: 'Staff', viewer: 'Viewer', 'd-hostile': 'Admin', anonymous: null, apikey: null, tray: null,
};
const ACTIVE: Readonly<Record<string, Active>> = {
    '/Orders': 'Orders', '/Services': 'Services', '/Software': 'Software',
    '/': 'Dashboard', '/Inventory': 'Inventory', '/Clients': 'Clients', '/Reports': 'Reports', '/Settings': 'Settings', '/UserGuide': 'UserGuide',
};
// The cases whose frame shows the hostile currency (data-fixtures.mjs, `setting` of the two cases)
const HOSTILE_FRAMES = new Set(['hostile-frame', 'hostile-dashboard']);

// The write cases whose page shows another state than the seed's, by "<file>|<key of the record>": a module switched off
// for the case, the additional number (#457) or the contracts (#461) switched on for it and what they are called then, the software (#459) or the seals (#460) switched on, and the display zone the last save that was not refused left (the area reports-zones)
interface WriteCase { readonly path: string; readonly moduleOff?: string; readonly setting?: Readonly<Record<string, string>>; readonly form?: Readonly<Record<string, string>> }
const { loadWrites, writeKey, writesArea } = (await import(new URL('../lib/writes.mjs', EXPECTED).href)) as {
    loadWrites(): Promise<{ area: string; cases: WriteCase[] }[]>; writeKey(c: WriteCase): string; writesArea(area: string): string;
};
const STATES = new Map<string, { readonly off: string | null; readonly tz: string; readonly assetNumber?: string; readonly orders?: boolean; readonly services?: string; readonly software?: boolean; readonly seals?: boolean }>();
for (const { area, cases: writes } of await loadWrites()) {
    let tz = 'Europe/Berlin';
    const saved = area === 'reports-zones' ? JSON.parse(readFileSync(new URL(`${writesArea(area)}.json`, EXPECTED), 'utf8')) as Record<string, { answer: { location?: string } }> : {};
    for (const c of writes) {
        if (c.path === '/Settings?handler=SaveGeneral' && saved[writeKey(c)]?.answer.location?.includes('&success=') === true) tz = c.form!['timeZoneId']!;
        STATES.set(`${writesArea(area)}.json|${writeKey(c)}`, {
            // There are prepared orders in that area, so its pages link to them, also while the module is off
            ...(area === 'orders' || c.setting?.['module.orders.enabled'] === 'true' ? { orders: c.setting?.['module.orders.enabled'] === 'true' } : {}),
            off: c.moduleOff ?? null, tz, ...(c.setting?.['module.asset-number.enabled'] === 'true' ? { assetNumber: c.setting['module.asset-number.name'] ?? '' } : {}),
            ...(c.setting?.['module.services.enabled'] === 'true' ? { services: c.setting['module.services.name'] ?? '' } : {}),
            ...(c.setting?.['module.software.enabled'] === 'true' ? { software: true } : {}),
            ...(c.setting?.['module.seals.enabled'] === 'true' ? { seals: true } : {}),
        });
    }
}

interface PageRecord {
    readonly title: string | null;
    readonly active: readonly string[];
    readonly returnUrl: string | null;
    readonly search?: string;
    readonly user?: { readonly menu: string | null; readonly name: string | null };
}
interface Case { readonly file: string; readonly key: string; readonly record: FingerprintRecord & { page: PageRecord } }

// Every recorded fingerprint whose shell is a frame; the shells of whole pages (terminal, public, offline: no body)
// go to wholeShells.
const wholeShells = new Set<string>();
function cases(): Case[] {
    const out: Case[] = [];
    for (const file of readdirSync(EXPECTED).filter((f) => f.endsWith('.json'))) {
        const walk = (value: unknown, key: string): void => {
            if (value === null || typeof value !== 'object') return;
            const fp = (value as { fingerprint?: FingerprintRecord & { page: PageRecord } }).fingerprint;
            if (fp !== undefined && typeof fp === 'object' && shells.has(fp.shell)) {
                if (fp.body === '') wholeShells.add(fp.shell);
                else out.push({ file, key, record: fp });
            }
            for (const [k, v] of Object.entries(value)) walk(v, key === '' ? k : `${key}/${k}`);
        };
        walk(JSON.parse(readFileSync(new URL(file, EXPECTED), 'utf8')), '');
    }
    return out;
}

const SUFFIX = ' - ItemLogistics';
/** The page of the inventory has the item beside its list, not in a window, and its search in the desk field. The record says so. */
function ownFrame({ shell, page: { search } }: Case['record']): Partial<Page> {
    const text = readFileSync(new URL(`shells/${shell}.txt`, EXPECTED), 'utf8');
    return { itemPanel: !text.includes('id="itemDetailModal"'), ...(search === undefined ? {} : { search }) };
}

function contextOf({ file, key, record }: Case) {
    // fingerprints/error|admin|de|off:jobs, hostile-frame|d-hostile|en/answer
    const address = key.split('/').find((p) => p.includes('|'))!;
    const [name, identity, lang, off] = address.split('|') as [string, string, string, string?];
    const state = STATES.get(`${file}|${address}`);
    assert.ok(identity in ROLES, `${file} ${key}: identity ${identity}`);
    const role = ROLES[identity]!;
    const page = record.page;
    assert.ok(page.title?.endsWith(SUFFIX), `${file} ${key}: title ${page.title}`);
    const active = page.active.length === 0 ? null : ACTIVE[page.active[0]!]!;
    const user = role === null ? null : { displayName: page.user!.menu!, name: page.user!.name ?? page.user!.menu! };
    return {
        ctx: context({
            lang, user, roles: role === null ? [] : [role], returnUrl: page.returnUrl ?? '%2F',
            // off:all, every module (tests/contract/lib/modules.mjs)
            modules: off === 'off:all' ? Object.fromEntries(MODULES.map((m) => [m.key, false]))
                : { ...recordedModules(off?.replace(/^off:/, '') ?? state?.off ?? null), ...(state?.assetNumber === undefined ? {} : { 'asset-number': true }), ...(state?.orders === true ? { orders: true } : {}), ...(state?.services === undefined ? {} : { services: true }), ...(state?.software === true ? { software: true } : {}), ...(state?.seals === true ? { seals: true } : {}) },
            ...(state?.orders === undefined ? {} : { ordersShown: true }),
            ...(state?.assetNumber === undefined ? {} : { assetNumber: state.assetNumber }),
            ...(state?.services === undefined ? {} : { services: state.services }),
            currency: HOSTILE_FRAMES.has(name) ? HOSTILE_CURRENCY['module.cost.currency']! : '$',
            tz: file === 'first-run.json' ? '' : state?.tz ?? 'Europe/Berlin',
        }),
        title: page.title!.slice(0, -SUFFIX.length), active,
    };
}

const all = cases();

test('every recorded shell is a frame compared here or a whole page', () => {
    const frames = new Set(all.map((c) => c.record.shell));
    assert.ok(frames.size >= 30, `${frames.size} frames in ${all.length} records`);
    assert.deepEqual([...shells].filter((s) => !frames.has(s) && !wholeShells.has(s)), []);
    assert.deepEqual([...frames].filter((s) => wholeShells.has(s)), []);
});

test('the frame of each recorded page equals the .NET frame', () => {
    const wrong: string[] = [];
    for (const c of all) {
        const { ctx, title, active } = contextOf(c);
        const page = layout(ctx, { title, active, body: html`<p>body</p>`, ...(active === 'Inventory' ? ownFrame(c.record) : {}) }).toString();
        const { record } = fingerprintLib.fingerprint(page);
        if (record.shell !== c.record.shell || JSON.stringify(record.page) !== JSON.stringify(c.record.page))
            wrong.push(`${c.file} ${c.key}: shell ${record.shell} (recorded ${c.record.shell}), page ${JSON.stringify(record.page)}`);
    }
    assert.deepEqual(wrong.slice(0, 5), []);
});

// The fingerprint masks every ?v= (mask.mjs) and data-account/data-keep (fingerprint.mjs), so these are checked here
// on the unmasked frame: the ?v= of each script and style against the values the contract test recorded from .NET.
const RECORDED_ASSETS = JSON.parse(readFileSync(new URL('assets.json', EXPECTED), 'utf8')) as Record<string, string>;
const VERSIONED = /\s(?:src|href)="([^"?]+)\?v=([^"]*)"/g;

test('every ?v= of each recorded frame equals the one .NET wrote for that path', () => {
    const wrong = new Set<string>();
    const langs = new Set<string>();
    for (const c of all) {
        const { ctx, title, active } = contextOf(c);
        const page = layout(ctx, { title, active, body: html`<p>body</p>`, ...(active === 'Inventory' ? ownFrame(c.record) : {}) }).toString();
        const links = [...page.matchAll(VERSIONED)];
        assert.ok(links.length >= 5, `${c.file} ${c.key}: ${links.length} links with ?v=`);
        for (const [, path, v] of links) if (RECORDED_ASSETS[path!] !== v) wrong.add(`${path}?v=${v} (recorded ${RECORDED_ASSETS[path!]})`);
        if (links.some(([, path]) => path === `/i18n/${ctx.lang}.js`)) langs.add(ctx.lang);
    }
    assert.deepEqual([...wrong], []);
    // The texts of each language but English are linked, so their version is compared too
    assert.ok(langs.has('de'), [...langs].join());
});

test('the scan list of a signed-in frame keeps its bookings under the account as .NET writes it', () => {
    // SignInRules.AccountKey: the user's id and the ticks of the sign-in in hex
    const account = `7-${(BigInt(Date.UTC(2026, 11, 1, 8, 30)) * 10_000n + 621_355_968_000_000_000n).toString(16)}`;
    const ctx = context({ lang: 'en', user: { displayName: 'Kim Doe', name: 'kim doe', account }, roles: ['Staff'] });
    const page = layout(ctx, { title: 'Inventory', active: 'Inventory', body: html`<p>body</p>` }).toString();
    assert.ok(page.includes(`data-keep="it-scan-open-${account}"`), page.match(/data-keep="[^"]*"/)?.[0]);
    assert.ok(page.includes(`data-account="${account}"`), page.match(/data-account="[^"]*"/)?.[0]);
    assert.ok(page.includes('data-name="kim doe"'), page.match(/data-name="[^"]*"/)?.[0]);
    assert.ok(page.includes(`<div id="desk-for" data-keep="it-client-${account}"></div>`), 'the client who is kept, too');
});

test('the unit cost is a text field, its currency sign on the side the language has it', () => {
    const group = (lang: string): string[] => {
        const page = layout(context({ lang, user: {}, roles: ['Admin'], currency: '<€>' }), { title: 'Inventory', active: 'Inventory', body: html`` }).toString();
        return page.slice(0, page.indexOf('id="edit-cost-unit"') + 400).split('<div class="input-group">').at(-1)!.split('</div>')[0]!.match(/<(?:input|span)[^>]*>/g)!;
    };
    const [en, de] = [group('en'), group('de')];
    assert.deepEqual(en.map((tag) => /id="([^"]*)"/.exec(tag)?.[1]), ['edit-cost-currency', 'edit-cost-unit']);
    assert.deepEqual(de.map((tag) => /id="([^"]*)"/.exec(tag)?.[1]), ['edit-cost-unit', 'edit-cost-currency']);
    assert.match(de[0]!, /type="text"[^>]*inputmode="decimal"/);
});

test('the client who is kept has a place for the roles that may book, the key bar on the overview and the inventory', () => {
    const page = (role: string | null, active: Active | null): string =>
        layout(context({ user: role === null ? null : {}, roles: role === null ? [] : [role] }), { title: 'T', active, body: html`` }).toString();
    for (const role of ['Admin', 'Manager', 'Staff', 'Viewer', null])
        for (const active of ['Dashboard', 'Inventory', 'Clients', null] as const) {
            const has = (id: string): number => page(role, active).split(`id="${id}"`).length - 1;
            assert.equal(has('desk-for'), role === null || role === 'Viewer' ? 0 : 1, `${role} ${active}`);
            assert.equal(has('key-bar'), role !== null && (active === 'Dashboard' || active === 'Inventory') ? 1 : 0, `${role} ${active}`);
        }
});
