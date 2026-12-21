// The sign-in page under a flood of failing tries (#65 step 8h, brief 11.4 "Hash turns"), with hashes that only wait
// 50 ms (the time of one PBKDF2 on a server, without its CPU), the account's and the dummy one of an unknown name
// alike, so the test loads no core: one address with 3,000 tries over 600 names beside a second address that signs in
// every 500 ms, and 100 addresses with 20 tries each. Every answer within 12 s, the second address within 1 s, the
// flood beyond 64 waiting refused at once, the session checks unhurt.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { test } from 'node:test';
import { createApp, CULTURE_HEADER, KEY_HEADER } from '../src/app.ts';
import { dbAccess } from '../src/lib/db-access.ts';
import { encodeShell, SHELL_HEADER } from '../src/pages/context.ts';
import { createSessionStore } from '../src/signin/store.ts';
import { sql } from './notify-helpers.ts';
import { assets, shell, texts } from './pages-helpers.ts';
import { signinDb } from './signin-helpers.ts';

const KEY = 'login-load-'.padEnd(43, 'k');
const RIGHT = 'right password';

function setUp(t: { after(fn: () => void): void }) {
    const file = signinDb(t);
    const store = createSessionStore(file);
    const app = createApp(KEY, texts, () => {}, {
        assets, db: dbAccess(file), sessions: store,
        signin: {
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
    return { file, post, check };
}

const p95 = (list: number[]): number => [...list].sort((a, b) => a - b)[Math.floor(list.length * 0.95)]!;

test('one address floods 3,000 tries over 600 names: a second address still signs in within 1 s, every answer within 12 s', async (t) => {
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
});

test('100 addresses with 20 failing tries each: every answer within 12 s', async (t) => {
    const { post } = setUp(t);
    const answers = await Promise.all(Array.from({ length: 2_000 }, (_, i) => post(`192.0.2.${i % 100}`, `n${Math.floor(i / 100) % 4}`, 'wrong')));
    assert.ok(answers.every((a) => (a.status === 400 || a.status === 503) && a.ms < 12_000));
    assert.ok(answers.some((a) => a.status === 400));
});
