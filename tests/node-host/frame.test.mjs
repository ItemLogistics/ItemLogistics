// The frame of the last Razor page, the error page, comes from Node (#65 step 8d: Pages/Shared/_Layout.cshtml asks NodeShell,
// which posts to /internal/layout, 3 s at most). Run by run.sh beside host.test.mjs, on a fresh database of its own; Linux only.
// Node runs under hang-node.sh, which takes POST /internal/layout and never answers it while the file HANG_LAYOUT names
// exists, and answers everything else, the sign-in check included. The error page then shows a small frame of its own, so
// an error is always shown, and one line in the log says why; once Node answers again, it has its frame again. The same
// holds when Node answers the frame with another status, an answer of another shape or a connection that breaks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { signIn } from '../contract/lib/identities.mjs';
import { USERS } from '../contract/lib/fixtures.mjs';

const root = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const port = process.env.PORT ?? '7155';
const base = `http://127.0.0.1:${port}`;
const work = mkdtempSync(join(tmpdir(), 'node-host-frame-'));

function app(command, env = {}, ...rest) {
    const run = spawnSync(join(root, 'tests/e2e/app.sh'), [command, ...(command === 'start' ? [root, port, ...rest] : [port])],
        { env: { ...process.env, ...env }, encoding: 'utf8' });
    assert.equal(run.status, 0, `app.sh ${command}: ${run.stdout}${run.stderr}`);
}
test.after(() => {
    app('stop');
    rmSync(work, { recursive: true, force: true });
});

// The answer and how long it took, in s
async function timed(path, headers) {
    const started = Date.now();
    const res = await fetch(base + path, { headers, redirect: 'manual' });
    return { status: res.status, headers: res.headers, text: await res.text(), seconds: (Date.now() - started) / 1000 };
}

// The app's log has the line within 2 s (the console logger writes on a thread of its own)
async function logged(line, message) {
    const read = () => readFileSync(join(root, 'tests/e2e/.data', `log-${port}`), 'utf8');
    for (let i = 0; i < 20 && !line.test(read()); i++) await new Promise(r => setTimeout(r, 100));
    assert.match(read(), line, message);
}
const OWN = new RegExp('^<!DOCTYPE html>\\n<html lang="en">\\n<head><meta charset="utf-8" /><title>Error - Inventory Store</title>'
    + '<link rel="stylesheet" href="/lib/bootstrap/css/bootstrap.min.css" /></head>\\n<body><main class="container-fluid">');

test('a frame Node does not give: the error page shows its own frame after the 3 s wait', async () => {
    const flag = join(work, 'hang-layout');
    app('start', { REAL_NODE: process.env.ITEMLOGISTICS_NODE_EXE, ITEMLOGISTICS_NODE_EXE: join(root, 'tests/node-host/hang-node.sh'),
        HANG_LAYOUT: flag }, 'fresh');
    const first = spawnSync(process.execPath, [join(root, 'tests/contract/first-admin.mjs')], { env: { ...process.env, BASE_URL: base }, encoding: 'utf8' });
    assert.equal(first.status, 0, first.stdout + first.stderr);
    const jar = await signIn(base, USERS.admin.username);
    const admin = { Cookie: jar.header, 'Accept-Language': 'en' };

    // With Node's frame: the sign-in's token in it, never cached, framed by the site only
    const framed = await timed('/Error', admin);
    assert.equal(framed.status, 200);
    assert.match(framed.text, /^<!DOCTYPE html>\n<html lang="en">[\s\S]*<input type="hidden" id="af-token" value="[\w-]{86}">/);
    assert.deepEqual(['cache-control', 'pragma', 'x-frame-options'].map(h => framed.headers.get(h)), ['no-cache, no-store', 'no-cache', 'SAMEORIGIN']);
    // The 3 s wait starts once the page's body is written, so the bound is 3 s plus what the framed page takes plus 1 s
    const page = (await timed('/Error', admin)).seconds;

    writeFileSync(flag, '');
    const error = await timed('/Error', admin);
    assert.equal(error.status, 200);
    assert.ok(error.seconds >= 2.5 && error.seconds < 4 + page, `/Error answered after ${error.seconds} s, with its frame after ${page} s`);
    assert.match(error.text, OWN);
    assert.match(error.text, /Something went wrong[\s\S]*Request ID: <code>[^<]+<\/code>[\s\S]*<\/main><\/body>\n<\/html>\n$/);
    assert.doesNotMatch(error.text, /<script|af-token/, 'no scripts, no token');
    // One warning line says why, with nothing of the request in it
    await logged(/warn: InventoryStore\.App\.Node\.NodeShell\[0\]\n\s+The page frame from Node failed: no answer within 3 s\n/);

    // Node answers, but not with a frame: its own frame at once, and the reason in the line
    for (const [fail, reason] of [['500', 'status 500'], ['shape', 'an answer of another shape'], ['break', 'HttpIOException']]) {
        writeFileSync(flag, fail);
        const res = await timed('/Error', admin);
        assert.match(res.text, OWN, fail);
        assert.ok(res.seconds < 1 + page, `${fail}: answered after ${res.seconds} s, with its frame after ${page} s`);
        await logged(new RegExp(`\\n\\s+The page frame from Node failed: ${reason}\\n`), fail);
    }

    rmSync(flag);
    const back = await timed('/Error', admin);
    assert.equal(back.status, 200);
    assert.match(back.text, /id="af-token"/, 'the frame again once Node answers');
    app('stop');
});
