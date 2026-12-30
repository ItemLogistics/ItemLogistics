// site.js wraps fetch so that every changing request carries the antiforgery token (#65 step 5), so a page loads it
// before any script that changes something. Node's frame keeps it, for every role, language and module state, anonymous included; the page's
// Scripts part counts as changing. Every script the frame links exists in wwwroot, and none waits (defer, async).
// The offline page (#65 step 8f) has no frame and no site.js, so none of its scripts may change anything. The public
// page (step 8g) has no frame either: site.js before public-view.js, after app-config.js (tests/scripts/scripts.test.mjs
// kept that while it was a Razor page). The Reports page (step 9) links the script of its tab and then reports.js, all
// after site.js, the Clients page (step 10f) client-machines.js and clients.js, the Inventory page (step 10h) those of its list and its windows. The Terminal (step 10f) has no frame and its own order, which
// tests/scripts/scripts.test.mjs kept while it was a Razor page.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { MODULES } from '../src/modules/registry.ts';
import { html } from '../src/pages/html.ts';
import { frameFlags } from '../src/pages/layout/flags.ts';
import { layout } from '../src/pages/layout/index.ts';
import { itemPanel } from '../src/pages/layout/item-detail.ts';
import { clientsPage } from '../src/modules/clients/view.ts';
import { inventoryQuery, type InventoryList } from '../src/modules/inventory/data.ts';
import { inventoryFrame } from '../src/modules/inventory/view/page.ts';
import { publicPage } from '../src/modules/public-view/view.ts';
import { reportQuery } from '../src/modules/reports/query.ts';
import { TABS } from '../src/modules/reports/tabs.ts';
import { reportsFrame } from '../src/modules/reports/view/page.ts';
import { terminalPage } from '../src/modules/terminal/view.ts';
import { offlinePage } from '../src/pages/offline.ts';
import { contract } from './contract-records.ts';
import { allOn, context, texts, webText, type ContextOptions } from './pages-helpers.ts';

const changes = (text: string): boolean => /method\s*:|apiSend\(|apiFetch\(/.test(text) && !text.includes('RequestVerificationToken');
const SCRIPTS = '<script src="/js/page-scripts.js"></script>';

function states(): ContextOptions[] {
    const out: ContextOptions[] = [];
    for (const lang of ['en', 'de']) {
        out.push({ lang, user: null });
        for (const role of ['Admin', 'Manager', 'Staff', 'Viewer'])
            for (const off of [null, ...MODULES.map((m) => m.key)]) out.push({ lang, user: {}, roles: [role], modules: allOn(off) });
        out.push({ lang, user: {}, roles: ['Admin'], modules: Object.fromEntries(MODULES.map((m) => [m.key, false])) });
    }
    return out;
}

test('site.js comes before every script that changes something', () => {
    for (const state of states()) {
        const page = layout(context(state), { title: 'T', active: null, body: html``, scripts: html`<script src="/js/page-scripts.js"></script>` }).toString();
        const scripts = [...page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].map(([tag, attributes, inline]) => {
            const src = attributes!.match(/src="([^"?]+)/)?.[1];
            assert.doesNotMatch(attributes!, /\b(?:defer|async)\b/, tag);
            if (tag === SCRIPTS) return { name: 'section Scripts', changes: true };
            if (src === undefined) return { name: 'an inline script', changes: changes(inline!) };
            if (src.startsWith('/lib/') || src.startsWith('/i18n/')) return { name: src, changes: false };
            return { name: src, changes: changes(webText(src)) };
        });
        const site = scripts.findIndex((s) => s.name === '/js/site.js');
        const first = scripts.findIndex((s) => s.changes && s.name !== '/js/site.js');
        const label = JSON.stringify({ lang: state.lang, roles: state.roles, off: Object.entries(state.modules ?? {}).filter(([, on]) => !on).map(([k]) => k) });
        assert.ok(site >= 0, `${label}: no site.js`);
        assert.ok(first > site, `${label}: ${scripts[first]?.name} comes before site.js`);
        assert.equal(scripts.at(-1)?.name, 'section Scripts', label);
        // theme.js runs in the head before the style sheets, so a dark theme does not flash light (#65 step 8d, from
        // tests/scripts/scripts.test.mjs)
        const head = page.slice(0, page.indexOf('</head>'));
        const theme = head.search(/<script src="\/js\/theme\.js\?v=/), styles = head.indexOf('<link rel="stylesheet"');
        assert.ok(theme >= 0 && styles > theme, `${label}: theme.js comes after a style sheet`);
    }
});

test('the frame links own-number.js only with the numbers module, the list scripts only for the booking roles', () => {
    const page = (options: ContextOptions) => layout(context(options), { title: 'T', active: null, body: html`` }).toString();
    assert.match(page({ user: {}, modules: allOn() }), /\/js\/own-number\.js\?v=/);
    assert.doesNotMatch(page({ user: {}, modules: allOn('numbers') }), /own-number\.js/);
    for (const role of ['Admin', 'Manager', 'Staff']) assert.match(page({ user: {}, roles: [role] }), /\/js\/scan-several\.js\?v=/, role);
    assert.doesNotMatch(page({ user: {}, roles: ['Viewer'] }), /scan-list|scan-several|scan-keys|scan-feedback/);
    // "Install parts" (#11) comes after what it uses, only while its module is on
    for (const role of ['Admin', 'Manager', 'Staff', 'Viewer']) {
        assert.equal(/\/js\/scan-several\.js\?v=[^>]*><\/script>\s*<script src="\/js\/install\.js\?v=[^>]*><\/script>\s*<script src="\/js\/machine-form\.js\?v=/.test(page({ user: {}, roles: [role], modules: allOn() })), role !== 'Viewer', role);
        assert.doesNotMatch(page({ user: {}, roles: [role], modules: allOn('machines') }), /install\.js|machine-form\.js/, role);
    }
    assert.doesNotMatch(page({ user: null }), /scanner\.js|af-token|installAppModal/);
});

test('the frame links the part of a module in the item window right after the window, and only while that module is on', () => {
    const parts = ['kits', 'sds', 'cost', 'maintenance', 'jobs'];
    const off = Object.fromEntries(MODULES.map((m) => [m.key, false]));
    const states: Record<string, boolean>[] = [allOn(), off, ...MODULES.flatMap((m) => [allOn(m.key), { ...off, [m.key]: true }])];
    for (const role of ['Admin', 'Manager', 'Staff', 'Viewer'])
        for (const modules of states) {
            const page = layout(context({ user: {}, roles: [role], modules }), { title: 'T', active: null, body: html`` }).toString();
            const scripts = [...page.matchAll(/<script src="\/js\/([\w-]+)\.js/g)].map((m) => m[1]!), window = scripts.indexOf('item-panel');
            const linked = [...parts.filter((key) => modules[key]), ...(modules['audit'] && ['Admin', 'Manager'].includes(role) ? ['audit'] : []), 'units'].map((key) => `item-${key}`);    // the serial numbers belong to no module
            assert.ok(window > 0);
            assert.deepEqual(scripts.slice(window + 1, window + 1 + linked.length), linked, JSON.stringify(modules));
            assert.equal(scripts.filter((name) => name.startsWith('item-') && !['item-level', 'item-panel'].includes(name)).length, linked.length, JSON.stringify(modules));
        }
    assert.doesNotMatch(layout(context({ user: null, modules: allOn() }), { title: 'T', active: null, body: html`` }).toString(), /\/js\/item-/);
});

test('the tab "History" is all the audit history adds to the frame, for Admin and Manager alone, the way to the report for an admin while the reports are on', () => {
    /** A page without the module's key in window.modules, the tab with its pane, and the script of it */
    const without = (text: string): string => text.replace(/(<script\b[^>]* id="app-config"[^>]*>[^<]*"modules":\{[^{}<]*"audit":)true(?=[,}])/, '$1false')
        .replace(/\s*<li class="nav-item" role="presentation">\s*<button class="nav-link" id="view-tab-audit-btn"[^>]*>[^<]*<\/button>\s*<\/li>/, '')
        .replace(/\n {4}<div class="tab-pane fade" id="view-pane-audit"[^>]*>[\s\S]*?\n {4}<\/div>/, '')
        .replace(/<script src="\/js\/item-audit\.js(?:\?v=[\w-]+)?"><\/script>\n {4}/, '');
    for (const beside of [false, true]) for (const lang of ['en', 'de']) for (const role of ['Admin', 'Manager', 'Staff', 'Viewer']) for (const reports of [true, false]) {
        const page = (audit: boolean): string => {
            const ctx = context({ user: {}, lang, roles: [role], modules: { ...allOn(), reports, audit } });
            return layout(ctx, { title: 'T', active: 'Inventory', body: beside ? itemPanel(ctx, frameFlags(ctx)) : html``, itemPanel: beside }).toString()
                .replace(/((?:name="__RequestVerificationToken"|id="af-token")[^>]*value=")[^"]*/g, '$1');
        };
        const on = page(true), seen = ['Admin', 'Manager'].includes(role), at = `${role} ${lang} ${reports} ${beside}`;
        assert.deepEqual(['view-tab-audit-btn', 'view-pane-audit', 'audit-list', 'audit-show-more'].map((id) => on.split(`id="${id}"`).length - 1), Array(4).fill(seen ? 1 : 0), at);
        assert.equal(on.includes('id="audit-report"'), role === 'Admin' && reports, at);
        assert.equal(without(on), page(false), at);
    }
});

test('the parts of the item window and of the scan window come right before the script they belong to', () => {
    for (const role of ['Admin', 'Manager', 'Staff', 'Viewer'])
        for (const modules of [allOn(), Object.fromEntries(MODULES.map((m) => [m.key, false]))]) {
            const page = layout(context({ user: {}, roles: [role], modules }), { title: 'T', active: null, body: html`` }).toString();
            const scripts = [...page.matchAll(/<script src="\/js\/([\w-]+)\.js/g)].map((m) => m[1]!);
            for (const own of [['item-level', 'check-in-undo', 'inventory-book', 'inventory-edit', 'inventory-detail', 'item-panel'], ['client-pick', 'kept-client'],
                ['desk-keys', 'scanner-item', 'scanner-book', 'scanner-add', 'scanner']]) {
                const last = scripts.indexOf(own.at(-1)!);
                assert.deepEqual(scripts.slice(last + 1 - own.length, last + 1), own, role);
            }
        }
});

test('the offline page loads no script that changes something, and none that waits', () => {
    const scripts = [...offlinePage(texts).toString().matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
    assert.equal(scripts.length, 1);
    for (const [tag, attributes, inline] of scripts) {
        assert.doesNotMatch(attributes!, /\b(?:defer|async|src)\b/, tag);
        assert.ok(!changes(inline!), 'the offline page has no site.js');
    }
});

test('the public page loads app-config.js, site.js and public-view.js in that order, none waits, on and off', () => {
    const item = { name: 'A', type: 1 as const, location: null, available: 1, low: false, categoryName: null, categoryColor: null };
    for (const list of [null, [], [item]])
        for (const lang of ['en', 'de']) {
            const page = publicPage(context({ lang }), list, new Date(0)).toString();
            const scripts = [...page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].map(([tag, attributes, inline]) => {
                assert.doesNotMatch(attributes!, /\b(?:defer|async)\b/, tag);
                const src = attributes!.match(/src="([^"?]+)/)?.[1];
                if (src === undefined) {
                    assert.match(attributes!, /type="application\/json"/);
                    assert.ok(!changes(inline!));
                    return 'json';
                }
                if (src.startsWith('/i18n/')) return 'i18n';
                if (src !== '/js/site.js') assert.equal(changes(webText(src)), false, src);
                return src;
            });
            assert.deepEqual(scripts, [...(lang === 'en' ? [] : ['i18n']), '/js/i18n.js', 'json', '/js/app-config.js', '/js/site.js', '/js/public-view.js']);
        }
});

test('the Inventory page: its scripts in their order after site.js, those of the windows only where the windows are', () => {
    for (const [canWrite, modules, own] of [
        [false, allOn(), ['inventory-list']],
        [true, allOn(), ['sku-scanner', 'inventory-list', 'inventory-add', 'inventory-import', 'metadata-explorer']],
        [true, allOn('lookup'), ['sku-scanner', 'inventory-list', 'inventory-add', 'inventory-import']],
    ] as const) {
        const page = inventoryFrame(context({ user: {}, modules }), { canWrite, query: inventoryQuery('/Inventory?q=x'), list: {} as InventoryList })(html``).toString();
        const scripts = [...page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].map(([tag, attributes, inline]) => {
            assert.doesNotMatch(attributes!, /\b(?:defer|async)\b/, tag);
            assert.ok(inline === '' || /type="application\/json"/.test(attributes!), 'an inline script');
            return attributes!.match(/src="([^"?]+)/)?.[1];
        });
        assert.deepEqual(scripts.slice(-own.length), own.map((name) => `/js/${name}.js`));
        const site = scripts.indexOf('/js/site.js');
        assert.ok(site >= 0 && site < scripts.length - own.length);
    }
});

test('the Reports page: the script of the tab and reports.js after site.js, none waits and none is inline', () => {
    const gates = { roles: ['Admin'], modules: allOn(), reconcile: true, conditions: [], services: false, software: true };
    const own: Readonly<Record<string, string>> = { reconcile: 'reports-reconcile', valuation: 'reports-valuation', forecast: 'reports-forecast' };
    for (const { name } of TABS) {
        const page = reportsFrame(context({ user: {} }), reportQuery(`http://node/Reports?tab=${name}`, gates, '2026-12-22'))(html``).toString();
        const scripts = [...page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].map(([tag, attributes, inline]) => {
            assert.doesNotMatch(attributes!, /\b(?:defer|async)\b/, tag);
            assert.ok(inline === '' || /type="application\/json"/.test(attributes!), `${name}: an inline script`);
            return attributes!.match(/src="([^"?]+)/)?.[1];
        });
        const site = scripts.indexOf('/js/site.js');
        const reports = scripts.filter((src) => src?.startsWith('/js/reports'));
        assert.deepEqual(reports, [...(name in own ? [`/js/${own[name]}.js`] : []), '/js/reports.js'], name);
        assert.deepEqual(scripts.slice(-reports.length), reports, name);
        assert.ok(site >= 0 && site < scripts.length - reports.length, name);
    }
});

test('the Clients page: its two scripts last, after its values and site.js; none waits and none is inline', () => {
    for (const roles of [['Admin'], ['Viewer']]) {
        const view = { canManage: roles[0] === 'Admin', query: null, count: 0, open: null, services: false, mapLinks: true, templates: [], imported: null, problem: null };
        const page = clientsPage(context({ user: {}, roles }), view, html``).toString();
        const scripts = [...page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].map(([tag, attributes, inline]) => {
            assert.doesNotMatch(attributes!, /\b(?:defer|async)\b/, tag);
            assert.ok(inline === '' || /type="application\/json"/.test(attributes!), 'an inline script');
            return attributes!.match(/(?:src|id)="([^"?]+)/)?.[1];
        });
        assert.deepEqual(scripts.slice(-3), ['clients-page', '/js/client-machines.js', '/js/clients.js']);
        assert.ok(scripts.includes('/js/site.js'));
    }
});

// terminal.js uses what the scripts before it define, and each of those the ones before itself. Its own parts only define
// functions, so nothing of them runs before terminal.js is there; the parts of inventory-detail.js and scanner.js are the same
test('the Terminal: its scripts in their order, site.js before every one that changes something, none waits and none is inline', () => {
    for (const lang of ['en', 'de'])
        for (const role of ['Admin', 'Manager', 'Staff']) for (const off of [null, 'machines', 'services', 'software', 'seals', 'scan-views'] as const) {
            const page = terminalPage(context({ lang, user: {}, roles: [role], modules: allOn(off) })).toString();
            const scripts = [...page.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)].map(([tag, attributes, inline]) => {
                assert.doesNotMatch(attributes!, /\b(?:defer|async)\b/, tag);
                const src = attributes!.match(/src="([^"?]+)/)?.[1];
                if (src === undefined) {
                    assert.match(attributes!, /type="application\/json"/);
                    assert.ok(!changes(inline!));
                    return 'json';
                }
                return src.startsWith('/i18n/') ? 'i18n' : src;
            });
            assert.deepEqual(scripts, ['/js/theme.js', ...(lang === 'en' ? [] : ['i18n']), '/js/i18n.js', 'json', '/lib/bootstrap/js/bootstrap.bundle.min.js',
                ...['app-config', 'barcode-scanner', 'site', 'tag-input', 'location-card', 'parts-card', 'box-card', 'unit-card', ...(off === 'software' ? [] : ['unit-software']), ...(off === 'seals' ? [] : ['seal-ask', 'unit-seal']), 'write-off', 'item-level', 'check-in-undo', 'client-pick', ...(off === 'services' ? [] : ['service-pick']), 'scan-pieces', 'scan-machines', 'scan-list-core', 'scan-sending', 'scan-list', 'scan-keys', 'scan-feedback',
                    'scan-messages', 'scan-camera', 'scan-several', ...(off === 'machines' ? [] : ['install', 'machine-form']), ...(off === 'scan-views' ? [] : ['scan-views', 'scan-lines', 'scan-out', 'scan-in', 'scan-review', 'scan-parts', 'scan-switch']), ...(off === 'seals' ? [] : ['scan-seal']), 'terminal-item', 'terminal-kits', 'terminal-book', 'terminal', 'pwa'].map((name) => `/js/${name}.js`)]);
            for (const src of scripts.slice(0, scripts.indexOf('/js/site.js')).filter((s) => s.startsWith('/js/')))
                assert.equal(changes(webText(src)), false, src);
        }
});
