// The clock that stands still with the computer (lib/steady-clock.mjs). A stopped process stands for the stopped
// computer: all its threads get no turn, and its wall clock goes on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { STOOD_MS, steadyClock } from './lib/steady-clock.mjs';

const clock = await steadyClock();

test('it goes on like the wall clock, never faster and never back', async () => {
    const took = clock.watch();
    let last = clock.now();
    for (const end = last + 500; last < end;) {
        const now = clock.now();
        assert.ok(now >= last, `${now} after ${last}`);
        last = now;
        await sleep(1);
    }
    const { wall, steady } = took();
    assert.ok(steady >= 500 && steady <= wall + 1, `${steady} of ${wall} ms`);
});

test('it goes on while the main thread is busy', () => {
    const end = clock.now() + 1000, limit = performance.now() + 60_000;
    while (clock.now() < end && performance.now() < limit);
    assert.ok(clock.now() >= end);
});

test('one thread for a process, however often it is asked for', async () => {
    assert.equal(await steadyClock(), clock);
});

test('a standstill is not counted, and the stopwatch says so; the process ends by itself', async t => {
    const code = `import { steadyClock } from ${JSON.stringify(new URL('./lib/steady-clock.mjs', import.meta.url).href)};
        const { watch } = await steadyClock(), took = watch();
        console.log('running');
        process.stdin.once('data', () => { console.log(JSON.stringify(took())); process.stdin.destroy(); });`;
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['pipe', 'pipe', 'inherit'] });
    t.after(() => child.kill('SIGKILL'));
    const ended = once(child, 'exit'), lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    assert.equal((await lines.next()).value, 'running');
    child.kill('SIGSTOP');
    await sleep(3000);
    child.stdin.write('now\n');
    child.kill('SIGCONT');
    const { wall, steady, stood } = JSON.parse((await lines.next()).value);
    assert.ok(wall >= 2900, `${wall} ms on the wall clock`);
    assert.ok(wall - steady >= 2 * STOOD_MS, `${steady} of ${wall} ms counted`);
    assert.equal(stood, true);
    assert.deepEqual(await ended, [0, null]);
});
