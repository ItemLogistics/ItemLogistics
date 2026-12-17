// The internal key. The .NET app makes a new random key at every start and writes it as the first line to this
// process's stdin: no file, nothing in the environment or on the command line. Every request must carry it in the
// X-Internal-Key header. When stdin closes later, the parent is gone and this process stops.

import { createHash, timingSafeEqual } from 'node:crypto';
import type { Readable } from 'node:stream';

// Visible ASCII without spaces, 32 to 256 characters: 32 random bytes as hex or base64 fit.
const KEY_PATTERN = /^[\x21-\x7e]{32,256}$/;
const MAX_LINE_BYTES = 1024;

export class KeyError extends Error {}

export interface Stdin {
    // The first line, without its line break (\n or \r\n). Rejects with a KeyError.
    readonly key: Promise<string>;
    // Resolves when stdin ends or fails, also before the key has come.
    readonly closed: Promise<void>;
}

// Both listeners are attached at once, so an end that follows the key line closely is not missed.
export function watchStdin(input: Readable, timeoutMs: number): Stdin {
    let chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    let settleKey: (key: string) => void = () => {};
    let failKey: (error: KeyError) => void = () => {};
    const key = new Promise<string>((resolve, reject) => {
        settleKey = resolve;
        failKey = reject;
    });
    // A rejection nobody waits for (the key came, then stdin closed) must not end the process.
    key.catch(() => {});

    const timer = setTimeout(() => fail(`no key on stdin within ${timeoutMs} ms`), timeoutMs);
    timer.unref();

    function fail(message: string): void {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        chunks = [];
        failKey(new KeyError(message));
    }

    input.on('data', (chunk: Buffer | string) => {
        if (settled) return; // after the key: read and ignore, only the end matters
        const data = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
        const end = data.indexOf(0x0a);
        const part = end < 0 ? data : data.subarray(0, end);
        chunks.push(part);
        size += part.length;
        if (size > MAX_LINE_BYTES) return fail('the key line on stdin is too long');
        if (end < 0) return;
        const line = Buffer.concat(chunks).toString('utf8').replace(/\r$/, '');
        chunks = [];
        if (!KEY_PATTERN.test(line)) return fail('the key on stdin must be 32 to 256 visible ASCII characters');
        settled = true;
        clearTimeout(timer);
        settleKey(line);
    });

    const closed = new Promise<void>((resolve) => {
        const done = (): void => {
            fail('stdin closed before the key came');
            resolve();
        };
        input.once('end', done);
        input.once('close', done);
        input.on('error', done);
    });
    input.resume();
    return { key, closed };
}

// Compares in constant time: both sides are hashed first, so neither the content nor the length of the right key can
// be found by timing the answers.
export function keyCheck(expected: string): (given: string | undefined) => boolean {
    const want = createHash('sha256').update(expected, 'utf8').digest();
    return (given) => {
        const got = createHash('sha256').update(given ?? '', 'utf8').digest();
        return timingSafeEqual(want, got) && given !== undefined;
    };
}
