// No page holds an id twice: a script finds the first one only, so a message would land in the window of something else.
// Every page of the route table, with each tab and section, as every role and signed out, on a database in which every
// module has something to show, with all modules on and all off.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { MODULES } from '../src/modules/registry.ts';
import { TABS as REPORT_TABS } from '../src/modules/reports/tabs.ts';
import { TABS as SETTINGS_TABS } from '../src/modules/settings/tabs.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { notFoundPath } from '../src/pages/not-found.ts';
import { ROUTES } from '../src/routes/table.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { USER_HEADER } from '../src/visitor.ts';
import { matrixDb, NOW, pathOf } from './module-matrix-helpers.ts';
import { setting, sql } from './notify-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { ZONES } from './settings-helpers.ts';
import { sentAgo } from './step7-helpers.ts';

const KEY = 'pages-ids-'.padEnd(43, 'k');
const PAGES = ROUTES.filter((r) => r.method === 'GET' && r.page === true);
const TABS: Readonly<Record<string, readonly string[]>> = {
    '/Reports': [...REPORT_TABS.map(({ name }) => `?tab=${name}`), '?tab=barcodes&show=locations', '?tab=barcodes&show=serials', '?tab=lost&show=writtenoff'],
    '/Settings': [...SETTINGS_TABS.map(({ key }) => `?tab=${key}`), ...MODULES.map(({ key }) => `?tab=modules&section=${key}`)],
    '/Inventory': ['?open=3'], '/Clients': ['?open=1'],
};

/** The ids a page holds more than once; what its scripts, styles and comments write does not count. */
function idsTwice(page: string): string[] {
    const markup = page.replace(/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1>/gi, '');
    const ids = [...markup.matchAll(/<[a-z][a-z0-9]*(?:\s+[^\s"'=<>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))?)*\s*\/?>/gi)]
        .flatMap(([tag]) => [...tag.matchAll(/\s([^\s"'=<>/]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+))/g)])
        .filter(([, name]) => name!.toLowerCase() === 'id').map(([, , double, single, bare]) => double ?? single ?? bare ?? '');
    return [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
}

test('no page holds an id twice', async (t) => {
    const { file } = matrixDb(t);
    const sessions = createSessionStore(file, { now: () => NOW });
    const token = sessions.start({ userId: 1, username: 'alex', persistent: false, replaces: [] });
    const app = createApp(KEY, texts, () => {}, { assets, db: dbAccess(file), zones: ZONES, now: () => NOW, sessions,
        notify: { file, second: 1_000, outbound: 'loopback', now: () => NOW, log: () => {} } });
    const twice = new Map<string, string>(), pages = new Set<string>();
    const look = async (pattern: string, target: string, role: string | null, state: string): Promise<void> => {
        const res = await app.request(new Request(`http://node${target}`, { headers: {
            [KEY_HEADER]: KEY, [CULTURE_HEADER]: 'en', ...sentAgo(),
            [SHELL_HEADER]: encodeShell(shell({ user: role === null ? null : {}, path: target.split('?')[0]!, returnUrl: encodeURIComponent(target) })),
            ...(role === null ? {} : { [ROLES_HEADER]: role, Cookie: `inv_session=${token}`,
                [USER_HEADER]: Buffer.from(JSON.stringify({ id: 1, username: 'alex', account: '1:1' })).toString('base64url') }),
        } }));
        const body = await res.text();
        if (!(res.headers.get('content-type') ?? '').startsWith('text/html')) return;
        pages.add(pattern);
        for (const id of idsTwice(body)) twice.set(`${pattern} ${id}`, `${target} as ${role ?? 'nobody'}, ${state}: ${id}`);
    };
    for (const on of [true, false]) {
        for (const { key } of MODULES) setting(file, `module.${key}.enabled`, String(on));
        for (const { pattern } of PAGES)
            for (const query of ['', ...(TABS[pattern] ?? [])])
                for (const role of ['Admin', 'Manager', 'Staff', 'Viewer', null]) await look(pattern, pathOf(pattern) + query, role, `modules ${on ? 'on' : 'off'}`);
    }
    await look('not found', notFoundPath('kits'), 'Admin', 'modules off');
    sql(file, 'DELETE FROM Users');
    await look('/Auth/Setup', '/Auth/Setup', null, 'before the first account');
    assert.deepEqual([...twice.values()], []);
    assert.ok(pages.has('not found'));
    // It only leads to the item's window
    assert.deepEqual(PAGES.map((r) => r.pattern).filter((pattern) => !pages.has(pattern)), ['/Inventory/Edit']);
});

test('the reader finds an id twice, in any spelling, and none in a script, a comment or another attribute', () => {
    assert.deepEqual(idsTwice(`<!-- <i id="a"> --><p id="a" title="x > id='b'"><br ID='b'/><i class="c" id=b data-id="a"></i><script>'<p id="a">'</script><u id="c">`), ['b']);
});
