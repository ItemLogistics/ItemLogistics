// The helpers the case files use to build their lists (lib/cases.mjs). Needs no server:
// node --test tests/contract/*.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { expand, loadCases, refusedBy, withoutCsrf, wrongCsrf } from './lib/cases.mjs';
import { LAST_AREAS, WRITE_AREAS, loadWrites } from './lib/writes.mjs';
import { ACTIVITY } from './lib/data-fixtures.mjs';
import { PASSWORD } from './lib/fixtures.mjs';
import { FORWARDED } from '../../server/src/routes/forwarded.ts';
import { HOSTING } from '../../server/src/routes/hosting.ts';

test('refusedBy keeps the order of the identities', () => {
    assert.deepEqual(refusedBy(['admin']), ['anonymous', 'manager', 'viewer', 'staff', 'apikey', 'tray']);
    assert.deepEqual(refusedBy(['tray', 'admin', 'manager', 'viewer', 'staff']), ['anonymous', 'apikey']);
});

test('withoutCsrf adds the request without token right after it, for the signed-in identities only', () => {
    const post = { name: 'p', method: 'POST', path: '/api/x', json: {} };
    const get = { name: 'g', path: '/api/x' };
    const apikeyOnly = { name: 'k', method: 'POST', path: '/api/v1/x', identities: ['apikey'] };
    const some = { name: 's', method: 'DELETE', path: '/api/x/1', identities: ['tray', 'staff', 'admin'] };
    assert.deepEqual(withoutCsrf([get, post, apikeyOnly, some]), [
        get,
        post,
        { ...post, name: 'p-no-csrf', identities: ['admin', 'manager', 'viewer', 'staff'], csrf: false },
        apikeyOnly,
        some,
        { ...some, name: 's-no-csrf', identities: ['staff', 'admin'], csrf: false },
    ]);
    // The keys follow the order of the identities, not the order in the case.
    assert.deepEqual(expand({ ...some, name: 's-no-csrf', identities: ['staff', 'admin'], csrf: false }).map(k => k.key),
        ['s-no-csrf|admin|de', 's-no-csrf|admin|en', 's-no-csrf|staff|de', 's-no-csrf|staff|en']);
});

test('withoutCsrf sends to the identities in noCsrfAs instead, and leaves cases without token as they are', () => {
    const refused = { name: 'r', method: 'POST', path: '/Settings?handler=X', identities: ['anonymous', 'viewer'], noCsrfAs: ['staff', 'admin'] };
    const { noCsrfAs: _, ...sent } = refused;
    const bare = { name: 'b', method: 'POST', path: '/Auth/Login', identities: ['anonymous'], csrf: false };
    assert.deepEqual(withoutCsrf([refused, bare]), [
        sent,
        { ...sent, name: 'r-no-csrf', identities: ['admin', 'staff'], csrf: false },
        bare,
    ]);
});

test('wrongCsrf sends the request again with the token of another sign-in, never the case\'s own', () => {
    const post = { name: 'p', method: 'POST', path: '/api/x', json: {}, identities: ['admin', 'staff'] };
    assert.deepEqual(wrongCsrf(post, 'viewer'), { ...post, name: 'p-wrong-csrf', tokenOf: 'viewer' });
    assert.throws(() => wrongCsrf(post, 'staff'), /not that of another sign-in/);
    assert.throws(() => wrongCsrf(post, 'apikey'), /not that of another sign-in/);
    assert.throws(() => wrongCsrf({ ...post, identities: undefined }, 'viewer'), /not that of another sign-in/);
});

const areas = await loadCases();
const writes = await loadWrites();

// The Razor file of a page path: Pages/<path>.cshtml or Pages/<path>/Index.cshtml
function razorFile(path) {
    const base = new URL('../../src/InventoryStore.App/Pages/', import.meta.url);
    const page = path.split('?')[0].replace(/^\/|\/$/g, '');
    return [`${page || 'Index'}.cshtml`, `${page}/Index.cshtml`].map(f => new URL(f, base)).find(existsSync);
}

// A page Node renders (#65 step 8f on): a page entry of the route tables of server/src/routes, its template
// server/src/pages/<kebab-case name>.ts, or the view of its module (steps 8g, 9, 10f and 10h) or of the sign-in pages (steps 8h to 8j);
// it has no frame when the template never calls layout()
const MODULE_VIEWS = {
    '/': 'modules/dashboard/view.ts', '/Public': 'modules/public-view/view.ts', '/Auth/Login': 'signin/pages/views.ts',
    '/Auth/ForgotPassword': 'signin/pages/views.ts', '/Auth/ResetPassword': 'signin/pages/views.ts', '/Auth/Setup': 'signin/pages/views.ts',
    '/Reports': 'modules/reports/view/page.ts', '/Clients': 'modules/clients/view.ts', '/Terminal': 'modules/terminal/view.ts',
    '/Inventory': 'modules/inventory/view/page.ts',
};
// Its import still goes to .NET, so the Razor file stays, without any markup
const POST_ONLY = new Set(['/Inventory']);
const NODE_PAGES = [...FORWARDED, ...HOSTING].filter(r => r.page)
    .flatMap(r => [r.pattern, ...(r.aliases ?? [])].map(p => [p.toLowerCase(), r.pattern]));
function nodePage(path) {
    const pattern = NODE_PAGES.find(([p]) => p === path.split('?')[0].replace(/(.)\/$/, '$1').toLowerCase())?.[1];
    if (pattern === undefined) return undefined;
    const file = MODULE_VIEWS[pattern] ?? `pages/${pattern.slice(1).replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase()}.ts`;
    return { pattern, template: new URL(`../../server/src/${file}`, import.meta.url) };
}

test('fingerprints: whole for exactly the pages whose Razor file sets Layout = null, or whose Node template has no frame', () => {
    const cases = [...areas.flatMap(a => a.cases), ...writes.flatMap(a => a.cases)].filter(c => c.fingerprint);
    assert.ok(cases.length > 0);
    for (const c of cases) {
        // A lenient case spells its path in a way of its own; its route has the spelling of the page
        const path = c.lenient ? c.route : c.path;
        const node = nodePage(path);
        if (node !== undefined) {
            const left = razorFile(path);
            if (left !== undefined && POST_ONLY.has(node.pattern)) assert.match(readFileSync(left, 'utf8'), /^@page\n@model [\w.]+\n$/, `${c.path}: markup left in its Razor file`);
            else assert.ok(left === undefined, `${c.name}: ${c.path} is a Node page and still has its Razor file`);
            assert.ok(existsSync(node.template), `${c.name}: no Node template ${node.template.pathname}`);
            assert.equal(!!c.fingerprint.whole, !/\blayout\(/.test(readFileSync(node.template, 'utf8')), `${c.name}: ${c.path} in Node`);
            continue;
        }
        const file = razorFile(path);
        assert.ok(file, `${c.name}: no Razor file for ${c.path}`);
        const noLayout = /\bLayout\s*=\s*null\s*;/.test(readFileSync(file, 'utf8'));
        assert.equal(!!c.fingerprint.whole, noLayout, `${c.name}: ${c.path} ${noLayout ? 'has no frame, so whole' : 'has the frame, not whole'}`);
    }
});

// The masks of lib/report-masks.mjs and lib/csv-records.mjs hide what a report, or the expiry column of the inventory
// list, counts from the day of the run. On any other page they could hide a wrong date or number, so they stay there.
test('the masks of the reports, the odd spellings and the kept year sit only on the cases they are made for', () => {
    const REPORT_AREAS = ['reports-csv', 'reports-data', 'reports-zones'];
    const odd = [];
    for (const [kind, list] of [['cases', areas], ['writes', writes]])
        for (const { area, cases } of list)
            for (const c of cases) {
                const at = `${kind}/${area}.mjs: ${c.name}`;
                const { maskDays, relative, keepYear, relativeExpiry } = c.fingerprint ?? {};
                const inventory = kind === 'writes' && area === 'inventory-data';
                const reports = kind === 'writes' ? REPORT_AREAS.includes(area)
                    : area === 'reports' || area === 'reports-odd' || (area === 'fingerprints' && /^reports(-|$)/.test(c.name));
                if (!reports && (maskDays || relative || c.maskColumns)) odd.push(`${at}: a mask of the reports`);
                if ((c.lenient ?? false) !== (['reports-odd', 'inventory-page'].includes(area) && c.lenient === true)) odd.push(`${at}: lenient`);
                if (inventory !== (relativeExpiry === true)) odd.push(`${at}: relativeExpiry`);
                if (keepYear !== undefined && !(inventory && keepYear === 2099) && !(area === 'reports-data' && /^rd-expiry-months-admin-(de|en)$/.test(c.name))) odd.push(`${at}: keepYear`);
                if (c.maskColumns && !/handler=ExportJobsCsv/.test(c.path)) odd.push(`${at}: maskColumns, only the jobs file counts up to now`);
                if (reports && c.fingerprint && !(maskDays && relative)) odd.push(`${at}: a page of the reports without their masks`);
            }
    assert.deepEqual(odd, []);
    assert.equal(writes.flatMap(a => a.cases).filter(c => c.fingerprint?.keepYear === 2025).length, 2, 'the twelve months, once in each language');
});

// The sign-in brake of #65 step 8 (owner decision O1) holds a pair of address and account after 5 failures in 15
// minutes; every request of a run comes from one address, and a run takes less than 15 minutes. So no account may get
// 5 tries outside the area that tests the brake: counted per kind and account are the sign-ins of phase A with the
// token (refused without it before the sign-in) and those of phase B that fail (not the right password), the forgot
// requests of phase B (mail is ready only there), and the tries of the harness itself (live/headers.test.mjs signs in
// c-nobody twice; a check of a new password signs in once with the old one, a check of a locked-out account once).
const HARNESS_TRIES = { 'login|c-nobody': 2 };
test('no account outside signin-brake can reach the sign-in brake in one run', () => {
    const tries = new Map(Object.entries(HARNESS_TRIES));
    const count = (kind, account, n = 1) => {
        const key = `${kind}|${String(account).trim().toLowerCase()}`;
        tries.set(key, (tries.get(key) ?? 0) + n);
    };
    for (const c of areas.flatMap(a => a.cases).filter(c => c.method === 'POST' && c.path === '/Auth/Login' && c.csrf !== false))
        for (const { lang } of expand(c)) {
            const form = typeof c.form === 'function' ? c.form({ lang }) : c.form;
            if (form.username && form.password) count('login', form.username);
        }
    for (const { cases } of writes.filter(a => a.area !== 'signin-brake'))
        for (const c of cases) {
            if (c.path === '/Auth/Login' && c.form?.password !== PASSWORD) count('login', c.form?.username, 1);
            if (c.path === '/Auth/ForgotPassword' && c.method === 'POST') count('forgot', c.form['Input.UsernameOrEmail'], 1);
            // The old password refused, or a suspended or deleted account's right one
            if (['password-set', 'own-password', 'locked-out'].includes(c.verify)) count('login', c.user, 1);
        }
    const over = [...tries].filter(([, n]) => n >= 5);
    assert.deepEqual(over, [], 'accounts with 5 or more tries in one run');
    const brake = writes.find(a => a.area === 'signin-brake').cases;
    assert.ok(brake.filter(c => /^login-try-/.test(c.name)).length >= 6 && brake.filter(c => /^forgot-try-/.test(c.name)).length >= 6);
});

test('pages-data runs first, with rows dated after the run that it removes at its end; signin-brake before the last areas', () => {
    assert.equal(WRITE_AREAS[0], 'pages-data');
    assert.equal(typeof writes[0].setUp, 'function', 'writes/pages-data.mjs exports setUp, which returns the removal');
    assert.ok(ACTIVITY.count > 10 && ACTIVITY.aheadMs >= 3_600_000 && ACTIVITY.stepMs > 0, 'more than 10 rows, an hour ahead');
    assert.ok(writes[0].cases.every(c => c.method === 'GET'), 'pages-data only reads');
    assert.deepEqual(WRITE_AREAS.slice(-LAST_AREAS.length - 1), ['signin-brake', ...LAST_AREAS]);
});
