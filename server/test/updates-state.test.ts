// What becomes of an update from the browser (#103, src/modules/updates/state.ts) by itself: what is left lying goes, a request
// nobody answers is taken back, and a server that starts again takes over the request that is there. Then what the pages can read:
// web.json and status.json of root, of this version and of others.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { busyWith, take } from '../src/hosting/busy.ts';
import { requestText } from '../src/update/web-files.ts';
import { NOW } from './signin-helpers.ts';
import { until } from './notify-helpers.ts';
import { NEW, OLD } from './update-root.ts';
import { HOUR, MINUTE, updateServer, type Status } from './updates-helpers.ts';

const GONE = 'This upload is no longer there. Choose the files again.';
const ID = '0123456789abcdef'.repeat(2), OTHER = 'fedcba9876543210'.repeat(2);
const iso = (ms: number): string => new Date(ms).toISOString();

test('an upload nobody goes on with: gone after an hour, with 409 for whoever comes back', async (t) => {
    const s = updateServer(t), id = await s.upload();
    s.time.now += HOUR - 1;
    assert.equal((await s.status()).upload!['phase'], 'checked');
    s.time.now += 1;
    assert.deepEqual([(await s.status()).upload, s.inbox().length], [null, 2], 'the status only reads');
    assert.deepEqual(await s.says(s.ask(`${id}/install`)), [409, GONE]);
    assert.deepEqual([s.inbox(), s.hasRequest(), busyWith()], [[], false, null]);
});

test('a signature older than an hour whose package is still on its way: both stay', async (t) => {
    const s = updateServer(t), id = await s.sign(), bytes = readFileSync(s.good.path);
    let to!: ReadableStreamDefaultController<Uint8Array>;
    const sending = s.ask(`package/${id}`, { body: new ReadableStream<Uint8Array>({ start: (c) => (to = c, c.enqueue(bytes.subarray(0, 9))) }) });
    await until(() => s.inbox().includes(`.${id}.part`));
    // By the clock of the server, and by that of the files
    for (const name of s.inbox()) utimesSync(s.inInbox(name), NOW / 1000 - 9 * 3600, NOW / 1000 - 9 * 3600);
    s.time.now += 3 * HOUR;
    await s.uploads.settle();
    s.uploads.sweep();
    assert.deepEqual(s.inbox(), [`.${id}.part`, `${id}.sig.json`]);
    to.enqueue(bytes.subarray(9));
    to.close();
    assert.equal((await sending).status, 200);
    assert.equal((await s.ask(`${id}/install`)).status, 202, 'the hour begins again');
    s.uploads.discard();
});

test('no answer: after 30 seconds the page is told, after ten minutes the request is taken back, and a restore is possible again', async (t) => {
    const s = updateServer(t), id = await s.upload(), wait = async () => (({ waiting, until: end, upload }: Status) => [waiting, end, upload!['phase']])(await s.status());
    await s.ask(`${id}/install`);
    s.answered(ID); // of an earlier request
    assert.deepEqual(await wait(), [false, null, 'requested']);
    s.time.now += 30_000;
    assert.deepEqual(await wait(), [true, iso(NOW + 10 * MINUTE), 'requested']);
    s.time.now = NOW + 10 * MINUTE - 1;
    await s.uploads.settle();
    assert.deepEqual([s.hasRequest(), busyWith()], [true, 'update']);
    s.time.now += 1;
    await s.uploads.settle();
    assert.deepEqual([s.inbox(), busyWith(), await wait()], [[], null, [false, null, 'withdrawn']]);
    assert.equal(s.lines.filter((l) => l['event'] === 'update-withdrawn').length, 1);
    assert.deepEqual(await s.says(s.ask(`${id}/install`)), [409, GONE]);
    s.time.now += 5 * HOUR;
    assert.deepEqual(await wait(), [false, null, 'withdrawn'], 'until the next upload');
    assert.notEqual(await s.sign(), id);
});

test('root has just taken the request when it is to be taken back: its answer gets a second look', async (t) => {
    const s = updateServer(t), id = await s.upload();
    await s.ask(`${id}/install`);
    unlinkSync(s.inInbox('request'));
    s.time.now += 10 * MINUTE;
    await s.uploads.settle();
    assert.deepEqual([busyWith(), s.uploads.current!.phase], ['update', 'requested']);
    s.answered(id, { state: 'running', result: null, code: null, finished: null });
    s.time.now += 20 * MINUTE;
    await s.uploads.settle();
    assert.deepEqual([busyWith(), s.uploads.current!.phase, s.inbox().length], ['update', 'requested', 2], 'root is at work with it');
    assert.equal((await s.status()).waiting, false);
    s.answered(id);
    assert.equal((await s.status()).upload, null);
    await s.uploads.settle();
    assert.deepEqual([busyWith(), s.uploads.current, s.inbox()], [null, null, []]);

    const next = await s.upload();
    await s.ask(`${next}/install`);
    unlinkSync(s.inInbox('request'));
    s.time.now += 10 * MINUTE;
    for (let i = 0; i < 2; i++) await s.uploads.settle();
    assert.deepEqual([busyWith(), s.uploads.current!.phase, s.inbox()], [null, 'withdrawn', []]);
});

test('a run that ended without being able to say so: its answer holds nothing for longer than a run can take', async (t) => {
    const s = updateServer(t), id = await s.upload();
    await s.ask(`${id}/install`);
    s.time.now += 10 * MINUTE;
    s.answered(id, { state: 'running', result: null, code: null, finished: null });
    s.time.now = NOW + 140 * MINUTE - 1;
    await s.uploads.settle();
    assert.deepEqual([busyWith(), s.uploads.current!.phase], ['update', 'requested'], 'the run may still go on');
    s.time.now += 1;
    assert.equal((await s.status()).upload, null);
    await s.uploads.settle();
    assert.deepEqual([busyWith(), s.uploads.current, s.inbox().filter((name) => name !== 'request')], [null, null, []]);
    assert.match(await s.sign(), /^[0-9a-f]{32}$/);
});

test('by themselves: every 5 seconds a request is looked after, every 10 minutes what is left lying', async (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const s = updateServer(t), id = await s.upload(), left = s.inInbox(`${OTHER}.tar.gz`);
    await s.ask(`${id}/install`);
    s.time.now += 10 * MINUTE;
    t.mock.timers.tick(5_000);
    await until(() => busyWith() === null);
    assert.deepEqual([s.uploads.current!.phase, s.inbox()], ['withdrawn', []]);

    // The same for a request that was there at the start
    writeFileSync(s.inInbox('request'), requestText(ID));
    utimesSync(s.inInbox('request'), s.time.now / 1000, s.time.now / 1000);
    const next = s.start();
    await next.begin();
    assert.equal(busyWith(), 'update');
    s.answered(ID);
    unlinkSync(s.inInbox('request'));
    t.mock.timers.tick(5_000);
    await until(() => busyWith() === null);
    assert.equal(next.current, null);

    const idle = await s.make(next).ask('signature', { body: readFileSync(s.good.sigPath) });
    assert.equal(idle.status, 200);
    writeFileSync(left, 'x');
    utimesSync(left, s.time.now / 1000, s.time.now / 1000);
    s.time.now += HOUR;
    t.mock.timers.tick(5_000);
    assert.equal(s.inbox().length, 2);
    t.mock.timers.tick(10 * MINUTE);
    await until(() => s.inbox().length === 0);
    assert.equal(next.current, null);
});

test('a start with a request there: it is taken over with its files, everything else goes', async (t) => {
    const s = updateServer(t);
    for (const name of [`${ID}.sig.json`, `${ID}.tar.gz`, `${OTHER}.sig.json`, `.${OTHER}.part`, `.${OTHER}.new`, 'left.txt']) writeFileSync(s.inInbox(name), 'x');
    writeFileSync(s.inInbox('request'), requestText(ID));
    mkdirSync(s.inInbox('.gone-1/deep'), { recursive: true });
    writeFileSync(s.inInbox('.gone-1/deep/file'), 'x');
    utimesSync(s.inInbox('request'), NOW / 1000 - 60, NOW / 1000 - 60);
    const next = s.start(), server = s.make(next);
    await next.begin();
    t.after(() => next.discard());
    await until(() => !existsSync(s.inInbox('.gone-1')));
    assert.deepEqual([s.inbox(), busyWith()], [[`${ID}.sig.json`, `${ID}.tar.gz`, 'request'], 'update']);
    const told = await (await server.ask('status', { method: 'GET' })).json() as Status;
    assert.deepEqual(told.upload, { id: ID, kind: 'update', from: null, to: null, size: null, notes: null, by: null, at: iso(NOW - MINUTE), phase: 'requested' });
    assert.deepEqual([told.waiting, told.until], [true, iso(NOW + 9 * MINUTE)]);
    assert.equal((await server.ask('signature', { body: 'x' })).status, 409);
    s.time.now += 9 * MINUTE;
    await next.settle();
    assert.deepEqual([s.inbox(), busyWith(), next.current!.phase], [[], null, 'withdrawn']);
});

test('a start whose request is answered already, or is none: nothing is held', async (t) => {
    const s = updateServer(t);
    writeFileSync(s.inInbox('request'), requestText(ID));
    writeFileSync(s.inInbox(`${ID}.sig.json`), 'x');
    s.answered(ID);
    const next = s.start();
    await next.begin();
    assert.deepEqual([s.inbox().filter((n) => n !== 'request'), next.current, busyWith()], [[], null, null]);

    // What cannot be read stays ten minutes, for root; then it goes
    for (const text of ['{', 'x'.repeat(5000)]) {
        writeFileSync(s.inInbox('request'), text);
        utimesSync(s.inInbox('request'), NOW / 1000, NOW / 1000);
        s.time.now = NOW;
        const again = s.start();
        await again.begin();
        assert.deepEqual([s.inbox(), again.current, busyWith()], [['request'], null, null]);
        s.time.now += 10 * MINUTE;
        again.sweep();
        assert.deepEqual(s.inbox(), []);
    }
});

test('later only what is older than an hour goes, and nothing behind a link or in a folder', async (t) => {
    const s = updateServer(t), id = await s.sign(), outside = join(s.dir, 'outside');
    writeFileSync(outside, 'x');
    mkdirSync(s.inInbox('folder'));
    for (const [name, age] of [[`${OTHER}.tar.gz`, HOUR], [`.${OTHER}.part`, HOUR - 1000]] as const) {
        writeFileSync(s.inInbox(name), 'x');
        utimesSync(s.inInbox(name), (NOW - age) / 1000, (NOW - age) / 1000);
    }
    utimesSync(s.inInbox(`${id}.sig.json`), 0, 0);
    s.uploads.sweep();
    assert.deepEqual([s.inbox(), existsSync(outside)], [[`.${OTHER}.part`, `${id}.sig.json`, 'folder'].sort(), true]);
});

test('without an updater nothing of it is read or deleted', async (t) => {
    const s = updateServer(t);
    writeFileSync(s.inInbox('left.txt'), 'x');
    s.answered(ID);
    for (const state of ['dev', 'none'] as const) {
        s.setState(state);
        await s.uploads.begin();
        assert.deepEqual([s.inbox(), await s.uploads.last(), await s.uploads.lastRun()], [['left.txt'], null, null]);
    }
    s.setState('ready');
    await s.uploads.begin();
    assert.deepEqual(s.inbox(), []);
});

test('the clock is set back: a request is not held for longer than ten minutes from now', async (t) => {
    const s = updateServer(t), id = await s.upload();
    await s.ask(`${id}/install`);
    s.time.now -= 24 * HOUR;
    await s.uploads.settle();
    s.time.now += 10 * MINUTE;
    await s.uploads.settle();
    assert.deepEqual([s.uploads.current!.phase, busyWith()], ['withdrawn', null]);
});

test('web.json as the updater stores it, with fields more and less, and one that is no answer', async (t) => {
    const s = updateServer(t);
    assert.deepEqual([(await s.status()).last, (await s.status()).run], [null, null]);
    // Written out here, not made by the updater's own code: a page of one version may read the answer of another one
    const stored = {
        format: 1, id: ID, kind: 'update', state: 'done', stopped: true, result: 'rolled-back', code: 'start', from: '1.9.0', to: '1.10.0', needMb: null, freeMb: null,
        next: '2026-12-15T12:05:00.000Z', message: '1.10.0 did not start', started: '2026-12-15T11:58:00.000Z', finished: '2026-12-15T12:00:00.000Z',
    };
    writeFileSync(s.l.webFile, JSON.stringify(stored));
    assert.deepEqual((await s.status()).last, stored);
    writeFileSync(s.l.webFile, JSON.stringify({ ...stored, later: { a: 1 }, code: 'of-later', from: '../../x' }));
    assert.deepEqual((await s.status()).last, { ...stored, code: 'other', from: null });
    writeFileSync(s.l.webFile, JSON.stringify({ format: 1, id: ID, state: 'done' }));
    assert.deepEqual((await s.status()).last, {
        format: 1, id: ID, kind: null, state: 'done', stopped: false, result: null, code: null, from: null, to: null, needMb: null, freeMb: null,
        next: null, message: null, started: null, finished: null,
    });
    for (const text of ['', '{', '[]', JSON.stringify({ ...stored, format: 2 }), 'x'.repeat(100_000)]) {
        writeFileSync(s.l.webFile, text);
        assert.deepEqual((await s.status()).last, { state: 'unreadable' }, text.slice(0, 40));
    }
    // It stands in nobody's way
    assert.match(await s.sign(), /^[0-9a-f]{32}$/);
});

test('status.json: the last run, also one at the terminal; only certificates, or nothing that can be read: none', async (t) => {
    const s = updateServer(t), finished = '2026-12-15T11:00:00.000Z', certificates = { checked: finished, served: 'x', warnings: [] };
    const run = async (content: unknown) => (writeFileSync(s.l.statusFile, typeof content === 'string' ? content : JSON.stringify(content)), (await s.status()).run);
    assert.deepEqual(await run({ command: 'rollback', result: 'reverted', from: NEW, to: OLD, message: 'x', started: finished, finished, log: null, backup: null, certificates }),
        { command: 'rollback', result: 'reverted', from: NEW, to: OLD, finished });
    // 200 long names approved for certificates take it over the 64 KB of other files
    assert.deepEqual(await run({ command: 'apply', result: 'updated', from: OLD, to: NEW, finished, certificates: { ...certificates, details: 'x'.repeat(200_000) } }),
        { command: 'apply', result: 'updated', from: OLD, to: NEW, finished });
    // The data stayed in PostgreSQL (#50); SQLite has no such field
    const back = { command: 'apply', result: 'rolled-back', from: OLD, to: NEW, finished };
    assert.deepEqual([await run({ ...back, databaseStays: true }), await run({ ...back, databaseStays: 'x' })], [{ ...back, code: 'kept' }, back]);
    assert.deepEqual(await run({ command: 'apply', result: 5, from: 'x', finished: 'soon' }), { command: 'apply', result: null, from: null, to: null, finished: null });
    for (const content of [{ certificates }, 'null', '[]', '{', '"x"', { command: '<b>' }]) assert.equal(await run(content), null, JSON.stringify(content));
});

test('while an update is asked for, no backup can be restored; afterwards it can', async (t) => {
    const s = updateServer(t), id = await s.upload();
    await s.ask(`${id}/install`);
    assert.equal(take('restore'), null);
    s.answered(id);
    await s.uploads.settle();
    const restore = take('restore');
    assert.notEqual(restore, null);
    restore!();
});
