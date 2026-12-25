// An update from the browser (#103, src/modules/updates/): who may send one and from where, what is refused and with which words, and
// that the request is written last, only for files that are there and right. What happens by itself is in updates-state.test.ts.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs, { existsSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { connect } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { take, busyWith } from '../src/hosting/busy.ts';
import { ROUTES } from '../src/routes/table.ts';
import { run } from '../src/update/cli.ts';
import { takeRequest } from '../src/update/inbox.ts';
import { WEB_PATH_UNIT, WEB_UNIT } from '../src/update/paths.ts';
import { parseRequest } from '../src/update/web-files.ts';
import { raw } from './front-helpers.ts';
import { until } from './notify-helpers.ts';
import { ALEX, holdLock } from './signin-helpers.ts';
import { rows, setting, sql } from './step7-helpers.ts';
import { changed, newKey, signed, trust } from './update-helpers.ts';
import { fakeService, NEW, NEWER, OLD, writeSignedPackage } from './update-root.ts';
import { behindFront, KEY, updateServer, type Status } from './updates-helpers.ts';
import { repositoryTexts } from './texts-helpers.ts';

const UNDER_WAY = 'Another update or restore is under way. Try again when it is done.';
const GONE = 'This upload is no longer there. Choose the files again.';
const NOT_OURS = 'The package does not belong to this signature file.';
const NO_SIGNATURE = 'This is not a signature file of an ItemLogistics release (.sig.json).';
const ID = '0123456789abcdef'.repeat(2);
const POSTS = ['signature', `package/${ID}`, `${ID}/install`, `${ID}/discard`];

/** A body that a test sends piece by piece. */
function pieces() {
    let to!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (controller) => void (to = controller) });
    return { body, send: (piece: Uint8Array): void => to.enqueue(piece), end: (): void => to.close(), fail: (error: Error): void => to.error(error) };
}

test('from the two files to the request: the answers, the files, the request last, and the entry in the audit history', async (t) => {
    const s = updateServer(t), sig = readFileSync(s.good.sigPath), bytes = readFileSync(s.good.path);
    const first = await s.ask('signature', { body: sig });
    assert.deepEqual([first.status, first.headers.get('cache-control')], [200, 'no-store']);
    const { id, ...told } = await first.json() as { id: string };
    assert.match(id, /^[0-9a-f]{32}$/);
    assert.deepEqual(told, { from: OLD, to: NEW, size: bytes.length, notes: 'Test update.' });
    assert.deepEqual(s.inbox(), [`${id}.sig.json`]);
    assert.deepEqual([s.read(`${id}.sig.json`), s.mode(`${id}.sig.json`)], [sig.toString(), 0o600]);
    assert.deepEqual(await s.says(s.ask(`${id}/install`)), [409, GONE], 'not before the package is there');

    const second = await s.ask(`package/${id}`, { body: bytes });
    assert.deepEqual([second.status, await second.json()], [200, { ready: true }]);
    assert.deepEqual(s.inbox(), [`${id}.sig.json`, `${id}.tar.gz`]);
    assert.deepEqual([readFileSync(s.inInbox(`${id}.tar.gz`)).equals(bytes), s.mode(`${id}.tar.gz`)], [true, 0o600]);
    const shown = (await s.status({ lang: 'de' })).upload;
    assert.deepEqual(shown, { id, kind: 'update', from: OLD, to: NEW, size: bytes.length, notes: 'Testupdate.', by: 'alex', at: new Date(s.time.now).toISOString(), phase: 'checked' });

    const third = await s.ask(`${id}/install`);
    assert.deepEqual([third.status, await third.json(), busyWith()], [202, { id }, 'update']);
    assert.deepEqual(s.inbox(), [`${id}.sig.json`, `${id}.tar.gz`, 'request']);
    assert.deepEqual(parseRequest(s.read('request'), ['update']), { id, kind: 'update', known: true });
    const wish = JSON.stringify({ kind: 'update', from: OLD, to: NEW, at: new Date(s.time.now).toISOString() });
    assert.deepEqual(rows(s.file, "SELECT Value FROM AppSettings WHERE Key = 'server.request'"), [{ Value: wish }]);
    const entries = rows(s.file, 'SELECT e.Username, v.Data FROM AuditEntries AS e INNER JOIN AuditValues AS v ON v.EntryId = e.Id ORDER BY e.Id');
    const entry = entries.filter((e) => String(e['Data']).includes('server.request'));
    assert.equal(entry.length, 1);
    assert.equal(entry[0]!['Username'], 'alex');
    assert.ok(String(entry[0]!['Data']).includes(JSON.stringify(wish).slice(1, -1)), String(entry[0]!['Data']));
    assert.deepEqual(s.lines.filter((l) => l['event'] === 'update-requested').map(({ from, to, user }) => [from, to, user]), [[OLD, NEW, 1]]);

    // Nobody else gets in, and root finds a request it takes
    for (const path of ['signature', `package/${id}`, `${id}/install`, `${id}/discard`]) assert.deepEqual(await s.says(s.ask(path, { body: sig })), [409, UNDER_WAY], path);
    const taken = await takeRequest(s.l);
    assert.deepEqual([taken!.why, taken!.stuck, parseRequest(taken!.text!, ['update'])!.id], [null, null, id]);
    s.answered(id, { result: 'refused', code: 'busy' });
    await s.uploads.settle();
    assert.deepEqual([s.inbox(), busyWith(), (await s.status()).upload], [[], null, null]);
});

test('another setting still has no value in the history that is not to be shown', async (t) => {
    const s = updateServer(t);
    await s.ask(`${await s.upload()}/install`);
    s.uploads.unclaim();
    setting(s.file, 'some.secret', 'S3CR3T');
    assert.ok(!JSON.stringify(rows(s.file, 'SELECT Data FROM AuditValues')).includes('S3CR3T'));
});

test('only an admin; a table of the front that says the same', async (t) => {
    const s = updateServer(t), wanted = ['GET /api/updates/status', 'POST /api/updates/package/{id}', 'POST /api/updates/signature', 'POST /api/updates/{id}/discard', 'POST /api/updates/{id}/install'];
    const mine = ROUTES.filter((r) => r.pattern.startsWith('/api/updates/') && r.pattern !== '/api/updates/check');
    assert.deepEqual(mine.map((r) => `${r.method} ${r.pattern}`).sort(), wanted);
    for (const r of mine) assert.deepEqual([r.roles, r.shell], ['Admin', true], r.pattern);
    for (const role of [null, 'Staff', 'Viewer', 'Manager', 'Viewer,Manager', 'admin']) {
        for (const path of POSTS) assert.equal((await s.ask(path, { role, body: readFileSync(s.good.sigPath) })).status, 403, `${role} ${path}`);
        assert.equal((await s.ask('status', { method: 'GET', role })).status, 403, `${role}`);
    }
    assert.deepEqual(s.inbox(), []);
});

test('a site run by a provider: only the first admin, known by the session', async (t) => {
    const before = process.env['PROFESSIONAL_SERVICES_HOSTED'];
    t.after(() => {
        if (before === undefined) delete process.env['PROFESSIONAL_SERVICES_HOSTED'];
        else process.env['PROFESSIONAL_SERVICES_HOSTED'] = before;
    });
    const s = updateServer(t);
    sql(s.file, "INSERT INTO Users (Id, Username, PasswordHash, Role, IsActive, CreatedAt) VALUES (9, 'second', 'x', 0, 1, '2026-01-05 00:00:00')");
    const cookie = (userId: number, username: string) => ({ Cookie: `inv_session=${s.sessions.start({ userId, username, persistent: false, replaces: [] })}` });
    const [first, second] = [cookie(ALEX.id, ALEX.username), cookie(9, 'second')], sig = readFileSync(s.good.sigPath);
    process.env['PROFESSIONAL_SERVICES_HOSTED'] = 'true';
    for (const headers of [second, {}, { Cookie: 'inv_session=x' }]) {
        for (const path of POSTS) assert.deepEqual(await s.says(s.ask(path, { headers, body: sig })), [403, ''], path);
        assert.equal((await s.ask('status', { method: 'GET', headers })).status, 403);
    }
    assert.equal((await s.ask('signature', { headers: first, body: sig })).status, 200);
    delete process.env['PROFESSIONAL_SERVICES_HOSTED'];
    assert.equal((await s.ask('signature', { headers: second, body: sig })).status, 200);
});

test('the front: 401 without a sign-in and with an API key, 403 for other roles, 400 without a token, each before the body', async (t) => {
    const s = updateServer(t), front = await behindFront(t, s);
    /** A body is announced and never sent: whoever reads it waits. */
    const head = (path: string, headers: Record<string, string>): Promise<string> => raw(front.port,
        `POST /api/updates/${path} HTTP/1.1\r\nHost: h\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')}Content-Length: 5000000\r\nConnection: close\r\n\r\n`);
    const line = async (path: string, headers: Record<string, string>): Promise<string> => (await head(path, headers)).split('\r\n')[0]!.slice(9, 12);
    for (const path of POSTS) {
        assert.equal(await line(path, {}), '401', path);
        assert.equal(await line(path, { 'X-Api-Key': 'inv_1234567890' }), '401', path);
        assert.equal(await line(path, front.cookie), '400', path);
        assert.equal(await line(path, { ...front.cookie, RequestVerificationToken: 'x' }), '400', path);
    }
    const large = await fetch(`${front.base}/api/updates/signature`, { method: 'POST', body: 'x'.repeat(100_000), headers: { ...front.cookie, RequestVerificationToken: front.token } });
    assert.equal(large.status, 413, 'a signature file is small');
    assert.equal(await line(`package/${ID}`, { ...front.cookie, RequestVerificationToken: front.token }), '409', 'an id nobody has given');
    for (const role of ['Manager', 'Viewer', 'Staff']) {
        const other = await behindFront(t, s, role);
        for (const path of POSTS) assert.equal((await fetch(`${other.base}/api/updates/${path}`, { method: 'POST', body: 'x', headers: { ...other.cookie, RequestVerificationToken: other.token } })).status, 403, `${role} ${path}`);
        assert.equal((await fetch(`${other.base}/api/updates/status`, { headers: other.cookie })).status, 403, role);
    }
    assert.deepEqual(s.inbox(), []);
});

test('the front lets a package through that is larger than any other body, and a cut one leaves only the signature', async (t) => {
    const s = updateServer(t), front = await behindFront(t, s), headers = { ...front.cookie, RequestVerificationToken: front.token, 'Content-Type': 'application/octet-stream' };
    // Larger than the 30 MB of every other route; what is in it does not matter here
    const bytes = Buffer.alloc(31_000_000, 7);
    const manifest = changed(s.good.manifest, (m) => Object.assign(m.file, { size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }));
    const { id } = await (await fetch(`${front.base}/api/updates/signature`, { method: 'POST', headers, body: signed(manifest, KEY) })).json() as { id: string };
    const head = `POST /api/updates/package/${id} HTTP/1.1\r\nHost: h\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')}Content-Length: ${bytes.length}\r\n\r\n`;
    const socket = connect(front.port, '127.0.0.1', () => void (socket.write(head), socket.write(bytes.subarray(0, 100_000)))).on('error', () => {});
    await until(() => s.inbox().includes(`.${id}.part`));
    assert.equal((await s.status()).upload!['phase'], 'uploading');
    socket.destroy();
    await until(() => s.uploads.current!.phase === 'accepted' && !s.inbox().includes(`.${id}.part`));
    assert.deepEqual(s.inbox(), [`${id}.sig.json`]);
    const again = await fetch(`${front.base}/api/updates/package/${id}`, { method: 'POST', headers, body: bytes });
    assert.deepEqual([again.status, await again.json(), s.inbox()], [200, { ready: true }, [`${id}.sig.json`, `${id}.tar.gz`]]);
});

test('only over HTTPS or on the server itself; behind a proxy its address does not count', async (t) => {
    const text = 'Updates can only be installed over HTTPS, or in a browser on the server itself.';
    const s = updateServer(t), sig = readFileSync(s.good.sigPath);
    for (const path of POSTS) assert.deepEqual(await s.says(s.ask(path, { body: sig, client: '192.168.1.20' })), [403, text], path);
    assert.equal((await s.status({ client: '192.168.1.20' })).here.secure, false);
    assert.equal((await s.ask('signature', { body: sig, client: '192.168.1.20', https: true })).status, 200);
    const behind = updateServer(t, { proxy: true });
    for (const path of POSTS) assert.deepEqual(await behind.says(behind.ask(path, { body: sig })), [403, text], path);
    assert.deepEqual((await behind.status()).here, { state: 'ready', secure: false });
    assert.equal((await behind.ask('signature', { body: sig, https: true })).status, 200);
});

test('where no update can be asked for: 409 with what the page says there', async (t) => {
    const s = updateServer(t), sig = readFileSync(s.good.sigPath);
    for (const [state, text] of [
        ['dev', 'Updates are not installed here but where this server is managed.'], ['none', 'Updates are not installed here but where this server is managed.'],
        ['terminal', 'Updates are installed at the server: sudo itemlogistics-update apply <file>'],
        ['restart', 'After the next restart of the service, updates can be installed here.'],
    ] as const) {
        s.setState(state);
        for (const path of POSTS) assert.deepEqual(await s.says(s.ask(path, { body: sig })), [409, text], `${state} ${path}`);
        assert.equal((await s.status()).here.state, state);
    }
    assert.deepEqual(s.inbox(), []);
});

test('the signature file: what is refused, with its words, and nothing is written', async (t) => {
    const s = updateServer(t), good = s.good.manifest, evil = newKey('test-o6');
    const older = `Version ${OLD} is not newer than the installed one, ${OLD}.`, far = '27.0110.0000-il';
    const cases: [string, string | Uint8Array, number, string][] = [
        ['too large', Buffer.alloc(4097, 32), 413, NO_SIGNATURE], ['empty', '', 400, NO_SIGNATURE], ['no JSON', '{', 400, NO_SIGNATURE],
        ['no UTF-8', Uint8Array.of(0xff, 0xfe), 400, NO_SIGNATURE], ['the package', readFileSync(s.good.path).subarray(0, 4096), 400, NO_SIGNATURE],
        ['another key', signed(good, evil), 400, 'The signature does not fit. The file was changed or does not come from the publisher.'],
        ['tampered', readFileSync(s.good.sigPath, 'utf8').replace(NEW, NEWER), 400, 'The signature does not fit. The file was changed or does not come from the publisher.'],
        ['the installed one', signed(changed(good, (m) => Object.assign(m, { version: OLD, file: { ...m.file, name: m.file.name.replace(NEW, OLD) } })), KEY), 400, older],
        ['too far', signed(changed(good, (m) => Object.assign(m, { minFromVersion: far })), KEY), 400, `Version ${NEW} can only be installed over version ${far} or newer. Install that one first.`],
    ];
    for (const [name, body, status, text] of cases) assert.deepEqual(await s.says(s.ask('signature', { body })), [status, text], name);
    assert.match((await s.says(s.ask('signature', { body: '{', lang: 'de' })))[1], /^Das ist keine Signaturdatei/);
    assert.deepEqual([s.inbox(), (await s.status()).upload], [[], null]);
    // A refused file leaves the upload that is there
    const id = await s.upload();
    assert.equal((await s.ask('signature', { body: '{' })).status, 400);
    assert.equal((await s.status()).upload!['id'], id);
});

test('the package: another size, too much, cut, another content: nothing stays but the signature, and it can be sent again', async (t) => {
    const s = updateServer(t), bytes = readFileSync(s.good.path), id = await s.sign(), other = Buffer.from(bytes);
    other[100]! ^= 1;
    const send = (body: Uint8Array | ReadableStream<Uint8Array>, headers: Record<string, string> = {}) => s.says(s.ask(`package/${id}`, { body, headers }));
    const stream = (...parts: Uint8Array[]) => new ReadableStream<Uint8Array>({ start: (c) => (parts.forEach((p) => c.enqueue(p)), c.close()) });
    let read = false;
    const unread = new ReadableStream<Uint8Array>({ pull: (c) => (read = true, c.close()) }, { highWaterMark: 0 });
    const cut = pieces();
    cut.send(bytes.subarray(0, 50));
    const sent = send(cut.body);
    await until(() => s.inbox().includes(`.${id}.part`));
    cut.fail(new Error('aborted'));
    const cases: [string, Promise<[number, string]>, number, string][] = [['cut', sent, 400, 'The upload was not complete. Nothing was changed.']];
    for (const [name, answer, status, text] of cases) assert.deepEqual(await answer, [status, text], name);
    assert.deepEqual(await send(unread, { 'Content-Length': '12' }), [400, NOT_OURS]);
    assert.equal(read, false, 'its length alone says so');
    assert.deepEqual(await send(stream(bytes, bytes)), [413, NOT_OURS]);
    assert.deepEqual(await send(stream(bytes.subarray(0, 50))), [400, NOT_OURS], 'a shorter one that says it is whole');
    assert.deepEqual(await send(other), [400, NOT_OURS]);
    assert.deepEqual([s.inbox(), (await s.status()).upload!['phase']], [[`${id}.sig.json`], 'accepted']);
    assert.deepEqual(await s.says(s.ask(`${id}/install`)), [409, GONE]);
    assert.equal((await s.ask(`package/${id}`, { body: bytes })).status, 200);
    // Sent once more, a bad one does not take the good one away
    assert.deepEqual(await send(other), [400, NOT_OURS]);
    assert.deepEqual([s.inbox(), (await s.status()).upload!['phase']], [[`${id}.sig.json`, `${id}.tar.gz`], 'checked']);
    assert.equal((await s.ask(`${id}/install`)).status, 202);
    s.uploads.discard();
});

test('a full disk: 507 with the numbers for twice the package, and nothing is written', async (t) => {
    const MB = 1024 * 1024;
    let free = 20;
    const s = updateServer(t, { statfs: () => ({ bsize: MB, bavail: free }) });
    const big = signed(changed(s.good.manifest, (m) => Object.assign(m.file, { size: 100 * MB })), KEY);
    assert.deepEqual(await s.says(s.ask('signature', { body: big })), [507, 'There is not enough room on the server: 20 MB are free, 216 MB are needed.']);
    assert.deepEqual(s.inbox(), []);
    free = 216;
    assert.equal((await s.ask('signature', { body: big })).status, 200);
});

test('a disk that fills up while a file is written: 507, and what is not whole does not stay', async (t) => {
    const MB = 1024 * 1024, full = () => Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC', syscall: 'write' });
    const s = updateServer(t, { statfs: () => ({ bsize: MB, bavail: 40 }) }), text = 'There is not enough room on the server: 40 MB are free, 17 MB are needed.';
    const real = fs.writeFileSync;
    const back = (): void => {
        fs.writeFileSync = real;
        syncBuiltinESMExports();
    };
    t.after(back);
    // The file is there with a part of its bytes when the disk is full
    fs.writeFileSync = (file, data) => {
        real(file, (data as Uint8Array).subarray(0, 5));
        throw full();
    };
    syncBuiltinESMExports();
    const refused = await s.says(s.ask('signature', { body: readFileSync(s.good.sigPath) }));
    back();
    assert.deepEqual([refused, s.inbox(), s.uploads.current], [[507, text], [], null]);

    const id = await s.sign(), { body, send, fail } = pieces();
    send(readFileSync(s.good.path).subarray(0, 50));
    const sent = s.says(s.ask(`package/${id}`, { body }));
    await until(() => s.inbox().includes(`.${id}.part`));
    fail(full());
    assert.deepEqual([await sent, s.inbox(), s.uploads.current!.phase], [[507, text], [`${id}.sig.json`], 'accepted']);
    assert.equal((await s.ask(`package/${id}`, { body: readFileSync(s.good.path) })).status, 200, 'once there is room again');
});

test('one at a time: an upload left lying may be replaced by another admin, one on its way may not', async (t) => {
    const s = updateServer(t), sam = { name: 'sam' }, first = await s.upload(), second = await s.sign(s.newer, sam);
    assert.deepEqual([s.inbox(), (await s.status()).upload!['by']], [[`${second}.sig.json`], 'sam']);
    assert.deepEqual(await s.says(s.ask(`${first}/install`)), [409, GONE], 'the old id is gone');
    assert.deepEqual(await s.says(s.ask(`${first}/discard`)), [409, GONE]);

    const { body, send, end } = pieces(), bytes = readFileSync(s.newer.path);
    send(bytes.subarray(0, 10));
    const sending = s.ask(`package/${second}`, { body, ...sam });
    await until(() => s.uploads.current!.phase === 'uploading');
    for (const path of ['signature', `package/${second}`, `${second}/install`, `${second}/discard`])
        assert.deepEqual(await s.says(s.ask(path, { body: readFileSync(s.good.sigPath) })), [409, UNDER_WAY], path);
    send(bytes.subarray(10));
    end();
    assert.equal((await sending).status, 200);
    assert.equal((await s.ask(`${second}/discard`)).status, 204);
    assert.deepEqual([s.inbox(), (await s.status()).upload], [[], null]);
});

test('a signature file that takes its time: what began meanwhile stays as it is', async (t) => {
    const s = updateServer(t), id = await s.sign(), sam = { name: 'sam' };
    /** The signature file of another admin, on its way; its first checks are over once the body is read. */
    const slow = async () => {
        let to: ReadableStreamDefaultController<Uint8Array> | undefined;
        const body = new ReadableStream<Uint8Array>({ pull: (c) => void (to = c) }, { highWaterMark: 0 }), answer = s.says(s.ask('signature', { body, ...sam }));
        await until(() => to !== undefined);
        return () => (to!.enqueue(readFileSync(s.newer.sigPath)), to!.close(), answer);
    };
    const first = await slow(), { body, send, end } = pieces(), bytes = readFileSync(s.good.path);
    send(bytes.subarray(0, 10));
    const sending = s.ask(`package/${id}`, { body });
    await until(() => s.uploads.current!.phase === 'uploading' && s.inbox().includes(`.${id}.part`));
    assert.deepEqual(await first(), [409, UNDER_WAY]);
    assert.deepEqual([s.uploads.current!.id, s.uploads.current!.phase, s.inbox()], [id, 'uploading', [`.${id}.part`, `${id}.sig.json`]]);
    send(bytes.subarray(10));
    end();
    assert.equal((await sending).status, 200);

    const second = await slow();
    assert.equal((await s.ask(`${id}/install`)).status, 202);
    assert.deepEqual(await second(), [409, UNDER_WAY]);
    assert.deepEqual([s.uploads.current!.id, busyWith(), s.inbox()], [id, 'update', [`${id}.sig.json`, `${id}.tar.gz`, 'request']]);
    s.uploads.discard();
});

test('while a backup is restored: 409, and the lock is the restore\'s afterwards too', async (t) => {
    const s = updateServer(t), id = await s.upload(), release = take('restore')!;
    try {
        for (const path of ['signature', `package/${id}`, `${id}/install`]) assert.deepEqual(await s.says(s.ask(path, { body: readFileSync(s.good.sigPath) })), [409, UNDER_WAY], path);
        assert.deepEqual([busyWith(), s.hasRequest(), (await s.status()).upload!['phase']], ['restore', false, 'checked']);
    } finally {
        release();
    }
    assert.equal((await s.ask(`${id}/install`)).status, 202);
    s.uploads.discard();
});

test('while the updater is at work, and in its pause afterwards: 409, the pause with the time in the zone of the site', async (t) => {
    const s = updateServer(t), id = await s.upload(), at = (ms: number) => new Date(s.time.now + ms).toISOString();
    s.answered(ID, { state: 'running', result: null, code: null, finished: null });
    for (const path of ['signature', `${id}/install`]) assert.deepEqual(await s.says(s.ask(path, { body: 'x' })), [409, UNDER_WAY], path);
    s.answered(ID, { next: at(4.5 * 60_000) });
    // 12:00 UTC is 13:00 in Berlin; the minute in which it is over is not named yet
    for (const path of ['signature', `${id}/install`]) assert.deepEqual(await s.says(s.ask(path, { body: 'x' })), [409, 'The server takes the next request from 13:05 on.'], path);
    assert.equal((await s.ask(`package/${id}`, { body: readFileSync(s.good.path) })).status, 200, 'a package may come meanwhile');
    assert.equal(s.hasRequest(), false);
    s.time.now += 5 * 60_000;
    assert.equal((await s.ask(`${id}/install`)).status, 202);
    s.uploads.discard();
});

test('`web on` at the server ends the pause here too', async (t) => {
    const s = updateServer(t), sig = readFileSync(s.good.sigPath);
    for (const name of [WEB_PATH_UNIT, WEB_UNIT]) writeFileSync(join(s.l.release(OLD), 'system', name), '[Unit]\n');
    s.answered(ID, { next: new Date(s.time.now + 16 * 60_000).toISOString() });
    assert.equal((await s.ask('signature', { body: sig })).status, 409);
    const said: string[] = [], io = { out: (line: string) => void said.push(line), err: (line: string) => void said.push(line) };
    assert.equal(await run(['web', 'on'], { keys: trust([KEY, 'test']), root: s.l.root, systemctl: fakeService(s.l, 1).sc, io }), 0, said.join('\n'));
    assert.equal((await s.ask('signature', { body: sig })).status, 200);
});

test('a file that is gone, shorter, or no plain file: 409 and no request', async (t) => {
    const s = updateServer(t), acts: ((path: string) => void)[] = [
        (path) => rmSync(path), (path) => truncateSync(path, 5), (path) => (rmSync(path), symlinkSync(s.good.path, path)),
    ];
    for (const [name, act] of [['tar.gz', acts[0]], ['tar.gz', acts[1]], ['tar.gz', acts[2]], ['sig.json', acts[0]]] as const) {
        const id = await s.upload();
        act!(s.inInbox(`${id}.${name}`));
        assert.deepEqual(await s.says(s.ask(`${id}/install`)), [409, GONE], name);
        assert.deepEqual([s.hasRequest(), busyWith()], [false, null]);
    }
    assert.deepEqual(rows(s.file, "SELECT Value FROM AppSettings WHERE Key = 'server.request'"), []);
});

test('a locked database: 503 and no request; and when the request cannot be written, it can be asked for again', async (t) => {
    let locked = false;
    const s = updateServer(t, { wrap: (db) => ({ ...db, write: (who, body, o) => db.write(who, body, locked ? { ...o, deadlineMs: 300 } : o) }) });
    const id = await s.upload(), lock = await holdLock(s.file);
    locked = true;
    assert.deepEqual(await s.says(s.ask(`${id}/install`)), [503, 'The data is in use right now. Try again.']);
    assert.deepEqual([s.hasRequest(), busyWith(), (await s.status()).upload!['phase']], [false, null, 'checked']);
    await lock.release();
    locked = false;
    writeFileSync(s.inInbox(`.${id}.new`), '');
    assert.equal((await s.ask(`${id}/install`)).status, 500);
    assert.deepEqual([s.hasRequest(), busyWith(), (await s.status()).upload!['phase']], [false, null, 'checked']);
    rmSync(s.inInbox(`.${id}.new`), { force: true });
    assert.equal((await s.ask(`${id}/install`)).status, 202);
    s.uploads.discard();
});

test('an id in the address is only compared: no other name is touched', async (t) => {
    const s = updateServer(t), id = await s.upload(), outside = join(s.l.updateDir, 'x.sig.json');
    writeFileSync(outside, 'root');
    for (const bad of [ID, id.toUpperCase(), `${id}.`, '..%2Fx', '%2e%2e%2Fx', '.%00', `${id}%2F..%2F${id}`]) {
        for (const path of [`package/${bad}`, `${bad}/install`, `${bad}/discard`]) assert.deepEqual(await s.says(s.ask(path, { body: 'x' })), [409, GONE], path);
    }
    assert.deepEqual([existsSync(outside), s.inbox()], [true, [`${id}.sig.json`, `${id}.tar.gz`]]);
});

test('every word of these routes is there in German', () => {
    const de = repositoryTexts().translator('de');
    for (const text of [UNDER_WAY, GONE, NOT_OURS, NO_SIGNATURE]) assert.notEqual(de(text), text);
});

test('the notes are text like any other: they are handed on as they are', async (t) => {
    const s = updateServer(t), notes = '<img src=x onerror=alert(1)>\n"x"';
    const built = writeSignedPackage(join(s.dir, 'notes'), NEW, KEY);
    writeFileSync(built.sigPath, signed(changed(built.manifest, (m) => Object.assign(m, { notes: { en: notes, de: '' } })), KEY));
    await s.sign(built);
    const res = await s.ask('status', { method: 'GET', lang: 'de' });
    assert.match(res.headers.get('content-type')!, /^application\/json/);
    assert.equal((await res.json() as Status).upload!['notes'], notes);
});
