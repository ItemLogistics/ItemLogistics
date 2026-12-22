// The user guide (#65 step 8f), as processes: the app on a fresh database of its own, run by run.sh after the other
// files; Linux only.
//   - the guide's files as the app serves them under /guide/, compared with tests/fixtures/guide-files.json: per file
//     the status, Content-Type, the header names, the length and the SHA-256 of the bytes, and HEAD, Range and
//     If-Modified-Since. The fixture was recorded once from the .NET app, before Node served the guide; it is never
//     written again (Node would be compared with itself), a file added to the list is added to it by hand. While a
//     file's source in docs/ is as recorded, its bytes must be the recorded ones; after an edit, the current file's
//     (the page: the source without its byte order mark and its pictures from other servers).
//   - the user guide page signed in with a query at the request-line limit and a cookie that brings the request's
//     headers near the limit of all headers: the page, not 431; the same for the sign-in page and its POST (step 8h),
//     which also takes a multipart form and refuses one over 64 KB
//   - the Reports page with its module off (step 9): an empty 404 in every spelling of its address
//   - while Node cannot answer: the guide not signed in is the sign-in redirect, signed in the 503 of the sign-in check,
//     as every signed-in request
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { signIn } from '../contract/lib/identities.mjs';
import { USERS } from '../contract/lib/fixtures.mjs';

const root = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const port = process.env.PORT ?? '7155';
const base = `http://127.0.0.1:${port}`;
const FIXTURE = join(root, 'tests/fixtures/guide-files.json');
const work = mkdtempSync(join(tmpdir(), 'node-host-guide-'));

// The served paths under /guide/ and their files under docs/
const FILES = {
    'index.html': 'user-guide.html', 'theme.css': 'theme.css', 'site.css': 'site.css', 'favicon.svg': 'favicon.svg',
    'fonts/Inter-latin.woff2': 'fonts/Inter-latin.woff2', 'fonts/Inter-OFL.txt': 'fonts/Inter-OFL.txt',
    'fonts/Manrope-latin.woff2': 'fonts/Manrope-latin.woff2', 'fonts/Manrope-OFL.txt': 'fonts/Manrope-OFL.txt',
    'lib/fontawesome/css/all.min.css': 'lib/fontawesome/css/all.min.css',
    'lib/fontawesome/webfonts/fa-brands-400.woff2': 'lib/fontawesome/webfonts/fa-brands-400.woff2',
    'lib/fontawesome/webfonts/fa-regular-400.woff2': 'lib/fontawesome/webfonts/fa-regular-400.woff2',
    'lib/fontawesome/webfonts/fa-solid-900.woff2': 'lib/fontawesome/webfonts/fa-solid-900.woff2',
};
// Headers that only frame the answer
const FRAMING = new Set(['date', 'connection', 'keep-alive']);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const source = path => readFileSync(join(root, 'docs', path));

// Not spawnSync: while that blocks, this process does not see that the stopped app closed its connections, and the next
// fetch would take one of them ("other side closed")
async function app(command, env = {}, ...rest) {
    const args = [command, ...(command === 'start' ? [root, port, ...rest] : [port])];
    await new Promise((done, failed) => execFile(join(root, 'tests/e2e/app.sh'), args, { env: { ...process.env, ...env }, encoding: 'utf8' },
        (error, stdout, stderr) => (error ? failed(new Error(`app.sh ${command}: ${stdout}${stderr}`)) : done())));
}

let jar;
test.before(async () => {
    await app('start', {}, 'fresh');
    const first = spawnSync(process.execPath, [join(root, 'tests/contract/first-admin.mjs')], { env: { ...process.env, BASE_URL: base }, encoding: 'utf8' });
    assert.equal(first.status, 0, first.stdout + first.stderr);
    jar = await signIn(base, USERS.admin.username);
});
test.after(async () => {
    await app('stop');
    rmSync(work, { recursive: true, force: true });
});

// One request through node:http, exactly the headers given; the answer's status, headers and bytes
function get(path, { method = 'GET', headers = {}, body } = {}) {
    return new Promise((resolve, reject) => {
        const req = request(base + path, { method, headers: { 'Accept-Language': 'en', ...headers } }, res => {
            const chunks = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
        });
        req.on('error', reject);
        req.end(body);
    });
}
const signedIn = () => ({ Cookie: jar.header });
const answer = res => ({
    status: res.status, type: res.headers['content-type'] ?? null,
    names: Object.keys(res.headers).filter(n => !FRAMING.has(n)).sort(),
});

async function served() {
    const files = {};
    for (const path of Object.keys(FILES)) {
        const res = await get(`/guide/${path}`, { headers: signedIn() });
        files[path] = { ...answer(res), length: res.body.length, sha256: sha256(res.body), body: res.body };
    }
    const head = {};
    for (const path of ['index.html', 'favicon.svg'])
        for (const [who, headers] of [['signed-in', signedIn()], ['anonymous', {}]]) {
            const res = await get(`/guide/${path}`, { method: 'HEAD', headers });
            head[`${path}|${who}`] = { status: res.status, type: res.headers['content-type'] ?? null };
        }
    const font = '/guide/fonts/Inter-latin.woff2';
    const ranged = await get(font, { headers: { ...signedIn(), Range: 'bytes=0-9' } });
    const since = await get(font, { headers: { ...signedIn(), 'If-Modified-Since': new Date().toUTCString() } });
    return {
        files, head,
        range: { status: ranged.status, length: ranged.body.length },
        ifModifiedSince: { status: since.status, length: since.body.length },
    };
}

// The page after an edit of docs/user-guide.html: no byte order mark, no picture from another server, and every byte
// of the source kept except the whole <img ...> tags of such pictures (guide-filter.test.ts checks the filter's rule)
function filtered(text, page) {
    assert.ok(!page.startsWith('\ufeff'), 'index.html: no byte order mark');
    assert.doesNotMatch(page, /<img\b[^>]*\bsrc="https?:/, 'index.html: a picture from another server');
    const kept = text.replace(/^\ufeff/, '').split(/<img\b[^>]*\bsrc="https?:[^>]*>/);
    let at = 0;
    for (const part of kept) {
        assert.equal(page.indexOf(part, at), at, `index.html: the source is not kept at ${at}`);
        at += part.length;
    }
    assert.equal(at, page.length, 'index.html: more than the source');
}

test('the guide\'s files, HEAD, Range and If-Modified-Since as recorded (tests/fixtures/guide-files.json)', async () => {
    const got = await served();
    const fixture = JSON.parse(readFileSync(FIXTURE, 'utf8'));
    assert.deepEqual(Object.keys(fixture.files).sort(), Object.keys(FILES).sort(), 'the list of files');
    for (const [path, want] of Object.entries(fixture.files)) {
        const { body, ...have } = got.files[path];
        assert.deepEqual([have.status, have.type, have.names], [want.status, want.type, want.names], path);
        const now = source(FILES[path]);
        // The bytes as recorded while the source is; after an edit of a guide file, its current source
        if (sha256(now) === fixture.sources[path])
            assert.deepEqual([have.length, have.sha256], [want.length, want.sha256], `${path}: the bytes`);
        else if (path === 'index.html') filtered(now.toString('utf8'), body.toString('utf8'));
        else assert.ok(body.equals(now), `${path}: the bytes of docs/${FILES[path]}`);
    }
    assert.deepEqual(got.head, fixture.head, 'HEAD');
    assert.deepEqual(got.range, fixture.range, 'Range');
    assert.deepEqual(got.ifModifiedSince, fixture.ifModifiedSince, 'If-Modified-Since');
});

// Kestrel takes a request line of 8 KB and 32 KB of headers; the app adds the page's shell context to what it sends Node
test('the user guide page with a query at the request-line limit and a cookie near the header limit: the page', async () => {
    const line = path => `GET ${path} HTTP/1.1\r\n`.length;
    // %25 is "%", which the language links write as %2525: the longest shell context per character of the address
    let path = '/UserGuide?q=';
    while (line(`${path}%25`) <= 8_192) path += '%25';
    const cookie = `${jar.header}; pad=${'p'.repeat(31_000)}`;
    const res = await get(path, { headers: { Cookie: cookie, 'Accept-Language': 'de' } });
    assert.equal(res.status, 200, `${line(path)} bytes of request line`);
    assert.match(res.body.toString('utf8'), /<iframe class="user-guide-frame"/);
    assert.equal((await get(`${path}%25%25`, { headers: { Cookie: jar.header } })).status, 414, 'beyond the limit, Kestrel refuses it');
});

// The Reports page is Node's since step 9, and so are its files: the one route of the page takes ?handler= along
test('the Reports page with a query at the request-line limit and a cookie near the header limit: the page, and its file through the app', async () => {
    const line = path => `GET ${path} HTTP/1.1\r\n`.length;
    let path = '/Reports?tab=jobs&item=';
    while (line(`${path}%25`) <= 8_192) path += '%25';
    const res = await get(path, { headers: { Cookie: `${jar.header}; pad=${'p'.repeat(31_000)}`, 'Accept-Language': 'de' } });
    assert.equal(res.status, 200, `${line(path)} bytes of request line`);
    const page = res.body.toString('utf8');
    assert.match(page, /^<!DOCTYPE html>\n<html lang="de">[\s\S]*<\/main>[\s\S]*\/js\/reports\.js\?v=[\s\S]*<\/html>/);
    assert.equal((await get(`${path}%25%25`, { headers: { Cookie: jar.header } })).status, 414, 'beyond the limit, Kestrel refuses it');

    const day = new Date().toISOString().slice(0, 10);
    const file = await get('/Reports?handler=exportcsv', { headers: signedIn() });
    assert.equal(`${file.status} ${file.headers['content-type']} ${file.body.subarray(0, 3).toString('hex')}`, '200 text/csv efbbbf');
    const name = `inventory-${file.headers['content-disposition'].match(/\d{4}-\d\d-\d\d/)[0]}.csv`;
    assert.ok(name >= `inventory-${day}.csv`, name);
    assert.equal(file.headers['content-disposition'], `attachment; filename=${name}; filename*=UTF-8''${name}`);
    assert.match(file.body.toString('utf8', 3), /^Type,Name,Quantity,MinimumQuantity,SKU,/);
    for (const target of ['/Reports?tab=activity', '/Reports/Index?handler=ExportCsv']) {
        const head = await get(target, { method: 'HEAD', headers: signedIn() });
        assert.equal(`${head.status} ${head.body.length}`, '200 0', target);
    }
});

test('the Reports page with its module off: signed in an empty 404 in every spelling, for its files and HEAD too; not signed in the sign-in redirect', async () => {
    const db = new DatabaseSync(join(root, 'tests/e2e/.data', port, 'inventory-dev.db'), { timeout: 5000 });
    const ask = async (target, method) => {
        const res = await get(target, { method, headers: signedIn() });
        return `${res.status} ${res.headers['content-type'] ?? ''} ${res.body.length}`;
    };
    const targets = ['/Reports', '/Reports/Index', '/REPORTS/INDEX', '/reports/', '/Reports?tab=activity', '/Reports?handler=ExportCsv', '/reports/index?handler=exportlostcsv'];
    try {
        db.prepare("INSERT INTO AppSettings (Key, Value, UpdatedAt) VALUES ('module.reports.enabled', 'false', '2026-01-01 00:00:00')").run();
        for (const target of targets)
            for (const method of ['GET', 'HEAD']) assert.equal(await ask(target, method), '404  0', `${method} ${target}`);
        assert.equal((await get('/Reports')).headers.location, `${base}/Auth/Login?ReturnUrl=%2FReports`);
        assert.equal((await get('/api/clients/1/history.csv', { headers: signedIn() })).status, 200, 'the history of a client stays');
    } finally {
        db.prepare("DELETE FROM AppSettings WHERE Key = 'module.reports.enabled'").run();
        db.close();
    }
    for (const target of targets) assert.match(await ask(target, 'GET'), /^200 text\/(?:html|csv)/, target);
});

// The sign-in page is Node's since step 8h: its GET and its POST carry the shell context with the same address
test('the sign-in page and its POST with a ReturnUrl at the request-line limit and a cookie near the header limit', async () => {
    const line = (method, path) => `${method} ${path} HTTP/1.1\r\n`.length;
    const longest = method => {
        let path = '/Auth/Login?ReturnUrl=';
        while (line(method, `${path}%25`) <= 8_192) path += '%25';
        return path;
    };
    const pad = `pad=${'p'.repeat(31_000)}`;
    const page = await get(longest('GET'), { headers: { Cookie: pad } });
    assert.equal(page.status, 200);
    const html = page.body.toString('utf8');
    assert.match(html, /<form id="login-form" autocomplete="on">/);
    const csrf = page.headers['set-cookie'].find(c => c.startsWith('inv_csrf=')).split(';')[0];
    const token = html.match(/id="af-token" name="__RequestVerificationToken" value="([^"]+)"/)[1];
    const body = new URLSearchParams({ username: 'nobody-long-headers', password: 'x', __RequestVerificationToken: token }).toString();
    const res = await get(longest('POST'), { method: 'POST', body, headers: { Cookie: `${csrf}; ${pad}`,
        'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) } });
    assert.equal(`${res.status} ${res.body}`, '400 Invalid username or password.');
    // A multipart form, read by .NET for its token and by Node for the fields; a form over 64 KB is not read (413)
    const parts = new FormData();
    for (const [name, value] of [['username', 'nobody-multipart'], ['password', 'x'], ['__RequestVerificationToken', token]]) parts.append(name, value);
    const multipart = new Response(parts);
    const sent = Buffer.from(await multipart.arrayBuffer());
    const viaParts = await get('/Auth/Login', { method: 'POST', body: sent, headers: { Cookie: csrf,
        'Content-Type': multipart.headers.get('content-type'), 'Content-Length': sent.length } });
    assert.equal(`${viaParts.status} ${viaParts.body}`, '400 Invalid username or password.');
    const big = `username=nobody-big&password=x&pad=${'p'.repeat(70_000)}`;
    for (const framing of [{ 'Content-Length': big.length }, { 'Transfer-Encoding': 'chunked' }]) {
        const over = await get('/Auth/Login', { method: 'POST', body: big, headers: { Cookie: csrf, RequestVerificationToken: token,
            'Content-Type': 'application/x-www-form-urlencoded', ...framing } });
        assert.equal(`${over.status} ${over.body}`, '413 ', JSON.stringify(Object.keys(framing)));
    }
});

test('while Node cannot answer: the guide and the Reports page signed in are the sign-in check\'s 503, not signed in the sign-in redirect', async () => {
    const gone = join(work, 'gone-node.sh');
    writeFileSync(gone, `#!/bin/sh\n[ "$3" = migrate ] && exec "${process.env.ITEMLOGISTICS_NODE_EXE}" "$@"\nexit 127\n`, { mode: 0o755 });
    await app('stop');
    await app('start', { ITEMLOGISTICS_NODE_EXE: gone, APP_HEALTH: '/health' });
    for (const path of ['/guide/index.html', '/guide/theme.css', '/Reports?tab=activity', '/Reports?handler=ExportCsv']) {
        const anonymous = await get(path);
        assert.equal(`${anonymous.status} ${anonymous.headers.location}`, `302 http://127.0.0.1:${port}/Auth/Login?ReturnUrl=${encodeURIComponent(path)}`, path);
        const signed = await get(path, { headers: signedIn() });
        assert.equal(`${signed.status} ${signed.body}`, '503 Signing in is not possible just now. Try again in a minute.', path);
    }
    await app('stop');
});
