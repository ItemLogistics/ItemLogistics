// The static part of the front door records (hosting.mjs, expected/hosting.json): the file holds exactly the cases, in
// their order, and the helpers do what they say. Needs no app.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { STARTS, runsOf, selection } from './hosting.mjs';
import { readExpected } from './lib/cases.mjs';
import { runHosting, staticFiles } from './lib/hosting-run.mjs';
import { headerOf, rawRequest } from './lib/raw-http.mjs';

const recorded = readExpected('hosting');

test('expected/hosting.json: one record per line, exactly the keys of hosting.mjs in run order', () => {
    const keys = STARTS.flatMap(start => runsOf(start, [...staticFiles().keys()]).map(c => c.key));
    assert.equal(new Set(keys).size, keys.length, 'every key is used once');
    assert.deepEqual(Object.keys(recorded), keys, 'tests/contract/hosting.sh record');
    const lines = readFileSync(new URL('expected/hosting.json', import.meta.url), 'utf8').split('\n');
    assert.equal(lines.length, keys.length + 3, 'one record per line');
});

test('HOSTING_STARTS and HOSTING_SKIP choose known names only', () => {
    assert.deepEqual(selection({}).starts, STARTS);
    assert.deepEqual(selection({ HOSTING_STARTS: 'plain,https-443' }).starts, ['plain', 'https-443']);
    for (const env of [{ HOSTING_STARTS: 'proxy' }, { HOSTING_STARTS: 'plain, https-443' }, { HOSTING_SKIP: 'statics' }, { HOSTING_STARTS: 'proxy-listed', HOSTING_SKIP: 'forwarded' }])
        assert.throws(() => selection(env), JSON.stringify(env));
    // Without "static" nothing is left that a file or the page of the API answers, and all else is
    const { runs } = selection({ HOSTING_SKIP: 'static' }, [...staticFiles().keys()]);
    const left = STARTS.flatMap(runs).map(c => recorded[c.key]);
    assert.equal(left.filter(r => r.headers && ('accept-ranges' in r.headers || 'x-swagger-ui-version' in r.headers || r.headers.etag)).length, 0);
    const names = new Set(runs('plain').map(c => `${c.group}/${c.name}`));
    for (const name of ['paths/docs-openapi', 'paths/guide', 'methods/file-put', 'limits/body-largest', 'local/status']) assert.ok(names.has(name), name);
    for (const name of ['paths/docs-index', 'methods/file-head', 'methods/docs-head', 'limits/file-too-large', 'static/range']) assert.ok(!names.has(name), name);
    // Without "local" nothing is left that needs the restart or the local API itself
    const base = selection({ HOSTING_SKIP: 'static,local' }).runs('plain');
    assert.deepEqual(base.filter(c => c.target === '/api/admin/restart' || (c.target === '/api/local/status' && recorded[c.key].status !== 405)), []);
    assert.ok(base.some(c => c.key === 'plain|hosting/error|anonymous'));
});

// A server that keeps what it gets and answers with the given bytes when the request holds `until`
async function answering(until, answer, { close = false } = {}, run) {
    let got = '';
    const server = createServer(socket => {
        socket.on('error', () => {});
        socket.on('data', bytes => {
            const before = got.includes(until);
            got += bytes.toString('latin1');
            if (!before && got.includes(until)) close ? socket.end(answer) : socket.write(answer);
        });
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
        const res = await run(server.address().port);
        return { res, got };
    } finally {
        server.close();
    }
}

test('rawRequest sends the target as it is and reads each form of an answer', async () => {
    const plain = await answering('\r\n\r\n', 'HTTP/1.1 200 OK\r\nX-A: 1\r\nx-a: 2\r\nContent-Length: 2\r\n\r\nhi', {},
        port => rawRequest({ port, target: '/a/../b\\%2F\xe4', host: 'h', headers: [['X-Y', 'z']] }));
    assert.equal(plain.got, 'GET /a/../b\\%2F\xe4 HTTP/1.1\r\nHost: h\r\nX-Y: z\r\n\r\n');
    assert.deepEqual([plain.res.status, plain.res.body.toString(), plain.res.closed, headerOf(plain.res, 'x-a')], [200, 'hi', false, '1, 2']);

    const chunked = await answering('0\r\n\r\n', 'HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 201 C\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n1\r\nd\r\n0\r\n\r\n', {},
        port => rawRequest({ port, method: 'POST', host: null, body: 'xy', chunked: true }));
    assert.equal(chunked.got, 'POST / HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n2\r\nxy\r\n0\r\n\r\n');
    assert.deepEqual([chunked.res.status, chunked.res.body.toString()], [201, 'abcd']);

    const closed = await answering('\r\n\r\n', 'HTTP/1.1 400 B\r\nConnection: close\r\n\r\nrest', { close: true }, port => rawRequest({ port }));
    assert.deepEqual([closed.res.status, closed.res.body.toString(), closed.res.closed], [400, 'rest', true]);
    const none = await answering('\r\n\r\n', '', { close: true }, port => rawRequest({ port }));
    assert.deepEqual([none.res.status, none.res.closed], [null, true]);
});

test('rawRequest sends a body slowly, stops at the answer and sees the close', async () => {
    // A minute of sending, so that a pause of the computer does not make up for all of it before the answer is there
    const { res, got } = await answering('\r\n\r\nabcd', 'HTTP/1.1 408 T\r\nContent-Length: 0\r\n\r\n', { close: true },
        port => rawRequest({ port, method: 'POST', body: 'abcdefgh'.repeat(750), pace: { bytes: 2, everyMs: 20 }, closeWaitMs: 30_000 }));
    assert.equal(res.status, 408);
    assert.ok(res.closed);
    assert.ok(got.length < got.indexOf('\r\n\r\n') + 4 + 6000, 'the rest of the body is not sent');
});

test('rawRequest catches up with what it sent too late', async () => {
    const pieces = [];
    const server = createServer(socket => {
        socket.on('error', () => {});
        socket.on('data', bytes => {
            pieces.push(bytes.length);
            // Nobody gets a turn for 300 ms, once the body is on its way: by a timer it could be before the connection is there
            if (pieces.length === 3) for (const until = performance.now() + 300; performance.now() < until;);
            if (bytes.includes('z')) socket.end('HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n');
        });
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const res = await rawRequest({ port: server.address().port, method: 'POST', body: `${'x'.repeat(79)}z`, pace: { bytes: 2, everyMs: 20 } });
    server.close();
    assert.equal(res.status, 200);
    assert.ok(Math.max(...pieces.slice(1)) >= 20, `after 300 ms without a turn: ${pieces}`);
});

test('a case whose answer cannot be read leaves the others alone; an open connection is not recorded, a closed one is', async () => {
    const answers = {
        '/a': 'HTTP/1.1 200 OK\r\nConnection: keep-alive\r\nKeep-Alive: timeout=5\r\nContent-Length: 0\r\n\r\n',
        '/b': 'HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{"',
        '/c': 'HTTP/1.1 400 B\r\nConnection: close\r\nContent-Length: 0\r\n\r\n',
    };
    const server = createServer(socket => {
        socket.on('error', () => {});
        socket.on('data', bytes => socket.write(answers[bytes.toString('latin1').split(' ')[1]]));
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const cases = ['/a', '/b', '/c'].flatMap(target => [{ key: target, target, identity: 'anonymous' }, { key: `${target}-apart`, target, identity: 'anonymous', apart: true }]);
    const got = await runHosting({ port: server.address().port }, cases);
    server.close();
    for (const end of ['', '-apart']) {
        assert.deepEqual(got.get(`/a${end}`), { status: 200, headers: {}, body: '' });
        assert.ok(got.get(`/b${end}`) instanceof Error);
        assert.deepEqual(got.get(`/c${end}`), { status: 400, headers: { connection: 'close' }, body: '' });
    }
});

test('a record run in which a case fails names the case, also with the short reporter, and writes nothing', async () => {
    const file = new URL('expected/hosting.json', import.meta.url);
    const before = readFileSync(file, 'utf8');
    // Every page has a cookie, but no failed sign-in is answered with 400
    const server = createServer(socket => {
        socket.on('error', () => {});
        socket.on('data', () => socket.end('HTTP/1.1 200 OK\r\nSet-Cookie: a=b\r\nContent-Length: 0\r\n\r\n'));
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const { NODE_TEST_CONTEXT, HOSTING_STARTS, HOSTING_SKIP, ...env } = process.env;
    Object.assign(env, { BASE_URL: `http://127.0.0.1:${server.address().port}`, DATA_DIR: '/nowhere', LOG_FILE: '/dev/null', TLS_PORT: '0',
        HOSTING_START: 'proxy-not-listed', HOSTING_MODE: 'record' });
    const live = new URL('live/hosting.test.mjs', import.meta.url).pathname;
    const { code, out } = await new Promise(done => execFile(process.execPath, ['--test', '--test-reporter=dot', live], { env },
        (error, stdout, stderr) => done({ code: error?.code ?? 0, out: stdout + stderr })));
    server.close();
    assert.equal(readFileSync(file, 'utf8'), before);
    assert.equal(code, 1);
    assert.match(out, /nothing recorded, as these cases have no answer/);
    for (const { key } of runsOf('proxy-not-listed', [])) assert.ok(out.includes(`${key}: `), `${key} in: ${out}`);
});
