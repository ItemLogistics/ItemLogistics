// The internal key between the front and the app behind it (front/start.ts, app.ts), both in this process: random at every
// start, in no file, log or environment. Every request must carry it in the X-Internal-Key header, which the front takes off
// what a client sends (front/addresses.ts), so nothing reaches a route around the checks of the front.

import { createHash, timingSafeEqual } from 'node:crypto';

// Compares in constant time: both sides are hashed first, so neither the content nor the length of the right key can
// be found by timing the answers.
export function keyCheck(expected: string): (given: string | undefined) => boolean {
    const want = createHash('sha256').update(expected, 'utf8').digest();
    return (given) => {
        const got = createHash('sha256').update(given ?? '', 'utf8').digest();
        return timingSafeEqual(want, got) && given !== undefined;
    };
}
