// Tests for .forgejo/scripts/prune-packages.mjs (#100) against a local stand-in for the Forgejo packages API on a port
// in 7770..7789: pagination, slow answers and errors. The real registry is never called.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { choose, MIN_AGE_MS, prune } from '../../.forgejo/scripts/prune-packages.mjs';

const script = fileURLToPath(new URL('../../.forgejo/scripts/prune-packages.mjs', import.meta.url));
const TOKEN = 'tok-SECRET-4711';
const PKG = 'inventory-store-plus';
const HOUR = 60 * 60 * 1000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Version i is i days older than the newest one, which is 1 day old; ids grow with time like in Forgejo.
function versions(count, { from = 0, name = PKG } = {}) {
    return Array.from({ length: count }, (_, k) => {
        const i = from + k;
        return { id: 10_000 - i, type: 'generic', name, version: `sha${String(i).padStart(3, '0')}`,
            created_at: new Date(Date.now() - (i + 1) * HOUR * 24).toISOString() };
    });
}

// Listens on the first free port in 7770..7789 and returns it.
async function listen(server) {
    for (let port = 7770; port <= 7789; port++) {
        const ok = await new Promise((resolve) => {
            const failed = () => resolve(false);
            server.once('error', failed);
            server.listen(port, '127.0.0.1', () => { server.off('error', failed); resolve(true); });
        });
        if (ok) return port;
    }
    assert.fail('no free port in 7770..7789');
}

// The stand-in. `delay` and `fail` are functions of the request; DELETE removes the version.
async function withApi({ packages, delay = () => 0, fail = () => 0 }, fn) {
    const calls = [];
    const server = createServer(async (req, res) => {
        const url = new URL(req.url, 'http://x');
        calls.push(`${req.method} ${url.pathname}${url.search}`);
        const send = (status, value) => {
            if (res.destroyed) return;
            res.writeHead(status, { 'Content-Type': 'application/json' });
            res.end(value === undefined ? '' : JSON.stringify(value));
        };
        await sleep(delay(req.method, url));
        // An error body that repeats the token: the script must not print it.
        const status = fail(req.method, url);
        if (status) return send(status, { message: `failed for ${req.headers.authorization}` });
        if (req.headers.authorization !== `token ${TOKEN}`) return send(401, { message: 'no' });
        const list = url.pathname.match(/^\/api\/v1\/packages\/([^/]+)$/);
        if (req.method === 'GET' && list && decodeURIComponent(list[1]) === 'owner') {
            const limit = Number(url.searchParams.get('limit'));
            const page = Number(url.searchParams.get('page'));
            const q = url.searchParams.get('q') ?? '';
            const found = packages.filter((p) => p.type === url.searchParams.get('type') && p.name.includes(q));
            return send(200, found.slice((page - 1) * limit, page * limit));
        }
        const one = url.pathname.match(/^\/api\/v1\/packages\/owner\/generic\/([^/]+)\/([^/]+)$/);
        if (req.method === 'DELETE' && one) {
            const at = packages.findIndex((p) => p.name === decodeURIComponent(one[1]) && p.version === decodeURIComponent(one[2]));
            if (at < 0) return send(404, { message: 'not found' });
            packages.splice(at, 1);
            return send(204);
        }
        send(404, { message: 'no such route' });
    });
    const port = await listen(server);
    try {
        return await fn({ api: `http://127.0.0.1:${port}/api/v1`, calls });
    } finally {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
    }
}

// Runs the script as CI does, without blocking the stand-in.
async function run(api, env = {}) {
    const result = await new Promise((resolve) => {
        const child = spawn(process.execPath, [script], {
            env: { PATH: process.env.PATH, FORGEJO_API: api, OWNER: 'owner', PACKAGE: PKG, RELEASE_TOKEN: TOKEN, ...env },
        });
        let out = '';
        child.stdout.on('data', (d) => { out += d; });
        child.stderr.on('data', (d) => { out += d; });
        child.on('close', (code) => resolve({ code, out }));
    });
    assert.doesNotMatch(result.out, new RegExp(TOKEN), 'the token is never printed');
    return result;
}

const deletes = (calls) => calls.filter((c) => c.startsWith('DELETE')).map((c) => c.split('/').pop());
const names = (list) => list.map((p) => p.version);

test('choose keeps the newest, the one just published and everything younger than two days', () => {
    const now = Date.now();
    const at = (hours) => new Date(now - hours * HOUR).toISOString();
    const list = [
        { id: 1, version: 'old1', created_at: at(100) }, { id: 2, version: 'old2', created_at: at(90) },
        { id: 3, version: 'pub', created_at: at(80) }, { id: 4, version: 'young1', created_at: at(47) },
        { id: 5, version: 'young2', created_at: at(30) }, { id: 6, version: 'nodate', created_at: 'soon' },
        { id: 7, version: 'new1', created_at: at(3) }, { id: 8, version: 'new2', created_at: at(2) },
    ];
    // Newest 2 are new2 and new1; the young ones stay for their age, pub as the just-published one, nodate for safety.
    assert.deepEqual(names(choose(list, { keep: 2, sha: 'pub', now })), ['old1', 'old2']);
    assert.deepEqual(names(choose(list, { keep: 10, sha: 'pub', now })), []);
    assert.equal(MIN_AGE_MS, 48 * HOUR);
    // new2 listed twice (shifted pages) takes one KEEP place: pub is the fifth newest and stays.
    assert.deepEqual(names(choose([list[7], ...list], { keep: 5, sha: '', now })), ['old1', 'old2']);
    // Exactly at two days it may go.
    assert.deepEqual(names(choose([{ id: 1, version: 'x', created_at: new Date(now - MIN_AGE_MS).toISOString() }],
        { keep: 0, sha: '', now })), ['x']);
});

test('keeps exactly the newest 10 and the just-published one, over three pages, other names untouched', async () => {
    const packages = [...versions(120), ...versions(3, { name: `${PKG}-old` })];
    // Republished by hand: the version keeps its old creation time.
    const published = 'sha100';
    await withApi({ packages }, async ({ api, calls }) => {
        const { code, out } = await run(api, { SHA: published });
        assert.equal(code, 0, out);
        assert.deepEqual(calls.filter((c) => c.startsWith('GET')).map((c) => new URL(c.slice(4), 'http://x').searchParams.get('page')),
            ['1', '2', '3']);
        const expected = names(versions(110, { from: 10 })).filter((v) => v !== published).reverse();
        assert.deepEqual(deletes(calls), expected, 'oldest first, nothing else');
        assert.deepEqual(names(packages.filter((p) => p.name === PKG)).sort(), [...names(versions(10)), published].sort());
        assert.equal(packages.filter((p) => p.name !== PKG).length, 3);
        assert.match(out, /120 versions, keeping 11, deleting 109/);
        assert.doesNotMatch(out, /::warning::/);
    });
});

test('never deletes a version younger than two days, even beyond KEEP', async () => {
    // 14 versions a day apart, the newest 1 day old: KEEP decides.
    const packages = versions(14);
    await withApi({ packages }, async ({ api, calls }) => {
        const { code } = await run(api, { KEEP: '5', SHA: 'sha000' });
        assert.equal(code, 0);
        assert.deepEqual(deletes(calls), names(versions(9, { from: 5 })).reverse());
    });
    const young = Array.from({ length: 8 }, (_, i) => ({ id: 100 - i, type: 'generic', name: PKG, version: `y${i}`,
        created_at: new Date(Date.now() - (i + 1) * 5 * HOUR).toISOString() }));
    await withApi({ packages: young }, async ({ api, calls }) => {
        // All 8 are younger than two days: none goes, though KEEP is 5.
        assert.equal((await run(api, { KEEP: '5' })).code, 0);
        assert.deepEqual(deletes(calls), []);
    });
});

test('refuses KEEP below 5 or not a number, without a request', async () => {
    for (const keep of ['4', '0', '-3', 'ten', '7.5']) {
        await withApi({ packages: versions(30) }, async ({ api, calls }) => {
            const { code, out } = await run(api, { KEEP: keep });
            assert.equal(code, 0);
            assert.match(out, /::warning::prune: KEEP must be a whole number of at least 5/);
            assert.deepEqual(calls, [], keep);
        });
    }
});

test('a failing list deletes nothing and only warns', async () => {
    for (const status of [500, 401, 404]) {
        const fail = (method, url) => (method === 'GET' && url.searchParams.get('page') === '2' ? status : 0);
        await withApi({ packages: versions(80), fail }, async ({ api, calls }) => {
            const { code, out } = await run(api, { SHA: 'sha000' });
            assert.equal(code, 0);
            assert.match(out, new RegExp(`::warning::prune: listing ${PKG} failed, nothing deleted: .*HTTP ${status}`));
            assert.deepEqual(deletes(calls), []);
        });
    }
    const notJson = createServer((req, res) => res.end('<html>'));
    const port = await listen(notJson);
    try {
        const { code, out } = await run(`http://127.0.0.1:${port}/api/v1`);
        assert.equal(code, 0);
        assert.match(out, /the answer is not JSON/);
    } finally {
        notJson.closeAllConnections();
        await new Promise((resolve) => notJson.close(resolve));
    }
    // Connection refused: the stand-ins listen on 127.0.0.1 only, so a parallel run that takes the port just closed does not answer here.
    const { code, out } = await run(`http://127.0.0.2:${port}/api/v1`);
    assert.equal(code, 0);
    assert.match(out, /::warning::prune: listing .* request failed \(ECONNREFUSED\)/);
});

test('the token is scrubbed from what is printed, even inside a path', async () => {
    await withApi({ packages: versions(13) }, async ({ api, calls }) => {
        // The stand-in knows no such owner: the warning names the path, which holds the token.
        const { code, out } = await run(api, { OWNER: `x${TOKEN}` });
        assert.equal(code, 0);
        assert.ok(calls.some((c) => c.includes(TOKEN)), 'the token was in the path');
        assert.match(out, /::warning::prune: listing .*\/packages\/x\*\*\*\?.*HTTP 404/);
        assert.deepEqual(deletes(calls), []);
    });
});

test('a failing delete warns and the others go on', async () => {
    const fail = (method, url) => (method === 'DELETE' && url.pathname.endsWith('/sha012') ? 500 : 0);
    await withApi({ packages: versions(15), fail }, async ({ api, calls }) => {
        const { code, out } = await run(api);
        assert.equal(code, 0);
        assert.deepEqual(deletes(calls), ['sha014', 'sha013', 'sha012', 'sha011', 'sha010']);
        assert.match(out, /::warning::prune: DELETE .*sha012: HTTP 500/);
        assert.match(out, /deleted sha011/);
    });
});

test('slow answers: waits within the timeout, gives up after it, stops at the budget', async () => {
    await withApi({ packages: versions(12), delay: () => 300 }, async ({ api, calls }) => {
        const { code, out } = await run(api, { REQUEST_TIMEOUT: '60' });
        assert.equal(code, 0);
        assert.deepEqual(deletes(calls), ['sha011', 'sha010']);
        assert.doesNotMatch(out, /::warning::/);
    });
    await withApi({ packages: versions(12), delay: () => 1500 }, async ({ api, calls }) => {
        const { code, out } = await run(api, { REQUEST_TIMEOUT: '0.3' });
        assert.equal(code, 0);
        assert.match(out, /::warning::prune: listing .*no answer within 0.3 s/);
        assert.deepEqual(deletes(calls), []);
    });
    // The budget of 240 s, counted by a clock that each DELETE moves on by 100 s: the third is still begun, the fourth is not.
    let clock = 0;
    const delay = (method) => { if (method === 'DELETE') clock += 100_000; return 0; };
    await withApi({ packages: versions(30), delay }, async ({ api, calls }) => {
        const lines = [];
        const result = await prune({ api, owner: 'owner', pkg: PKG, token: TOKEN, budgetMs: 240_000, clock: () => clock, log: (line) => lines.push(line) });
        assert.deepEqual(deletes(calls), ['sha029', 'sha028', 'sha027']);
        assert.deepEqual(result, { deleted: ['sha029', 'sha028', 'sha027'], failed: [], listed: true });
        assert.equal(lines.at(-1), '::warning::prune: time budget used up, 17 old versions left for the next run');
    });
    // BUDGET sets it: 0.05 s are over before the first answer.
    await withApi({ packages: versions(30), delay: () => 1500 }, async ({ api, calls }) => {
        const { code, out } = await run(api, { BUDGET: '0.05' });
        assert.equal(code, 0);
        assert.deepEqual(deletes(calls), []);
        assert.match(out, /::warning::prune: listing .*(no answer within|time budget is used up)/);
    });
});

test('DRY_RUN lists and deletes nothing; missing settings only warn', async () => {
    await withApi({ packages: versions(13) }, async ({ api, calls }) => {
        const { code, out } = await run(api, { DRY_RUN: '1' });
        assert.equal(code, 0);
        assert.deepEqual(deletes(calls), []);
        assert.match(out, /would delete sha012 .*\n.*would delete sha011 .*\n.*would delete sha010/);
    });
    await withApi({ packages: versions(13) }, async ({ api, calls }) => {
        const { code, out } = await run(api, { RELEASE_TOKEN: '' });
        assert.equal(code, 0);
        assert.match(out, /::warning::prune: RELEASE_TOKEN not set; nothing deleted/);
        assert.deepEqual(calls, []);
    });
});
