// Ports for test servers that are stopped and started again on the same port, or named before anything listens there, so
// that port 0 (any free one) does not do. From a wide range below the one the system hands out itself, begun at a random
// place, so that several test runs on one machine do not take each other's.
import { randomInt } from 'node:crypto';

const FIRST = 20_000, COUNT = 10_000;

/** 100 ports to try, one after the other. */
export function* portsToTry(): Generator<number> {
    const start = randomInt(COUNT);
    for (let i = 0; i < 100; i++) yield FIRST + ((start + i) % COUNT);
}
