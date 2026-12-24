// The static files of the front (front/static.ts, #65 step 12c): every recorded case (tests/contract/expected/hosting.json)
// over a real connection, every file under the web root with a known type, and what the records do not have: a changed
// file in Development, links and hidden files, more forms of a range and of the conditions.
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadStaticFiles, namesEtag, serveStatic, STATIC_TYPES } from '../src/front/static.ts';
import { ask, hostingAnswers, serveSteps } from './front-files.ts';
import { MODULE_SCRIPTS, webPath } from './pages-helpers.ts';

const WEBROOT = fileURLToPath(new URL('../wwwroot', import.meta.url));
const none = (): void => assert.fail('no warning expected');
const files = loadStaticFiles(WEBROOT, none);
const API_PAGE = '/api/docs';

const onDisk = readdirSync(WEBROOT, { recursive: true, withFileTypes: true }).filter((f) => f.isFile())
    .map((f) => relative(WEBROOT, join(f.parentPath, f.name))).concat([...MODULE_SCRIPTS.keys()]).sort();

test('every file under the web root and every script of a module has a known type and is served; only a licence is not', () => {
    const unknown = onDisk.filter((name) => STATIC_TYPES[extname(name)] === undefined);
    assert.deepEqual(unknown.filter((name) => !name.endsWith('/LICENSE') && !/^fonts\/\w+-OFL\.txt$/.test(name)), [], 'a new kind of file needs its type in front/static.ts');
    assert.deepEqual(files.names, onDisk.filter((name) => !unknown.includes(name)));
    assert.ok(files.names.includes('sw.js') && files.bytes > 1_000_000);
    assert.deepEqual(Object.keys(STATIC_TYPES).filter((type) => !files.names.some((name) => name.endsWith(type))), [], 'a type no file has');
    for (const name of files.names) assert.deepEqual(Buffer.from(files.get(name)!.bytes), readFileSync(webPath(name)), name);
});

test('the recorded cases of the static files', async (t) => {
    const port = await serveSteps(t, [serveStatic(files)]);
    // %00 is refused with the request line, before any step
    const answers = [
        ...await hostingAnswers(port, 'plain', (c) => !c.target.toLowerCase().startsWith(API_PAGE) && c.name !== 'path-escaped-zero'),
        ...await hostingAnswers(port, 'setup', (c) => !c.target.startsWith(API_PAGE)),
    ];
    for (const [key, answer, wanted] of answers) await t.test(key, () => assert.deepEqual(answer, wanted));
    assert.ok(answers.length > 75, `only ${answers.length} cases`);
});

function folder(t: { after(fn: () => void): void }, content: Record<string, string>): string {
    const dir = mkdtempSync(join(tmpdir(), 'front-static-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    for (const [name, text] of Object.entries(content)) {
        mkdirSync(join(dir, name, '..'), { recursive: true });
        writeFileSync(join(dir, name), text);
    }
    return dir;
}

test('links, hidden files and unknown types have no address, and no path reaches a file that is not in the list', async (t) => {
    const dir = folder(t, { 'web/a.css': 'a', 'web/.hidden.js': 'b', 'web/.git/c.js': 'c', 'web/d.txt': 'd', 'web/e.css.map': 'e', 'web/50% off.png': 'f', 'secret.js': 's', 'outside/deep/s.js': 's' });
    symlinkSync(join(dir, 'secret.js'), join(dir, 'web', 'link.js'));
    symlinkSync(join(dir, 'outside'), join(dir, 'web', 'linked'));
    const own = loadStaticFiles(join(dir, 'web'), none);
    assert.deepEqual(own.names, ['50% off.png', 'a.css']);
    const step = serveStatic(own);
    for (const path of ['/link.js', '/linked/deep/s.js', '/.hidden.js', '/.git/c.js', '/d.txt', '/../secret.js', '/..%2fsecret.js', '/%2e%2e%2fsecret.js', '/..%5Csecret.js', '/', '//',
        '/a.css/', '/A.css', '/a.css%00', '/%', '/constructor', '/__proto__'])
        assert.equal(await ask(step, path), null, path);
    assert.equal(await (await ask(step, '/50%25%20off.png'))!.text(), 'f');
    assert.equal(await (await ask(step, '//a.css'))!.text(), 'a');
    for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) assert.equal(await ask(step, '/a.css', {}, method), null, method);
});

test('without the web root there is one warning and no file', async () => {
    const warnings: string[] = [];
    const own = loadStaticFiles('/nonexistent/wwwroot', (msg, fields) => warnings.push(`${msg} ${fields['folder']}`));
    assert.deepEqual([own.names, own.bytes, warnings.length], [[], 0, 1]);
    assert.equal(await ask(serveStatic(own), '/css/site.css'), null);
});

test('a file or folder that cannot be read is left out with a warning of its own, and the rest is served', { skip: process.getuid?.() === 0 && 'root reads every file' }, (t) => {
    const dir = folder(t, { 'a.js': 'a', 'b.js': 'b', 'c/d.js': 'd', 'e/f.js': 'f', 'z.js': 'z' });
    chmodSync(join(dir, 'b.js'), 0);
    chmodSync(join(dir, 'c'), 0);
    const warned: string[] = [];
    const own = loadStaticFiles(dir, (_msg, fields) => warned.push(fields['file']!));
    chmodSync(join(dir, 'c'), 0o700);
    assert.deepEqual([own.names, warned.sort()], [['a.js', 'e/f.js', 'z.js'], ['b.js', 'c']]);
});

test('a changed file shows at once only in Development, a deleted one is gone there and may come back', async (t) => {
    const dir = folder(t, { 'js/site.js': 'one' }), file = join(dir, 'js/site.js');
    utimesSync(file, 1000.5, 1000.5);
    const installed = serveStatic(loadStaticFiles(dir, none)), development = serveStatic(loadStaticFiles(dir, none, true));
    const text = async (step: typeof installed): Promise<string | undefined> => (await ask(step, '/js/site.js'))?.text();
    const first = (await ask(development, '/js/site.js'))!;
    assert.equal(first.headers.get('last-modified'), 'Thu, 01 Jan 1970 00:16:40 GMT');
    writeFileSync(file, 'two');
    utimesSync(file, 2000, 2000);
    assert.deepEqual([await text(installed), await text(development)], ['one', 'two']);
    assert.notEqual((await ask(development, '/js/site.js'))!.headers.get('etag'), first.headers.get('etag'));
    rmSync(file);
    assert.deepEqual([await text(installed), await text(development)], ['one', undefined]);
    writeFileSync(file, 'three');
    assert.equal(await text(development), 'three');
});

test('the ETag comes from the content alone', (t) => {
    const dir = folder(t, { 'a.js': 'same', 'b.js': 'same', 'c.js': 'other' });
    utimesSync(join(dir, 'a.js'), 1, 1);
    const own = loadStaticFiles(dir, none);
    assert.match(own.get('a.js')!.etag, /^"[0-9a-f]{16}"$/);
    assert.equal(own.get('a.js')!.etag, own.get('b.js')!.etag);
    assert.notEqual(own.get('a.js')!.etag, own.get('c.js')!.etag);
});

test('forms of a range: spaces and any case count, and what is no single range gives the whole file', async (t) => {
    const step = serveStatic(loadStaticFiles(folder(t, { 'n.js': '0123456789', 'empty.js': '' }), none));
    const asked = async (range: string, more: Record<string, string> = {}, path = '/n.js'): Promise<string> => {
        const answer = (await ask(step, path, { Range: range, ...more }))!;
        assert.equal(answer.headers.get('cache-control'), null);
        const body = await answer.text();
        assert.equal(answer.headers.get('content-length'), String(body.length));
        return `${answer.status} ${answer.headers.get('content-range') ?? '-'} ${body}`;
    };
    for (const range of ['bytes=2-4', 'Bytes=2-4', 'bytes= 2-4', 'bytes=2 - 4']) assert.equal(await asked(range), '206 bytes 2-4/10 234', range);
    for (const range of ['bytes=2-4,', ',bytes=2-4', 'bytes=2-4;', 'bytes=-', 'bytes 2-4', 'bytes=+2-4', 'bytes=2-4,6-7', 'bytes=99999999999999999999-', '=2-4'])
        assert.equal(await asked(range), '200 - 0123456789', range);
    assert.equal(await asked('bytes=9-'), '206 bytes 9-9/10 9');
    assert.equal(await asked('bytes=10-'), '416 bytes */10 ');
    for (const range of ['bytes=0-', 'bytes=-5']) assert.equal(await asked(range, {}, '/empty.js'), '416 bytes */0 ', range);
    // A date that is not before the file's own still fits
    assert.equal(await asked('bytes=2-4', { 'If-Range': 'Fri, 01 Jan 2100 00:00:00 GMT' }), '206 bytes 2-4/10 234');
    // A part of a file the client has another version of would not fit: the whole file
    for (const other of ['"x"', 'W/"x"', 'yesterday', 'Thu, 01 Jan 2015 00:00:00 GMT']) assert.equal(await asked('bytes=2-4', { 'If-Range': other }), '200 - 0123456789', other);
});

test('several conditions at once, and the lists of ETags', async (t) => {
    const dir = folder(t, { 'a.js': 'a' });
    utimesSync(join(dir, 'a.js'), 1_000_000_000, 1_000_000_000); // Sun, 09 Sep 2001 01:46:40 GMT
    const own = loadStaticFiles(dir, none), { etag } = own.get('a.js')!, step = serveStatic(own);
    const status = async (headers: Record<string, string>): Promise<number> => (await ask(step, '/a.js', headers))!.status;
    const same = 'Sun, 09 Sep 2001 01:46:40 GMT', before = 'Sun, 09 Sep 2001 01:46:39 GMT', after = 'Sun, 09 Sep 2001 01:46:41 GMT';
    assert.equal(await status({ 'If-None-Match': etag, 'If-Modified-Since': same }), 304);
    // What a browser sends when it asks again. The ETag decides alone: a release gives a file with the same content a new
    // time, and after a way back an older file has another content
    assert.equal(await status({ 'If-None-Match': etag, 'If-Modified-Since': before }), 304);
    for (const date of [same, after]) assert.equal(await status({ 'If-None-Match': '"x"', 'If-Modified-Since': date }), 200, date);
    assert.equal(await status({ 'If-None-Match': etag, 'If-Match': '"x"' }), 412);
    assert.equal(await status({ 'If-None-Match': etag, 'If-Unmodified-Since': before }), 412);
    // If-Match and If-Unmodified-Since ask for the file, also when the client has it already
    for (const has of [{ 'If-None-Match': etag }, { 'If-Modified-Since': same }] as Record<string, string>[]) {
        assert.equal(await status({ ...has, 'If-Match': etag }), 200);
        for (const date of [same, after]) assert.equal(await status({ ...has, 'If-Unmodified-Since': date }), 200, date);
    }
    assert.equal(await status({ 'If-Match': etag, 'If-None-Match': '"x"' }), 200);
    for (const date of [same, after]) assert.equal(await status({ 'If-Modified-Since': date }), 304, date);
    assert.equal(await status({ 'If-Modified-Since': before }), 200);
    assert.equal(await status({ 'If-Match': 'rubbish' }), 200);
    assert.deepEqual(['"a", "b"', '"b"', 'W/"b"', '*', ' * ', 'b', '"a" "bb"', ''].map((list) => namesEtag(list, '"b"')), [true, true, false, true, true, false, false, false]);
});
