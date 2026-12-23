// The switch of a module (#65 step 9, lib/guard.ts moduleRefused): while it is off, every route of the table that names a
// module (routes/forwarded.ts) is an empty 404 for every role that may use it, a page's HEAD and each of its
// files too, whatever else is on; without a stored switch the module counts as the registry says.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApp, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { MODULES } from '../src/modules/registry.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { FORWARDED, type Forwarded } from '../src/routes/forwarded.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { setting, sql } from './notify-helpers.ts';
import { signinDb } from './signin-helpers.ts';

const KEY = 'module-off-test-'.padEnd(43, 'k');
const GATED = FORWARDED.filter((r) => r.module !== undefined);

function server(t: { after(fn: () => void): void }) {
    const file = signinDb(t);
    const app = createApp(KEY, texts, () => {}, { assets, db: dbAccess(file) });
    // A POST sends a JSON body its route refuses, so that nothing is written and an answer other than 404 shows that it was reached
    const ask = async (route: Forwarded, query: string, role: string, method: string = route.method): Promise<Response> => app.request(new Request(
        `http://node${route.pattern}${query}`, { method, ...(method === 'POST' ? { body: '{}' } : {}), headers: {
            ...(method === 'POST' ? { 'Content-Type': 'application/json', 'Content-Length': '2' } : {}),
            [KEY_HEADER]: KEY, [ROLES_HEADER]: role, [SHELL_HEADER]: encodeShell(shell({ user: {}, path: route.pattern, returnUrl: encodeURIComponent(route.pattern) })) } }));
    return { file, ask };
}
const rolesOf = (r: Forwarded): string[] => (r.roles === null || r.roles === '*' ? ['Admin', 'Manager', 'Staff', 'Viewer'] : r.roles.split(','));
/** What a route answers that is on: a page 200, a POST the 400 for its body. */
const onStatus = (r: Forwarded): number => (r.method === 'POST' ? 400 : 200);
/** The page as it opens, an unknown handler, and each handler in its own spelling and another. */
const queries = (r: Forwarded): string[] => ['', '?handler=Nope', ...(r.handlers ?? []).flatMap((h) => [`?handler=${h}`, `?handler=${h.toLowerCase()}`])];

test('the table names modules of the registry, and the Reports page is one of them', () => {
    assert.deepEqual(GATED.filter((r) => !MODULES.some((m) => m.key === r.module)), []);
    assert.deepEqual(GATED.filter((r) => r.module === 'reports').map((r) => `${r.method} ${r.pattern}`), ['GET /Reports', 'POST /api/label-sizes']);
    // Its other addresses reach Node as the pattern (NodeHostRules.Expand); tests/contract/live/fresh-guide.test.mjs asks for them through the app
    assert.deepEqual(GATED.filter((r) => r.module === 'reports').flatMap((r) => r.aliases ?? []), ['/Reports/Index']);
    // The addresses are written out here, so none has a parameter to fill
    assert.deepEqual(GATED.filter((r) => r.pattern.includes('{')), []);
});

test('off: an empty 404 for every role that may use the route', async (t) => {
    const { file, ask } = server(t);
    for (const route of GATED) {
        for (const m of MODULES) setting(file, `module.${m.key}.enabled`, m.key === route.module ? 'false' : 'true');
        for (const role of rolesOf(route))
            for (const query of queries(route))
                for (const method of route.page === true && route.method === 'GET' ? ['GET', 'HEAD'] : [route.method]) {
                    const res = await ask(route, query, role, method);
                    assert.deepEqual([res.status, res.headers.get('content-type'), res.headers.get('content-length'), await res.text()], [404, null, '0', ''],
                        `${method} ${route.pattern}${query} ${role}`);
                }
        // Who may not use it at all learns nothing about the module
        if (route.roles !== null && route.roles !== '*') assert.equal((await ask(route, '', 'Nobody')).status, 403, route.pattern);
    }
});

test('without a stored switch the module counts as the registry says; a module that is on by default is off only with "false"', async (t) => {
    const { file, ask } = server(t);
    for (const m of MODULES) setting(file, `module.${m.key}.enabled`, 'true');
    for (const route of GATED) {
        sql(file, 'DELETE FROM AppSettings WHERE "Key" = ?', `module.${route.module}.enabled`);
        const byDefault = MODULES.find((m) => m.key === route.module)!.enabledByDefault;
        for (const query of queries(route)) {
            const res = await ask(route, query, 'Admin');
            assert.equal(res.status, byDefault ? onStatus(route) : 404, route.pattern + query);
            if (byDefault && route.method === 'POST') assert.equal(typeof (await res.json() as { error?: unknown }).error, 'string', route.pattern);
            if (byDefault && query !== '' && !query.includes('Nope')) assert.equal(res.headers.get('content-type'), 'text/csv', route.pattern + query);
        }
        const on = onStatus(route), other = byDefault ? on : 404;
        for (const [value, status] of [['True', other], ['', other], ['true', on], ['false', 404]] as const) {
            setting(file, `module.${route.module}.enabled`, value);
            assert.equal((await ask(route, '', 'Admin')).status, status, `${route.pattern} "${value}"`);
        }
        sql(file, 'DELETE FROM AppSettings WHERE "Key" = ?', `module.${route.module}.enabled`);
    }
});
