// The sign-in page under a flood of failing tries (#65 step 8h, brief 11.4 "Hash turns"), with hashes that only wait
// 50 ms (the time of one PBKDF2 on a server, without its CPU), the account's and the dummy one of an unknown name
// alike, so the test loads no core: one address with 3,000 tries over 600 names beside a second address that signs in
// every 500 ms, and 100 addresses with 20 tries each. Every answer within 12 s, the second address within 1 s, the
// flood beyond 64 waiting refused at once, the session checks unhurt. And the forgot page (#65 step 8i) with its brake
// full, under 500 requests a second with new inputs for 10 s: the event loop and the session checks unhurt. The first two
// run again when a time was missed (measured), as a machine that stands still misses it once.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER } from '../src/app.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { Brakes, isRefused, MAX_KEYS } from '../src/signin/brake.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { measured } from './helpers.ts';
import { setting, sql } from './notify-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { signinDb } from './signin-helpers.ts';

const KEY = 'login-load-'.padEnd(43, 'k');
const RIGHT = 'right password';

function setUp(t: { after(fn: () => void): void }, brakes?: Brakes) {
    const file = signinDb(t);
    const store = createSessionStore(file);
    // the notify context the forgot page sends with; no input of the load test names a user, so nothing is sent
    const notify = { file, second: 1_000, outbound: 'loopback' as const, now: Date.now, log: () => {} };
    const app = createApp(KEY, texts, () => {}, {
        assets, db: dbAccess(file), sessions: store, notify,
        signin: {
            ...(brakes === undefined ? {} : { brakes }),
            // the forgot page asks whether the host names this computer; the answer is fixed, so no file is read per request
            own: () => true,
            verify: async (_stored, pw) => { await sleep(50); return pw === RIGHT; },
            dummy: async () => { await sleep(50); return false; },
        },
    });
    const post = (client: string, username: string, password: string) => {
        const started = performance.now();
        return Promise.resolve(app.request(new Request('http://node/Auth/Login', {
            method: 'POST', body: new URLSearchParams({ username, password }).toString(),
            headers: { [KEY_HEADER]: KEY, [CULTURE_HEADER]: 'en', 'Content-Type': 'application/x-www-form-urlencoded',
                [SHELL_HEADER]: encodeShell({ ...shell({ path: '/Auth/Login', returnUrl: '%2FAuth%2FLogin' }), client }) },
        }))).then((res) => ({ status: res.status, ms: performance.now() - started }));
    };
    const token = store.start({ userId: 1, username: 'alex', persistent: false, replaces: [] })!;
    const check = async () => {
        const started = performance.now();
        const res = await app.request('/internal/session/check', { method: 'POST', body: JSON.stringify({ token }),
            headers: { [KEY_HEADER]: KEY, 'Content-Type': 'application/json' } });
        assert.equal(res.status, 200);
        return performance.now() - started;
    };
    const forgot = (input: string) => app.request(new Request('http://node/Auth/ForgotPassword', {
        method: 'POST', body: new URLSearchParams({ 'Input.UsernameOrEmail': input }).toString(),
        headers: { [KEY_HEADER]: KEY, [CULTURE_HEADER]: 'en', 'Content-Type': 'application/x-www-form-urlencoded',
            [SHELL_HEADER]: encodeShell({ ...shell({ path: '/Auth/ForgotPassword', returnUrl: '%2FAuth%2FForgotPassword' }), client: '198.51.100.9' }) },
    }));
    return { file, post, check, forgot };
}

const p95 = (list: number[]): number => [...list].sort((a, b) => a - b)[Math.floor(list.length * 0.95)]!;

test('one address floods 3,000 tries over 600 names: a second address still signs in within 1 s, every answer within 12 s', (t) => measured(t, async () => {
    const { post, check, file } = setUp(t);
    sql(file, "UPDATE Users SET IsActive = 1 WHERE Username = 'kim'");
    const flood = Array.from({ length: 3_000 }, (_, i) => post('198.51.100.7', `name${i % 600}`, 'wrong'));
    // The burst is taken in first (each try up to its turn or its refusal), so a sign-in's time is its own wait only
    await sleep(100);
    const signIns: Promise<{ status: number; ms: number }>[] = [];
    const checks: number[] = [];
    const until = performance.now() + 3_000;
    let nextSignIn = 0;
    while (performance.now() < until) {
        if (performance.now() >= nextSignIn) {
            signIns.push(post('203.0.113.5', 'kim', RIGHT));
            nextSignIn = performance.now() + 500;
        }
        checks.push(await check());
        await sleep(20);
    }
    const [floodAnswers, signInAnswers] = [await Promise.all(flood), await Promise.all(signIns)];
    assert.ok(signInAnswers.length >= 5);
    for (const a of signInAnswers) {
        assert.equal(a.status, 200);
        assert.ok(a.ms < 1_000, `a sign-in of the second address took ${a.ms} ms`);
    }
    assert.ok(floodAnswers.every((a) => (a.status === 400 || a.status === 503) && a.ms < 12_000));
    const refused = floodAnswers.filter((a) => a.status === 503);
    assert.ok(refused.length >= 3_000 - 6 - 64 - 120, `${refused.length} refused`);
    assert.ok(p95(refused.map((a) => a.ms)) < 4_500, 'the tries beyond 64 waiting are refused at once, the waiting ones after 4 s at most');
    assert.ok(p95(checks) < 50, `session checks p95 ${p95(checks)} ms`);
}));

test('100 addresses with 20 failing tries each: every answer within 12 s', (t) => measured(t, async () => {
    const { post } = setUp(t);
    const answers = await Promise.all(Array.from({ length: 2_000 }, (_, i) => post(`192.0.2.${i % 100}`, `n${Math.floor(i / 100) % 4}`, 'wrong')));
    assert.ok(answers.every((a) => (a.status === 400 || a.status === 503) && a.ms < 12_000));
    assert.ok(answers.some((a) => a.status === 400));
}));

test('the forgot page with its brake full, 500 requests a second with new inputs for 10 s: the event loop and the session checks unhurt', async (t) => {
    const brakes = new Brakes(() => {}, { sweepEvery: false });
    const forgotMap = brakes.map('forgot');
    for (let i = 0; i < MAX_KEYS; i++) {
        const slot = forgotMap.take(`203.0.113.${i % 250}\nfull-${i}`, 'x');
        if (!isRefused(slot)) slot.fail();
    }
    const { file, check, forgot } = setUp(t, brakes);
    for (const [k, v] of [['module.email.enabled', 'true'], ['module.email.smtpHost', '127.0.0.1'], ['module.email.smtpPort', '9'],
        ['module.email.smtpSecurity', 'none'], ['module.email.fromAddress', 'a@b.test']] as const) setting(file, k, v);
    const delay = monitorEventLoopDelay({ resolution: 5 });
    delay.enable();
    const answers: (Promise<Response> | Response)[] = [];
    const checks: number[] = [];
    // one request every 2 ms, as they would arrive, and a session check every 50 ms. At most one request a turn: a
    // loop that falls behind (a slow or shared runner) sends fewer a second and takes longer, never several in one
    // turn, so the delay measured is that of one request's step and not the generator's
    const started = performance.now();
    let nextCheck = 0;
    while (answers.length < 5_000) {
        if (performance.now() - started >= answers.length * 2) answers.push(forgot(`new-input-${answers.length}`));
        if (performance.now() - started >= nextCheck) {
            checks.push(await check());
            nextCheck += 50;
        }
        await sleep(1);
    }
    const seconds = (performance.now() - started) / 1_000;
    const statuses = await Promise.all(answers.map(async (a) => (await a).status));
    delay.disable();
    assert.ok(statuses.every((s) => s === 200), 'each the confirmation');
    assert.ok(forgotMap.size <= MAX_KEYS);
    const p99 = delay.percentile(99) / 1e6;
    t.diagnostic(`${Math.round(5_000 / seconds)} forgot requests a second over ${seconds.toFixed(1)} s, event-loop delay p99 ${p99.toFixed(1)} ms`);
    // 7 to 10 ms on a fast machine, up to 22 ms on a busy CI runner; a password hash on the loop would hold it for 50 ms.
    // A scan of all keys per request is what signin-brake.test.ts catches
    assert.ok(p99 < 40, `event-loop delay p99 ${p99} ms`);
    assert.ok(p95(checks) < 50, `session checks p95 ${p95(checks)} ms`);
});
