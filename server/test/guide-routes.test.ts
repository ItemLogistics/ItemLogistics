// GET /guide/index.html and /guide/* (modules/guide/routes.ts, #65 step 8f), on a started server, so the headers are
// those that go over the wire: each listed file 200 with its bytes, its type and Content-Length and no other header;
// 404 with no type and Content-Length 0 for any other name, also one put into the folder after the list was read; 400
// the same for no name; 403 without the roles header; no database needed. The lookup never touches the file system,
// whatever the path: the traversal cases go through the lookup with the raw text and through raw HTTP requests.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { serve } from '@hono/node-server';
import { createApp, KEY_HEADER, ROLES_HEADER } from '../src/app.ts';
import { copyGuide } from '../src/modules/guide/copy.ts';
import { GUIDE_FILES, guideType, loadGuide } from '../src/modules/guide/files.ts';
import { guidePath } from '../src/modules/guide/routes.ts';
import { texts } from './pages-helpers.ts';

const KEY = 'guide-test-'.padEnd(43, 'k');
const DOCS = fileURLToPath(new URL('../../docs', import.meta.url));
const dir = mkdtempSync(join(tmpdir(), 'guide-routes-'));
const folder = join(dir, 'guide');
await copyGuide(DOCS, folder);
const guide = await loadGuide(folder, () => assert.fail('a warning'));
const secret = join(dir, 'secret.css');
writeFileSync(secret, 'body { color: red } /* not part of the guide */');
// Put into the folder after the list was read: never served
symlinkSync(secret, join(folder, 'late.css'));
writeFileSync(join(folder, 'later.css'), 'body {}');

const lines: string[] = [];
const app = createApp(KEY, texts, (level, msg) => lines.push(`${level} ${msg}`), { guide });
const server = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 }) as Server;
if (!server.listening) await once(server, 'listening');
const port = (server.address() as AddressInfo).port;
test.after(() => new Promise<void>((resolve) => {
    rmSync(dir, { recursive: true, force: true });
    server.closeAllConnections();
    server.close(() => resolve());
}));

interface Answer { status: number; headers: Record<string, string>; body: Buffer }

/** One request exactly as written, over a socket: the path is never parsed or normalized on the way. */
async function raw(path: string, headers: Record<string, string> = { [ROLES_HEADER]: 'Viewer' }): Promise<Answer> {
    const socket = connect(port, '127.0.0.1');
    await once(socket, 'connect');
    const head = Object.entries({ Host: 'node', [KEY_HEADER]: KEY, Connection: 'close', ...headers }).map(([k, v]) => `${k}: ${v}\r\n`).join('');
    socket.write(`GET ${path} HTTP/1.1\r\n${head}\r\n`);
    const chunks: Buffer[] = [];
    for await (const chunk of socket) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks);
    const end = text.indexOf('\r\n\r\n');
    const [status, ...fields] = text.subarray(0, end).toString('latin1').split('\r\n');
    const parsed = Object.fromEntries(fields.map((f) => [f.slice(0, f.indexOf(':')).toLowerCase(), f.slice(f.indexOf(':') + 1).trim()]));
    return { status: Number(status!.split(' ')[1]), headers: parsed, body: text.subarray(end + 4) };
}
// The headers but those of the connection itself
const names = (a: Answer) => Object.keys(a.headers).filter((n) => !['date', 'connection', 'keep-alive'].includes(n)).sort();

test('each listed file: 200, its bytes, its type, Content-Length and nothing else', async () => {
    for (const { served } of GUIDE_FILES) {
        const a = await raw(`/guide/${served}`, { [ROLES_HEADER]: 'Staff', Range: 'bytes=0-9', 'If-Modified-Since': new Date().toUTCString() });
        const type = served === 'index.html' ? 'text/html; charset=utf-8' : guideType(served);
        assert.deepEqual([a.status, a.headers['content-type'], names(a)], [200, type, ['content-length', 'content-type']], served);
        assert.ok(a.body.equals(Buffer.from(guide.files.get(served)!)), served);
        assert.equal(Number(a.headers['content-length']), a.body.length, served);
    }
    assert.deepEqual(lines, []);
});

test('any other name: 404, no type, Content-Length 0', async () => {
    for (const path of ['nope.css', 'user-guide.html', 'fonts%252FInter-latin.woff2', 'fonts%2FInter-latin.woff2x', '%E0%A4%A',
        '.hidden', 'late.css', 'later.css', 'FAVICON.svg', 'Theme.css', 'favicon.svg/', 'fonts//Inter-OFL.txt', 'fonts/', 'index.html%00',
        '..%5Csite.css', '..%5C..%5Cinternal%5Cx', 'fonts/..%2Ffavicon.svg', 'favicon.svg%3F']) {
        const a = await raw(`/guide/${path}`);
        assert.deepEqual([a.status, names(a), a.headers['content-length'], a.body.length], [404, ['content-length'], '0', 0], path);
    }
});

test('no name: 400, empty; not signed in: 403, empty; the roles are not looked at further', async () => {
    const a = await raw('/guide/');
    assert.deepEqual([a.status, names(a), a.body.length], [400, ['content-length'], 0]);
    for (const path of ['/guide/index.html', '/guide/theme.css', '/guide/nope.css', '/guide/']) {
        const b = await raw(path, {});
        assert.deepEqual([b.status, names(b), b.body.length], [403, ['content-length'], 0], path);
    }
    assert.equal((await raw('/guide/theme.css', { [ROLES_HEADER]: '' })).status, 200);
    assert.equal((await raw('/guide/theme.css', { [ROLES_HEADER]: 'Admin' })).status, 200);
    // Without the internal key, nothing (as every route)
    assert.equal((await raw('/guide/theme.css', { [ROLES_HEADER]: 'Admin', [KEY_HEADER]: 'x' })).status, 401);
});

test('the lookup: the parts decoded once, joined, never normalized', () => {
    assert.equal(guidePath('/guide/fonts/Inter-latin.woff2'), 'fonts/Inter-latin.woff2');
    assert.equal(guidePath('/guide/fonts%252FInter-latin.woff2'), 'fonts%2FInter-latin.woff2');
    assert.equal(guidePath('/guide/a%2Fb'), 'a/b');
    assert.equal(guidePath('/guide/../site.css'), '../site.css');
    assert.equal(guidePath('/guide/%2e%2e/site.css'), '../site.css');
    assert.equal(guidePath('/guide/..%5Csite.css'), '..\\site.css');
    assert.equal(guidePath('/guide/%252E%252E/x'), '%2E%2E/x');
    assert.equal(guidePath('/guide/%E0%A4%A'), null);
    assert.equal(guidePath('/guide/'), '');
    assert.equal(guidePath('/guide'), '');
    for (const path of ['../site.css', '..\\site.css', '%2E%2E/x', 'a/b']) assert.ok(!guide.files.has(path), path);
});

test('traversal over the wire: never a listed byte under another name, the guide\'s own 404 where it is reached', async () => {
    const listed = [...guide.files.values()].map((b) => Buffer.from(b));
    for (const path of ['/guide/../site.css', '/guide/%2e%2e/site.css', '/guide/..%5Csite.css', '/guide/%2E%2E/theme.css',
        '/guide/fonts/../../site.css', '/guide/..%2F..%2Fsite.css', '/guide/%252e%252e/site.css']) {
        const a = await raw(path);
        assert.notEqual(a.status, 200, path);
        assert.ok(!listed.some((b) => a.body.length > 0 && b.includes(a.body)), path);
        // A path the URL parser left under /guide/ reached the guide's handler: its empty() with Content-Length 0
        if (a.status === 404 && !['/guide/../site.css', '/guide/%2e%2e/site.css', '/guide/%2E%2E/theme.css', '/guide/fonts/../../site.css'].includes(path))
            assert.equal(a.headers['content-length'], '0', path);
    }
    // A dot segment the URL parser removes, or an escaped letter, leaves a listed name: that file, as the .NET app gives
    // it (Kestrel removes dot segments and decodes before routing)
    assert.equal((await raw('/guide/fonts/../theme.css')).status, 200);
    assert.equal((await raw('/guide/%69ndex.html')).headers['content-type'], 'text/html; charset=utf-8');
});

test('the page route and the files need no database', async () => {
    const page = await app.request('/guide/index.html', { headers: { [KEY_HEADER]: KEY, [ROLES_HEADER]: 'Viewer' } });
    assert.equal(page.status, 200);
    assert.match(await page.text(), /<title>User Guide/);
    // Without a guide (a package without node/guide/): every path 404
    const empty = createApp(KEY, texts, () => {});
    for (const path of ['/guide/index.html', '/guide/theme.css'])
        assert.equal((await empty.request(path, { headers: { [KEY_HEADER]: KEY, [ROLES_HEADER]: 'Viewer' } })).status, 404, path);
});
