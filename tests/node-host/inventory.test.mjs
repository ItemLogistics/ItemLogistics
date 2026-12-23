// The Inventory page is Node's while its import still goes to the .NET page model (#65 step 10h), as processes: the app on a
// fresh database of its own, run by run.sh after the other files; Linux only. Every GET and HEAD of the page, its /Index
// address, the old edit address and what the windows ask for comes from Node, and the POST of the import from .NET, at
// both addresses: two endpoints for one path, and never a 500 for it. The step that moves the import takes this file out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { sendWithToken, signIn } from '../contract/lib/identities.mjs';
import { USERS } from '../contract/lib/fixtures.mjs';

const root = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const port = process.env.PORT ?? '7155';
const base = `http://127.0.0.1:${port}`;
const MARK = 'x-node-host-served'; // set by mark-node.sh on everything Node answers

function app(command, env = {}, ...rest) {
    const run = spawnSync(join(root, 'tests/e2e/app.sh'), [command, ...(command === 'start' ? [root, port, ...rest] : [port])],
        { env: { ...process.env, ...env }, encoding: 'utf8' });
    assert.equal(run.status, 0, `app.sh ${command}: ${run.stdout}${run.stderr}`);
}

test.after(() => app('stop'));

test('the Inventory page comes from Node, its import from .NET', async () => {
    app('start', { REAL_NODE: process.env.ITEMLOGISTICS_NODE_EXE, ITEMLOGISTICS_NODE_EXE: join(root, 'tests/node-host/mark-node.sh') }, 'fresh');
    const first = spawnSync(process.execPath, [join(root, 'tests/contract/first-admin.mjs')], { env: { ...process.env, BASE_URL: base }, encoding: 'utf8' });
    assert.equal(first.status, 0, first.stdout + first.stderr);
    const jar = await signIn(base, USERS.admin.username);
    const ask = async (method, path, form) => {
        const headers = { Cookie: jar.header, 'Accept-Language': 'en' };
        const res = method === 'POST' ? await sendWithToken(base, jar, headers, { method, path, form }) : await fetch(base + path, { method, headers, redirect: 'manual' });
        const text = res.text instanceof Function ? await res.text() : res.text;
        return { status: res.status, served: res.headers.get(MARK), location: res.headers.get('location'), text };
    };

    for (const method of ['GET', 'HEAD'])
        for (const path of ['/Inventory', '/Inventory/Index', '/inventory/', '/Inventory?handler=EditItemData', '/api/inventory/form-data']) {
            const res = await ask(method, path);
            if (method === 'HEAD' && path.startsWith('/api')) continue; // an API route takes no HEAD
            assert.deepEqual([res.status, res.served], [200, 'node'], `${method} ${path}`);
            assert.equal(res.text === '', method === 'HEAD', `${method} ${path}`);
        }
    assert.deepEqual(await ask('GET', '/Inventory/Edit?id=3'), { status: 302, served: 'node', location: '/Inventory?open=3', text: '' });

    for (const page of ['/Inventory', '/Inventory/Index'])
    {
        const res = await ask('POST', `${page}?handler=ImportCsv`, {}); // refused, as there is no file
        assert.deepEqual([res.served, res.status], [null, 302], `POST ${page} is answered by .NET`);
        assert.match(res.location, /^\/Inventory.*importResult=error/);
    }
});
