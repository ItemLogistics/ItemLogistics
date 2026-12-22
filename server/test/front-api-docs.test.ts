// The page of the Public API's document (front/api-docs.ts, #65 step 12c): the recorded cases of tests/contract, with the
// module on and off, over a real connection; the files, which load nothing from elsewhere; compression, the ETag and
// what a missing file does.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { apiDocsFolder, DOCS_FILES, loadApiDocs, serveApiDocs, UI_VERSION } from '../src/front/api-docs.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { contract } from './contract-records.ts';
import { ask, hostingAnswers, serveSteps } from './front-files.ts';
import { setting, stepDb } from './step7-helpers.ts';

const FOLDER = fileURLToPath(new URL('../api-docs', import.meta.url));
const none = (): void => assert.fail('no warning expected');
const docs = await loadApiDocs(FOLDER, none);
const text = (name: string): string => Buffer.from(docs.files.get(name)!).toString('utf8');
const isDocs = (c: { target: string }): boolean => /^\/api\/docs/i.test(c.target);

test('the recorded cases of the API page: with the module on, and before the first account with the module off', async (t) => {
    const on = await serveSteps(t, [serveApiDocs(docs, dbAccess(stepDb(t, 'api')))]);
    const off = await serveSteps(t, [serveApiDocs(docs, dbAccess(stepDb(t, 'api', false)))]);
    const answers = [...await hostingAnswers(on, 'plain', isDocs), ...await hostingAnswers(off, 'setup', isDocs)];
    for (const [key, answer, wanted] of answers) await t.test(key, () => assert.deepEqual(answer, wanted));
    assert.ok(answers.length >= 45, `only ${answers.length} cases`);
});

test('the cases docs and docs-index of the area api-v1, the module on and off', async (t) => {
    const { default: cases } = await contract('cases/api-v1.mjs');
    const { caseRecord, expand, readExpected } = await contract('lib/cases.mjs');
    const { send } = await contract('lib/http.mjs');
    const file = stepDb(t, 'api');
    const port = await serveSteps(t, [serveApiDocs(docs, dbAccess(file))]);
    let compared = 0;
    for (const [area, off] of [['api-v1', false], ['modules-off-api', true]] as const) {
        setting(file, 'module.api.enabled', off ? 'false' : 'true');
        const expected = readExpected(area);
        for (const c of cases.filter((one: { name: string }) => ['docs', 'docs-index'].includes(one.name))) {
            const got = caseRecord(await send(`http://127.0.0.1:${port}`, { path: c.path }), c, {});
            for (const { key } of expand(c, off)) {
                const name = off ? Object.keys(expected).find((k) => k === key || k === `api-v1/${key}` || k === `api-v1/${key}|off:api`)! : key;
                assert.deepEqual(got, expected[name], `${area}: ${key}`);
                compared++;
            }
        }
    }
    assert.equal(compared, 56);
});

test('with the module off nothing below /api/docs answers, the document neither; other paths are left alone', async (t) => {
    const file = stepDb(t, 'api', false), step = serveApiDocs(docs, dbAccess(file));
    const closed = ['/api/docs', '/API/DOCS/', '/api/docs/index.html', '/api/docs/v1/openapi.json', '/api/%64ocs/v1/openapi.json', '/api/docs/nope', '/api/docs/a%2Fb'];
    for (const path of closed) assert.equal((await ask(step, path))?.status, 404, path);
    assert.equal((await ask(step, '/api/docs/v1/openapi.json', {}, 'POST'))?.status, 404);
    const others = ['/', '/api', '/api/', '/api/docsx', '/api/v1/consumables', '//api/docs', '/api%2Fdocs', '/docs'];
    for (const path of others) assert.equal(await ask(step, path), null, path);
    // The switch counts from the next request on
    setting(file, 'module.api.enabled', 'true');
    assert.equal((await ask(step, '/api/docs/index.html'))?.status, 200);
    for (const path of ['/api/docs/v1/openapi.json', '/api/docs/nope', '/api/docs/LICENSE', '/api/docs//index.css', '/api/docs/index.css/', '/api/docs/constructor', '/api/docs/..%2findex.css'])
        assert.equal(await ask(step, path), null, path);
});

test('the folder has the listed files and the licence, and they ask no other server', () => {
    assert.deepEqual(readdirSync(FOLDER).sort(), ['LICENSE', ...Object.keys(DOCS_FILES)].sort());
    assert.match(readFileSync(join(FOLDER, 'LICENSE'), 'utf8'), /Apache License\s+Version 2\.0/);
    const page = text('index.html'), start = text('index.js');
    const linked = [...page.matchAll(/(?:src|href)="([^"]*)"/g)].map((m) => m[1]!.replace(/^\.\//, ''));
    assert.deepEqual(linked.sort(), Object.keys(DOCS_FILES).filter((name) => name !== 'index.html').sort());
    assert.match(page, /<title>Inventory Store API<\/title>/);
    assert.match(start, /"url":"v1\/openapi\.json","name":"Inventory Store API v1"/);
    assert.match(start, /configObject\.validatorUrl = null;/, 'no badge from the validator of swagger.io');
    assert.doesNotMatch(text('swagger-ui.css') + text('index.css'), /@import|url\((?!["']?data:)/);
    assert.ok(text('swagger-ui-bundle.js').includes(UI_VERSION));
});

test('scripts and styles are compressed for who takes it, each form with its own ETag', async (t) => {
    const step = serveApiDocs(docs, dbAccess(stepDb(t, 'api')));
    const get = async (name: string, headers: Record<string, string> = {}, method = 'GET'): Promise<Response> => (await ask(step, `/api/docs/${name}`, headers, method))!;
    const plain = await get('swagger-ui.css');
    assert.equal(plain.headers.get('content-encoding'), null);
    assert.equal(await plain.text(), text('swagger-ui.css'));
    const zipped = await get('swagger-ui.css', { 'Accept-Encoding': 'deflate, GZIP;q=0.5, br' });
    assert.deepEqual([zipped.headers.get('content-encoding'), zipped.headers.get('vary')], ['gzip', 'Accept-Encoding']);
    const bytes = Buffer.from(await zipped.arrayBuffer());
    assert.equal(zipped.headers.get('content-length'), String(bytes.length));
    assert.equal(gunzipSync(bytes).toString('utf8'), text('swagger-ui.css'));
    assert.notEqual(zipped.headers.get('etag'), plain.headers.get('etag'));
    for (const not of ['br', 'gzip;q=0', 'gzip; q=0.00', 'xgzip', ''])
        assert.equal((await get('swagger-ui.css', { 'Accept-Encoding': not })).headers.get('content-encoding'), null, not);
    // The page and its start script go out as they are
    assert.equal((await get('index.html', { 'Accept-Encoding': 'gzip' })).headers.get('content-encoding'), null);

    for (const [name, accept] of [['swagger-ui.css', 'gzip'], ['swagger-ui.css', ''], ['index.html', 'gzip']] as const) {
        const etag = (await get(name, { 'Accept-Encoding': accept })).headers.get('etag')!;
        for (const method of ['GET', 'HEAD']) {
            const known = await get(name, { 'Accept-Encoding': accept, 'If-None-Match': etag }, method);
            assert.deepEqual([known.status, known.headers.get('etag'), known.body], [304, etag, null]);
        }
        assert.equal((await get(name, { 'Accept-Encoding': accept, 'If-None-Match': '"x"' })).status, 200);
    }
    const head = await get('swagger-ui.css', {}, 'HEAD');
    assert.deepEqual([head.body, head.headers.get('content-length')], [null, String(docs.files.get('swagger-ui.css')!.byteLength)]);
});

test('the folder of the package comes first; a missing file or a link is left out with a warning', async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'api-docs-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    assert.equal(apiDocsFolder(fileURLToPath(new URL('../src', import.meta.url))), FOLDER);
    mkdirSync(join(root, 'api-docs'));
    assert.equal(apiDocsFolder(root), join(root, 'api-docs'));
    writeFileSync(join(root, 'api-docs/index.html'), 'page');
    symlinkSync(join(FOLDER, 'index.css'), join(root, 'api-docs/index.css'));
    const warned: string[] = [];
    const own = await loadApiDocs(join(root, 'api-docs'), (_msg, fields) => warned.push(fields['file']!));
    assert.deepEqual([...own.files.keys()], ['index.html']);
    assert.deepEqual(warned, Object.keys(DOCS_FILES).filter((name) => name !== 'index.html'));
    assert.equal(await ask(serveApiDocs(own, dbAccess(stepDb(t, 'api'))), '/api/docs/index.css'), null);
});
