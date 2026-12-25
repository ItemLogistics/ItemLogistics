// What the largest allowed request brings a page, on the fresh app of run-fresh.sh:
//   - the user guide page signed in with a query at the request-line limit and a cookie that brings the request's
//     headers near the limit of all headers: the page, not 431; the same for the Reports page, one of its files, the
//     sign-in page and its POST (step 8h), which also takes a multipart form and refuses one over 64 KB
//   - the Reports page with its module off (step 9): an empty 404 in every spelling of its address
import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { USERS } from '../lib/fixtures.mjs';
import { signIn } from '../lib/identities.mjs';

const { BASE_URL: base, DATA_DIR: data } = process.env;

let jar;
test.before(async () => { jar = await signIn(base, USERS.admin.username); });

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

// The app takes a request line of 8 KB and 32 KB of headers (the limits themselves: lib/hosting-limit-cases.mjs)
test('the user guide page with a query at the request-line limit and a cookie near the header limit: the page', async () => {
    const line = path => `GET ${path} HTTP/1.1\r\n`.length;
    // %25 is "%", which the language links write as %2525: the longest shell context per character of the address
    let path = '/UserGuide?q=';
    while (line(`${path}%25`) <= 8_192) path += '%25';
    const cookie = `${jar.header}; pad=${'p'.repeat(31_000)}`;
    const res = await get(path, { headers: { Cookie: cookie, 'Accept-Language': 'de' } });
    assert.equal(res.status, 200, `${line(path)} bytes of request line`);
    assert.match(res.body.toString('utf8'), /<article id="guide-text"[^>]* lang="de"/);
    assert.equal((await get(`${path}%25%25`, { headers: { Cookie: jar.header } })).status, 414, 'beyond the limit');
});

// Its files have the address of the page, with ?handler=
test('the Reports page with a query at the request-line limit and a cookie near the header limit: the page, and its file', async () => {
    const line = path => `GET ${path} HTTP/1.1\r\n`.length;
    let path = '/Reports?tab=jobs&item=';
    while (line(`${path}%25`) <= 8_192) path += '%25';
    const res = await get(path, { headers: { Cookie: `${jar.header}; pad=${'p'.repeat(31_000)}`, 'Accept-Language': 'de' } });
    assert.equal(res.status, 200, `${line(path)} bytes of request line`);
    const page = res.body.toString('utf8');
    assert.match(page, /^<!DOCTYPE html>\n<html lang="de">[\s\S]*<\/main>[\s\S]*\/js\/reports\.js\?v=[\s\S]*<\/html>/);
    assert.equal((await get(`${path}%25%25`, { headers: { Cookie: jar.header } })).status, 414, 'beyond the limit');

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
    const db = new DatabaseSync(join(data, 'inventory-dev.db'), { timeout: 5000 });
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
    assert.match(html, /<form id="login-form" method="post" autocomplete="on">/);
    const csrf = page.headers['set-cookie'].find(c => c.startsWith('inv_csrf=')).split(';')[0];
    const token = html.match(/id="af-token" name="__RequestVerificationToken" value="([^"]+)"/)[1];
    const body = new URLSearchParams({ username: 'nobody-long-headers', password: 'x', __RequestVerificationToken: token }).toString();
    const res = await get(longest('POST'), { method: 'POST', body, headers: { Cookie: `${csrf}; ${pad}`,
        'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) } });
    assert.equal(`${res.status} ${res.body}`, '400 Invalid username or password.');
    // A multipart form with its token and fields; a form over 64 KB is not read (413)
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
