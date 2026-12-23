// standstill.mjs: what the race makes of a computer that stands still for a while, as the CI's sometimes does for seconds.
// Every time that is compared with a limit comes from `clock`, which does not count such a time (contract/lib/steady-clock.mjs).
// The app itself counts it: 12 s after a request came in it books nothing any more and answers 503 (server/src/lib/guard.ts),
// so that nobody is told of a failure that was none. Its client is asked to try again, and `again` does that, but only when the
// computer did stand still meanwhile: a 503 on one that works is an answer the race must not get.
import { isMainThread } from 'node:worker_threads';
import { steadyClock } from '../contract/lib/steady-clock.mjs';

// Only the main thread sends requests; the workers of race.mjs load this file too
export const clock = isMainThread ? await steadyClock() : null;
export const LIMIT_MS = 10_000; // every answer comes within this
export const WAIT_MS = 60_000; // how long a wait for a delivery lasts; it ends when all are there
const TRIES = 5;
const LATE = /The data is in use right now|"DATABASE_BUSY"|Signing in is not possible just now/;
let repeats = 0;
export const repeatedRequests = () => repeats;

// again(send, late): what send() answers, { status, text, ... }, with ms, the longest of its tries by the clock. Sent once
// more, the same request, while late(answer) holds and the computer stood still during it, at most TRIES times more.
export async function again(send, late = r => r.status === 503 && LATE.test(r.text)) {
    let ms = 0;
    for (let tries = 0; ; tries++) {
        const took = clock.watch(), answer = await send(), { steady, stood } = took();
        ms = Math.max(ms, steady);
        if (!stood || tries === TRIES || !late(answer)) return { ...answer, ms };
        repeats++;
    }
}

// request(url, options): fetch with its text read, sent as `again` does
export const request = (url, options) => again(async () => {
    const res = await fetch(url, options);
    return { status: res.status, headers: res.headers, text: await res.text() };
});
