// The plain HTTP port (hosting/listen.ts): the address it falls back to, and the limits of the server behind it.
import assert from 'node:assert/strict';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import type { Server } from 'node:http';
import { test } from 'node:test';
import { openListeners, type Listeners } from '../src/hosting/listen.ts';

type Test = { after(fn: () => void): void };

async function open(t: Test, addresses?: readonly string[]): Promise<Listeners> {
    const listeners = await openListeners(() => new Response('here'), { httpPort: 0, ...(addresses === undefined ? {} : { addresses }) }, () => {});
    t.after(() => {
        void listeners.close();
        listeners.closeAllConnections();
    });
    return listeners;
}

test('an address this computer does not have gives way to the next; without a next one it is an error', async (t) => {
    // 2001:db8::/32 is for documentation: no computer has it, whether IPv6 is on or off
    const { httpPort } = await open(t, ['2001:db8::1', '127.0.0.1']);
    assert.equal(await (await fetch(`http://127.0.0.1:${httpPort}/`)).text(), 'here');
    await assert.rejects(open(t, ['2001:db8::1']), /^Error: port 0 cannot be opened \(/);
});

test('the limits: 30 s for the headers, 1 h for a request, 130 s idle, 64 KiB of line and headers', async (t) => {
    const { httpPort } = await open(t, ['127.0.0.1']);
    // Node tells which server a request came to
    let server: Server | undefined;
    const seen = (message: unknown): void => {
        const from = message as { request: { socket: { localPort?: number } }; server: Server };
        if (from.request.socket.localPort === httpPort) server = from.server;
    };
    subscribe('http.server.request.start', seen);
    t.after(() => void unsubscribe('http.server.request.start', seen));
    await (await fetch(`http://127.0.0.1:${httpPort}/`)).text();
    assert.ok(server !== undefined);
    assert.deepEqual([server.headersTimeout, server.requestTimeout, server.keepAliveTimeout], [30_000, 14_400_000, 130_000]);
    // Over 64 KiB the server answers by itself, under it the front does (limits.ts)
    const status = async (size: number): Promise<number> => (await fetch(`http://127.0.0.1:${httpPort}/`, { headers: { 'X-Long': 'a'.repeat(size) } })).status;
    assert.deepEqual([await status(63_000), await status(66_000)], [200, 431]);
});
