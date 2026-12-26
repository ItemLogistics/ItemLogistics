// The upload of tools/release-sites.mjs on a slow line, over http and https: it goes on as long as something moves, however long
// that takes, and gives up when nothing moves any more.
import assert from 'node:assert/strict';
import { createServer as http } from 'node:http';
import { createServer as https } from 'node:https';
import { describe, test } from 'node:test';
import { addressCertificate } from '../../server/test/tls-helpers.ts';
import { upload } from '../../tools/release-sites.mjs';

// What the system holds of a connection, some 10 MiB, is on its way when the last piece is written. The receiver takes 5 MiB in a second
// at most, so that is 2 seconds without a sign, and more on a busy computer; the whole file takes 9.6 seconds at least.
const BODY = Buffer.alloc(48 * 1024 * 1024, 'x');
const STILL = 4000;

/** A receiver that reads a piece, waits, and reads on; after `stop` bytes it reads nothing more. */
async function receiver(t, secure, { stop = Infinity } = {}) {
    const seen = { bytes: 0 };
    const take = (req, res) => {
        req.on('data', (part) => {
            const before = seen.bytes;
            seen.bytes += part.length;
            if (seen.bytes >= stop) return void req.pause();
            if (Math.floor(seen.bytes / 2 ** 20) === Math.floor(before / 2 ** 20)) return;
            req.pause();
            setTimeout(() => req.resume(), 200);
        }).on('error', () => {}).on('end', () => res.writeHead(201).end('taken'));
    };
    const pair = secure ? addressCertificate('127.0.0.1') : {};
    const server = secure ? https(pair, take) : http(take);
    await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
    t.after(() => { server.closeAllConnections(); server.close(); });
    return { seen, url: `${secure ? 'https' : 'http'}://127.0.0.1:${server.address().port}/file`, tls: secure ? { ca: pair.cert } : {} };
}

describe('the upload of a file', { concurrency: true }, () => {
    for (const secure of [false, true]) {
        const name = secure ? 'https' : 'http';
        test(`${name}: a slow upload goes on for much longer than the time in which something has to move`, async (t) => {
            const { seen, url, tls } = await receiver(t, secure);
            const start = Date.now();
            const answer = await upload(url, { method: 'POST', headers: {}, body: BODY, still: STILL, ...tls });
            assert.deepEqual([answer.status, answer.ok, String(answer.data), seen.bytes], [201, true, 'taken', BODY.length]);
            assert.ok(Date.now() - start > 2 * STILL, `${Date.now() - start} ms`);
        });

        test(`${name}: an upload of which nothing moves any more ends`, async (t) => {
            const { url, tls } = await receiver(t, secure, { stop: 2 ** 20 });
            await assert.rejects(upload(url, { method: 'POST', headers: {}, body: BODY, still: STILL, ...tls }), { code: 'ETIMEDOUT' });
        });
    }
});
