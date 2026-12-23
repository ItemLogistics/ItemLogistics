// Node's frame (pages/layout) against every frame the contract test recorded from the .NET app (#65 step 8c): for each
// recorded page with a frame, the same role, language, module state, cost currency and display zone give the same
// shell (tests/contract/expected/shells) and the same lifted page values (title, active links, return address, names).
// The /internal/layout route gives the same frame in its three parts, anonymous and signed in (the roles from the
// header, the modules and the currency from the database).
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { MODULES } from '../src/modules/registry.ts';
import { html } from '../src/pages/html.ts';
import { layout, type Active } from '../src/pages/layout/index.ts';
import { setting } from './notify-helpers.ts';
import { allOn, assets, context, fingerprintLib, shell, texts, type FingerprintRecord } from './pages-helpers.ts';
import { signinDb } from './signin-helpers.ts';

const EXPECTED = new URL('../../tests/contract/expected/', import.meta.url);
const shells = new Set(readdirSync(new URL('shells/', EXPECTED)).map((f) => f.replace(/\.txt$/, '')));
const { HOSTILE_CURRENCY } = (await import(new URL('../lib/data-fixtures.mjs', EXPECTED).href)) as {
    HOSTILE_CURRENCY: Record<string, string>;
};

const ROLES: Readonly<Record<string, string | null>> = {
    admin: 'Admin', manager: 'Manager', staff: 'Staff', viewer: 'Viewer', 'd-hostile': 'Admin', anonymous: null, apikey: null, tray: null,
};
const ACTIVE: Readonly<Record<string, Active>> = {
    '/': 'Dashboard', '/Inventory': 'Inventory', '/Clients': 'Clients', '/Reports': 'Reports', '/Settings': 'Settings', '/UserGuide': 'UserGuide',
};
// The cases whose frame shows the hostile currency (data-fixtures.mjs, `setting` of the two cases)
const HOSTILE_FRAMES = new Set(['hostile-frame', 'hostile-dashboard']);

// The write cases whose page shows another state than the seed's, by "<file>|<key of the record>": a module switched off
// for the case, and the display zone the last save that was not refused left (the area reports-zones)
interface WriteCase { readonly path: string; readonly moduleOff?: string; readonly form?: Readonly<Record<string, string>> }
const { loadWrites, writeKey, writesArea } = (await import(new URL('../lib/writes.mjs', EXPECTED).href)) as {
    loadWrites(): Promise<{ area: string; cases: WriteCase[] }[]>; writeKey(c: WriteCase): string; writesArea(area: string): string;
};
const STATES = new Map<string, { readonly off: string | null; readonly tz: string }>();
for (const { area, cases: writes } of await loadWrites()) {
    let tz = 'Europe/Berlin';
    const saved = area === 'reports-zones' ? JSON.parse(readFileSync(new URL(`${writesArea(area)}.json`, EXPECTED), 'utf8')) as Record<string, { answer: { location?: string } }> : {};
    for (const c of writes) {
        if (c.path === '/Settings?handler=SaveGeneral' && saved[writeKey(c)]?.answer.location?.includes('&success=') === true) tz = c.form!['timeZoneId']!;
        STATES.set(`${writesArea(area)}.json|${writeKey(c)}`, { off: c.moduleOff ?? null, tz });
    }
}

interface Page {
    readonly title: string | null;
    readonly active: readonly string[];
    readonly returnUrl: string | null;
    readonly user?: { readonly menu: string | null; readonly name: string | null };
}
interface Case { readonly file: string; readonly key: string; readonly record: FingerprintRecord & { page: Page } }

// Every recorded fingerprint whose shell is a frame; the shells of whole pages (terminal, public, offline: no body)
// go to wholeShells.
const wholeShells = new Set<string>();
function cases(): Case[] {
    const out: Case[] = [];
    for (const file of readdirSync(EXPECTED).filter((f) => f.endsWith('.json'))) {
        const walk = (value: unknown, key: string): void => {
            if (value === null || typeof value !== 'object') return;
            const fp = (value as { fingerprint?: FingerprintRecord & { page: Page } }).fingerprint;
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

const SUFFIX = ' - Inventory Store';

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
            modules: allOn(off?.replace(/^off:/, '') ?? state?.off ?? null),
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
        const page = layout(ctx, { title, active, body: html`<p>body</p>` }).toString();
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
        const page = layout(ctx, { title, active, body: html`<p>body</p>` }).toString();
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
});

test('POST /internal/layout gives the same frame in three parts', async () => {
    const key = 'layout-test-'.padEnd(43, 'k');
    const lines: string[] = [];
    const app = createApp(key, texts, (level, msg) => lines.push(`${level} ${msg}`), { assets });
    const post = (body: unknown, headers: Record<string, string> = {}) => app.request('/internal/layout', {
        method: 'POST', body: JSON.stringify(body), headers: { [KEY_HEADER]: key, 'Content-Type': 'application/json', ...headers },
    });
    // Anonymous: no database needed
    const anonymous = shell({ user: null, returnUrl: '%2FError' });
    const res = await post({ shell: anonymous, title: 'Fehler', active: null }, { [CULTURE_HEADER]: 'de' });
    assert.equal(res.status, 200);
    const parts = (await res.json()) as { head: string; tail: string; end: string };
    assert.deepEqual(Object.keys(parts), ['head', 'tail', 'end']);
    const body = '<p>body</p>', scripts = '<script src="/js/x.js"></script>';
    const ctx = context({ lang: 'de', user: null, returnUrl: '%2FError' });
    assert.equal(parts.head + body + parts.tail + scripts + parts.end,
        layout(ctx, { title: 'Fehler', active: null, body: html`<p>body</p>`, scripts: html`<script src="/js/x.js"></script>` }).toString());
    assert.ok(parts.head.trimEnd().endsWith('<main class="container-fluid">'));
    assert.ok(parts.tail.trimStart().startsWith('</main>'));
    assert.match(parts.tail, /<script src="\/js\/pwa\.js\?v=[^"]+" data-sw="[^"]*"><\/script>\s*$/);
    assert.equal(parts.end.trim(), '</body>\n</html>');
    assert.deepEqual(lines, []);
    // Signed in without the database: 503; a body of another shape: 400; a shell of another version: 500; each logged
    const signedIn = shell({ user: {} });
    assert.equal((await post({ shell: signedIn, title: 'X', active: 'Dashboard' }, { [ROLES_HEADER]: 'Admin' })).status, 503);
    for (const bad of [{ shell: anonymous, title: 'X' }, { shell: anonymous, title: 1, active: null }, { shell: anonymous, title: null, active: 'Home' },
        { shell: anonymous, title: null, active: null, more: 1 }, [], null])
        assert.equal((await post(bad)).status, 400, JSON.stringify(bad));
    assert.equal((await post({ shell: { ...anonymous, v: 2 }, title: null, active: null })).status, 500);
    assert.deepEqual(lines, ['warn layout: a signed-in frame needs the database', ...Array<string>(6).fill('warn layout: the request cannot be read'),
        'error layout: the shell context cannot be read']);
});

test('POST /internal/layout of a signed-in frame: roles from the header, modules and currency from the database', async (t) => {
    const file = signinDb(t);
    setting(file, 'module.jobs.enabled', 'true');
    setting(file, 'module.lookup.enabled', 'false');
    setting(file, 'module.cost.currency', HOSTILE_CURRENCY['module.cost.currency']!);
    const key = 'layout-test-'.padEnd(43, 'k');
    const app = createApp(key, texts, () => {}, { assets, db: dbAccess(file) });
    const modules = Object.fromEntries(MODULES.map((m) => [m.key, m.key === 'jobs' || m.key === 'reports']));
    const body = html`<p>body</p>`;
    for (const [role, lang] of [['Viewer', 'en'], ['Admin', 'de'], ['Staff', 'en']] as const) {
        const signedIn = shell({ user: { displayName: 'Kim Doe', name: 'kim doe' }, returnUrl: '%2FInventory' });
        const res = await app.request('/internal/layout', {
            method: 'POST', body: JSON.stringify({ shell: signedIn, title: 'Inventar', active: 'Inventory' }),
            headers: { [KEY_HEADER]: key, 'Content-Type': 'application/json', [CULTURE_HEADER]: lang, [ROLES_HEADER]: role },
        });
        assert.equal(res.status, 200, role);
        const parts = (await res.json()) as { head: string; tail: string; end: string };
        assert.ok(parts.head.trimEnd().endsWith('<main class="flex-grow-1 p-3 p-md-4">'), role);
        assert.ok(parts.tail.trimStart().startsWith('</main>'), role);
        // The two token masks are new on every render; the fingerprint masks them, as it masked the .NET recordings
        const ctx = context({ lang, user: { displayName: 'Kim Doe', name: 'kim doe' }, roles: [role], returnUrl: '%2FInventory', modules,
            currency: HOSTILE_CURRENCY['module.cost.currency']! });
        const expected = fingerprintLib.fingerprint(layout(ctx, { title: 'Inventar', active: 'Inventory', body }).toString()).record;
        assert.deepEqual(fingerprintLib.fingerprint(parts.head + body.toString() + parts.tail + parts.end).record, expected, role);
        // Another role or module state would be another frame
        const other = context({ lang, user: { displayName: 'Kim Doe', name: 'kim doe' }, roles: [role === 'Admin' ? 'Viewer' : 'Admin'],
            returnUrl: '%2FInventory', modules: allOn(), currency: '$' });
        assert.notEqual(fingerprintLib.fingerprint(layout(other, { title: 'Inventar', active: 'Inventory', body }).toString()).record.shell, expected.shell);
    }
});

test('POST /internal/layout refuses a body above its limit before reading it', async () => {
    const key = 'layout-test-'.padEnd(43, 'k');
    const app = createApp(key, texts, () => {}, { assets });
    const headers = { [KEY_HEADER]: key, 'Content-Type': 'application/json' };
    const valid = JSON.stringify({ shell: shell({ user: null }), title: 'x'.repeat(10), active: null });
    assert.equal((await app.request('/internal/layout', { method: 'POST', body: valid, headers })).status, 200);
    // A declared length above the limit: 400, and the body is never pulled
    let pulled = 0;
    const endless = () => new ReadableStream<Uint8Array>({ pull(controller) {
        pulled++;
        controller.enqueue(new Uint8Array(65_536));
    } });
    const declared = new Request('http://localhost/internal/layout', {
        method: 'POST', body: endless(), duplex: 'half', headers: { ...headers, 'Content-Length': '262145' },
    } as RequestInit);
    assert.equal((await app.request(declared)).status, 400);
    assert.ok(pulled <= 1, `${pulled} chunks pulled`);
    // Without a length, the reading stops at the limit
    pulled = 0;
    const chunked = new Request('http://localhost/internal/layout', { method: 'POST', body: endless(), duplex: 'half', headers } as RequestInit);
    assert.equal((await app.request(chunked)).status, 400);
    assert.ok(pulled <= 6, `${pulled} chunks pulled`);
});
