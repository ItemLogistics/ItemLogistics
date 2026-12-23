// A clock that stands still while the computer does. The computer that runs the tests sometimes gets no turn for
// seconds; by the clock on the wall every answer that was open then took as long. For an upper bound ("answered within
// 10 s") only the time in which the computer worked counts.
//
//   const steady = await steadyClock();
//   steady.now()              milliseconds, like performance.now(), without the time the computer stood still
//   steady.watch()            starts a stopwatch: () => { wall, steady, stood }, in milliseconds; stood says that the
//                             computer stood still in between, for STOOD_MS or more
//
// A thread of its own looks at the wall clock every TICK_MS and counts at most STEP_MS of what went by since. A busy
// main thread does not hold it up, so an answer that takes long while the computer works counts in full. Only for upper
// bounds: a lower bound ("not before 9 s") belongs on the wall clock, as a program's timers run on it.
import { Worker, isMainThread, workerData } from 'node:worker_threads';

export const TICK_MS = 50, STEP_MS = 200, STOOD_MS = 1000;
const MARK = 'steady-clock';
// The cells: how often it was written (odd while it is), the time counted, and the wall time it was counted at, both in
// microseconds. The wall time is hrtime, which all threads of a process share
const WRITES = 0, COUNTED = 1, AT = 2;
const wallUs = () => process.hrtime.bigint() / 1000n;
const step = us => (us < BigInt(STEP_MS) * 1000n ? us : BigInt(STEP_MS) * 1000n);

if (!isMainThread && workerData?.[MARK]) {
    const cells = new BigInt64Array(workerData[MARK]), sleeper = new Int32Array(new SharedArrayBuffer(4));
    let counted = 0n, at = wallUs();
    for (;;) {
        const now = wallUs();
        counted += step(now - at);
        at = now;
        Atomics.add(cells, WRITES, 1n);
        Atomics.store(cells, COUNTED, counted);
        Atomics.store(cells, AT, at);
        Atomics.add(cells, WRITES, 1n);
        Atomics.notify(cells, WRITES);
        Atomics.wait(sleeper, 0, 0, TICK_MS);
    }
}

let started;
// One thread per process; it does not keep the process alive
export const steadyClock = () => (started ??= start());

async function start() {
    const cells = new BigInt64Array(new SharedArrayBuffer(24));
    const worker = new Worker(new URL(import.meta.url), { workerData: { [MARK]: cells.buffer }, execArgv: [] });
    await new Promise((resolve, reject) => {
        worker.once('error', reject);
        const look = () => (Atomics.load(cells, WRITES) >= 2n ? resolve() : setTimeout(look, 5));
        look();
    });
    worker.unref();
    const now = () => {
        for (;;) {
            const before = Atomics.load(cells, WRITES), counted = Atomics.load(cells, COUNTED), at = Atomics.load(cells, AT);
            // The thread counts the rest the same way at its next look, so the clock never goes back
            if (before % 2n === 0n && Atomics.load(cells, WRITES) === before) return Number(counted + step(wallUs() - at)) / 1000;
        }
    };
    return {
        now,
        watch() {
            const wall = performance.now(), from = now();
            return () => {
                const steady = now() - from, took = { wall: performance.now() - wall, steady }; // steady lies within wall
                return { ...took, stood: took.wall - took.steady >= STOOD_MS };
            };
        },
    };
}
