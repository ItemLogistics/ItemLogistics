// A run from the browser that is killed (web-run.ts, web-close.ts): the updater runs as a process of its own, is ended
// with SIGKILL after each step and while it waits for the new version, then `ended` runs as after every end of run and,
// where it asks for a start of the app, `resume` as before that start. The answer never stays `running`, and the app is
// asked to start once, and only when the run had stopped it.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { childServer, type Server } from './update-child.ts';
import { newKey, workFolder } from './update-helpers.ts';
import { stamp } from '../src/update/files.ts';
import { stateText } from '../src/update/state.ts';
import { requestLine } from '../src/update/web-close.ts';
import { newAnswer, writeAnswer } from '../src/update/web-files.ts';
import { DB, healthAnswer, healthServer, makeRoot, migrated, NEW, OLD, writeSignedPackage } from './update-root.ts';
import { answer, ask, makeInbox, newId, webServer, webState, type Web } from './update-web.ts';

const dir = workFolder();
const key = newKey('test-ended');
let active: Server | undefined;
let healthy = true;
/** The same without a process of its own, where nothing has to be killed. */
let inside: Web | undefined;
const { port, server } = await healthServer(() =>
    (inside ? healthAnswer(inside.l, inside.fake) : healthy && active?.active() ? 'Healthy' : 'Unhealthy'));
after(() => server.close());
const good = writeSignedPackage(join(dir, 'stick'), NEW, key);

function setup(): Server {
    const { l } = makeRoot(dir);
    makeInbox(l);
    const s = childServer(l, dir, key, port);
    s.mark(`migrate-${NEW}`, migrated(NEW));
    healthy = true;
    inside = undefined;
    active = s;
    return s;
}

const status = (s: Server) => JSON.parse(readFileSync(s.l.statusFile, 'utf8')) as { result: string; started: string };
/** What was asked of the app's unit without waiting for it, since the calls so far were counted. */
const asked = (s: Server, from = 0) => s.calls().slice(from).split('\n').filter((c) => /--no-block itemlogistics\.service$/.test(c));
const said = (s: Server) => [answer(s.l).state, answer(s.l).result, answer(s.l).code];

const logs = (s: { l: Server['l'] }) => readdirSync(s.l.state).filter((n) => n.endsWith('.log'));

/** A request whose run is killed right after step; its id. */
async function killedAt(s: Server, step: string): Promise<string> {
    const id = ask(s.l, good);
    const killed = await s.killAt(step, ['run']);
    assert.equal(killed.signal, 'SIGKILL', `${step}: ${killed.stdout}\n${killed.stderr}`);
    assert.deepEqual([answer(s.l).id, answer(s.l).state], [id, 'running'], step);
    return id;
}

async function ok(s: Server, ...args: string[]): Promise<void> {
    const r = await s.run(args);
    assert.equal(r.code, 0, `${args.join(' ')}: ${r.stdout}\n${r.stderr}`);
}

test('killed before the stop: ended finishes the run, the app runs on, nothing is blocked, status.json and the logs stay', async () => {
    for (const step of ['verify', 'stage', 'unpack']) {
        const s = setup();
        // What the last real update left.
        writeFileSync(s.l.statusFile, '{"the last":"update"}');
        writeFileSync(join(s.l.state, '20260101T000000Z-apply.log'), 'its log');
        await killedAt(s, step);
        assert.equal(answer(s.l).stopped, false);
        assert.equal(logs(s).length, 2, 'the log of the run that was killed');
        assert.deepEqual(Object.keys(JSON.parse(readFileSync(s.l.stateFile, 'utf8')) as object), ['format', 'command', 'step', 'from', 'to', 'set'],
            'nothing of the request: an older updater may have to read it, refuses any other field, and then the app does not start');
        await ok(s, 'ended');
        assert.deepEqual(said(s), ['done', 'interrupted', null], step);
        assert.deepEqual([asked(s), s.active(), existsSync(s.l.stateFile)], [[], true, false], step);
        assert.deepEqual([readFileSync(s.l.statusFile, 'utf8'), logs(s)], ['{"the last":"update"}', ['20260101T000000Z-apply.log']], step);
        assert.deepEqual([webState(s.l).failures, webState(s.l).blocked], [1, []], step);
        assert.deepEqual([readdirSync(s.l.staging), readdirSync(s.l.releases)], [[], [OLD]], step);
        const before = readFileSync(s.l.webFile, 'utf8');
        await ok(s, 'ended');
        await ok(s, 'resume');
        assert.equal(readFileSync(s.l.webFile, 'utf8'), before, 'an answer that is done stays');
    }
});

test('killed in the middle of the stop: the app comes back although no step says that it was stopped', async () => {
    const s = setup();
    await killedAt(s, 'unpack');
    writeFileSync(s.l.webFile, JSON.stringify({ ...answer(s.l), stopped: true }));
    rmSync(join(s.state, 'active'));
    await ok(s, 'ended');
    assert.deepEqual(said(s), ['done', 'interrupted', null]);
    assert.deepEqual(asked(s), ['start --no-block itemlogistics.service']);
    assert.deepEqual(webState(s.l).blocked, [NEW]);
    assert.deepEqual([status(s).result, logs(s).length], ['interrupted', 2], 'from the stop on as at the terminal');
});

test('killed while files may be half changed: ended asks for the start, the resume before it ends the answer', async () => {
    const cases: [string, string, string | null][] = [
        ['stop', 'interrupted', null], ['backup', 'interrupted', null], ['switch', 'interrupted', null], ['start', 'rolled-back', 'start'],
    ];
    for (const [step, result, code] of cases) {
        const s = setup();
        await killedAt(s, step);
        assert.equal(answer(s.l).stopped, true);
        writeFileSync(join(s.l.inbox, 'request'), 'written meanwhile');
        await ok(s, 'ended');
        assert.deepEqual(asked(s), ['start --no-block itemlogistics.service'], step);
        assert.equal(answer(s.l).state, 'running', 'the resume knows how it ends');
        assert.deepEqual(readdirSync(s.l.inbox).filter((n) => n === 'request'), []);
        const calls = s.calls().length;
        await ok(s, 'resume');
        assert.deepEqual(said(s), ['done', result, code], step);
        assert.deepEqual([asked(s, calls), status(s).result, readlinkSync(s.l.current)], [[], result, `releases/${OLD}`], step);
        assert.deepEqual([webState(s.l).failures, webState(s.l).blocked], [1, [NEW]], step);
        assert.deepEqual(readFileSync(join(s.l.data, 'inventory.db')), DB, step);
    }
});

test('killed while it waits for the new version: restart, as a start would leave the app down', async () => {
    const s = setup();
    healthy = false;
    ask(s.l, good);
    const killed = await s.killWhen(() => /^start itemlogistics$/m.test(s.calls()) && s.active(), ['run']);
    assert.equal(killed.signal, 'SIGKILL', killed.stderr);
    await ok(s, 'ended');
    assert.deepEqual(asked(s), ['restart --no-block itemlogistics.service']);
    // What systemd does then: it stops the app, runs the resume, starts the app.
    rmSync(join(s.state, 'active'));
    await ok(s, 'resume');
    assert.deepEqual(said(s), ['done', 'rolled-back', 'start']);
    assert.deepEqual(readFileSync(join(s.l.data, 'inventory.db')), DB);
    assert.deepEqual(webState(s.l).blocked, [NEW]);
});

test('killed while systemd starts the app again and again: that counts as running', async () => {
    for (const [step, jobs] of [['start', ['restart --no-block itemlogistics.service']], ['healthy', []]] as const) {
        const s = setup();
        await killedAt(s, step);
        rmSync(join(s.state, 'active'), { force: true });
        s.mark('restarting');
        await ok(s, 'ended');
        assert.deepEqual(asked(s), jobs, step);
    }
});

test('killed right before the end of a refusal after the stop: a set that is gone or half removed is not named', async () => {
    for (const left of ['gone', 'half', 'whole']) {
        const w = inside = webServer(dir, key, port);
        const { l } = w;
        ask(l, good);
        assert.equal(await w.run('run'), 0, w.err.join('\n'));
        const [set] = readdirSync(l.backups);
        if (left === 'gone') rmSync(join(l.backups, set!), { recursive: true });
        if (left === 'half') rmSync(join(l.backups, set!, 'complete'));
        writeFileSync(l.stateFile, stateText({ format: 1, command: 'apply', step: 'restored', from: OLD, to: NEW, set: set! }));
        assert.equal(await w.run('resume'), 0, w.err.join('\n'));
        const last = JSON.parse(readFileSync(l.statusFile, 'utf8')) as { result: string; backup?: string | null };
        assert.deepEqual([last.result, last.backup ?? null], ['rolled-back', left === 'whole' ? set : null], left);
    }
});

test('killed on the way back: finished by the resume, and the app is asked to start', async () => {
    for (const step of ['back', 'back-done']) {
        const s = setup();
        s.mark(`fail-start-${NEW}`);
        await killedAt(s, step);
        await ok(s, 'ended');
        assert.deepEqual(asked(s), ['start --no-block itemlogistics.service'], step);
        await ok(s, 'resume');
        assert.deepEqual(said(s).slice(0, 2), ['done', 'rolled-back'], step);
        assert.equal(asked(s).length, 1, step);
        assert.deepEqual(webState(s.l).blocked, [NEW], step);
    }
});

test('killed once the new version ran healthy: updated, and the app is left alone', async () => {
    for (const step of ['healthy', 'finish']) {
        const s = setup();
        await killedAt(s, step);
        await ok(s, 'ended');
        assert.deepEqual(said(s), ['done', 'updated', null], step);
        assert.deepEqual([asked(s), readlinkSync(s.l.current), status(s).result], [[], `releases/${NEW}`, 'updated'], step);
        assert.deepEqual([webState(s.l).failures, webState(s.l).blocked], [0, []], step);
    }
});

test('a power cut: the resume at the next start ends the answer by itself', async () => {
    for (const [step, result] of [['unpack', 'interrupted'], ['switch', 'interrupted'], ['start', 'rolled-back'], ['healthy', 'updated']] as const) {
        const s = setup();
        await killedAt(s, step);
        await ok(s, 'resume');
        assert.deepEqual(said(s).slice(0, 2), ['done', result], step);
        assert.deepEqual(asked(s), [], 'the app starts next anyway');
    }
});

test('killed between status.json and the answer: status.json knows how it went, but only that of this run', async () => {
    for (const command of ['ended', 'resume']) {
        const w = inside = webServer(dir, key, port);
        const { l, fake } = w;
        const result = () => [answer(l).state, answer(l).result, answer(l).code];
        const calls = async (more: object): Promise<string[]> => {
            writeFileSync(l.webFile, JSON.stringify(more));
            fake.calls.length = 0;
            assert.equal(await w.run(command), 0, w.err.join('\n'));
            return w.app();
        };
        ask(l, good);
        assert.equal(await w.run('run'), 0, w.err.join('\n'));
        const done = answer(l);
        const running = { ...done, state: 'running', result: null, code: null, finished: null, next: null, message: null };
        assert.deepEqual(await calls(running), []);
        assert.deepEqual([...result(), answer(l).message], ['done', 'updated', null, done.message], command);

        const { started } = JSON.parse(readFileSync(l.statusFile, 'utf8')) as { started: string };
        const later = { ...running, started: new Date(Date.parse(started) + 1).toISOString() };
        for (const other of [later, { ...running, to: OLD }, { ...running, kind: 'cert' }]) {
            assert.deepEqual(await calls(other), []);
            assert.deepEqual(result(), ['done', 'interrupted', null], command);
        }
        fake.active = false;
        assert.deepEqual(await calls(later), command === 'ended' ? ['start --no-block itemlogistics.service'] : [], 'a resume leaves the start to systemd');
        // Killed before the first step was recorded, or after the last: of the logs only that of this run goes.
        const id = newId();
        writeFileSync(join(l.state, '20260101T000000Z-apply.log'), `an older request with this id\n${requestLine(id)}\n`);
        const before = logs(w);
        const [mine, other] = [10, 11].map((sec) => `${stamp(new Date(Date.parse(started) + sec * 1000))}-apply.log`) as [string, string];
        writeFileSync(join(l.state, mine), `a line\n${requestLine(id)}\n`);
        writeFileSync(join(l.state, other), `a line\n${requestLine(newId())}\n`);
        assert.deepEqual(await calls({ ...later, id, stopped: false }), [], 'somebody else had stopped it');
        assert.deepEqual(logs(w), [...before, other].sort());
    }
});

test('while another updater holds the lock the answer and the lock stay as they are', async () => {
    const w = inside = webServer(dir, key, port);
    const { l } = w;
    writeFileSync(l.stateFile, stateText({ format: 1, command: 'apply', step: 'stop', from: OLD, to: NEW, set: null }));
    await writeAnswer(l.webFile, { ...newAnswer(newId(), 'update', new Date()), from: OLD, to: NEW, stopped: true });
    w.fake.active = false;
    mkdirSync(join(l.proc, '4243'), { recursive: true });
    writeFileSync(join(l.proc, '4243/cmdline'), 'node\0/opt/itemlogistics/updater/node/update.mjs\0resume\0');
    writeFileSync(l.lockFile, '4243 resume\n');
    const before = readFileSync(l.webFile, 'utf8');
    assert.equal(await w.run('ended'), 0);
    assert.deepEqual([readFileSync(l.webFile, 'utf8'), readFileSync(l.lockFile, 'utf8'), w.app()], [before, '4243 resume\n', []]);
    // One that only looks: ended waits until it is gone.
    setTimeout(() => rmSync(join(l.proc, '4243'), { recursive: true }), 200);
    w.extra = { waitMs: 20_000 };
    assert.equal(await w.run('ended'), 0);
    assert.deepEqual(w.app(), ['start --no-block itemlogistics.service']);
});

test('systemctl that takes no job: ended says so and fails', async () => {
    for (const step of ['switch', null] as const) {
        const w = inside = webServer(dir, key, port);
        const { l, fake } = w;
        if (step) writeFileSync(l.stateFile, stateText({ format: 1, command: 'apply', step, from: OLD, to: NEW, set: `${OLD}-to-${NEW}-20270120T100000Z` }));
        await writeAnswer(l.webFile, { ...newAnswer(newId(), 'update', new Date()), from: OLD, to: NEW, stopped: true });
        fake.active = false;
        w.extra = { systemctl: async (...args) => (args[1] === '--no-block' ? { code: 1, stdout: '', stderr: 'no such\u001bunit' } : await fake.sc(...args)) };
        assert.equal(await w.run('ended'), 1);
        assert.match(w.err.join('\n'), /systemctl start itemlogistics failed: no such\\u001bunit/);
    }
});

test('a new request after a run that nobody ended: that one is ended first, the new one waits', async () => {
    const s = setup();
    await killedAt(s, 'stage');
    const id = ask(s.l, good);
    const r = await s.run(['run']);
    assert.equal(r.code, 1);
    assert.deepEqual([answer(s.l).id, ...said(s)], [id, 'done', 'refused', 'wait'], r.stderr);
    assert.deepEqual([existsSync(s.l.stateFile), existsSync(s.l.statusFile), asked(s)], [false, false, []]);
    // Files half changed: only the resume can end it, so the new request gets no answer and the old one stays.
    const x = setup();
    const old = await killedAt(x, 'switch');
    ask(x.l, good);
    assert.equal((await x.run(['run'])).code, 1);
    assert.deepEqual([answer(x.l).id, answer(x.l).state, answer(x.l).stopped], [old, 'running', true]);
    assert.deepEqual(asked(x), ['start --no-block itemlogistics.service']);
    assert.equal(existsSync(join(x.l.inbox, 'request')), false);
});

test('whatever is wrong with the files for the browser: resume says so and lets the app start', async () => {
    const s = setup();
    mkdirSync(s.l.webFile);
    const r = await s.run(['resume']);
    assert.equal(r.code, 0);
    assert.match(r.stderr, /could not end the answer for the browser/);
    rmSync(s.l.webFile, { recursive: true });
    await killedAt(s, 'switch');
    rmSync(s.l.webFile);
    mkdirSync(s.l.webFile);
    const open = await s.run(['resume']);
    assert.equal(open.code, 0, open.stderr);
    assert.equal(existsSync(s.l.stateFile), false);
    rmSync(s.l.webFile, { recursive: true });

    // A pause that is not valid refuses every request anyway: it does not keep the answer open.
    const x = setup();
    await killedAt(x, 'unpack');
    writeFileSync(x.l.webStateFile, 'damaged');
    await ok(x, 'ended');
    assert.deepEqual(said(x), ['done', 'interrupted', null]);
    assert.equal(readFileSync(x.l.webStateFile, 'utf8'), 'damaged');
});
