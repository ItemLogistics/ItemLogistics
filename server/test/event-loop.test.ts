// lib/event-loop.ts (#65 step 9): inTurns and sortInTurns give what a plain loop and sortBy give, with the event loop
// free on the way; so are a file and a large page while they are sent.
import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import { ascending, descending, sortBy } from '../src/lib/collate.ts';
import { csvDownload } from '../src/lib/csv.ts';
import { inTurns, sortInTurns, turn } from '../src/lib/event-loop.ts';
import { partsResponse } from '../src/pages/html.ts';
import { rounds } from './report-helpers.ts';

test('sortInTurns: the order of sortBy, equal rows as they came, for every size around a run', async () => {
    for (const size of [0, 1, 2, 999, 1000, 1001, 2000, 2001, 3500, 10_007]) {
        const rows = Array.from({ length: size }, (_, i) => ({ i, a: (i * 7919) % 13, b: BigInt((i * 31) % 7) }));
        const by = [(x: { a: number }, y: { a: number }) => descending(x.a, y.a), (x: { b: bigint }, y: { b: bigint }) => ascending(x.b, y.b)] as const;
        assert.deepEqual(await sortInTurns(rows.values(), ...by), sortBy(rows, ...by), String(size));
    }
});

test('inTurns takes every row in order; both leave the event loop free', async () => {
    const rows = Array.from({ length: 10_000 }, (_, i) => i);
    const taken: number[] = [];
    assert.ok(await rounds(() => inTurns(rows, (row) => void taken.push(row))) >= 10);
    assert.deepEqual(taken, rows);
    assert.ok(await rounds(() => sortInTurns(rows, descending)) >= 20);
});

test('of several at work at once one goes on per round, in turn', async () => {
    const steps: string[] = [];
    const work = async (name: string): Promise<void> => {
        for (let i = 0; i < 3; i++) {
            await turn();
            steps.push(name);
        }
    };
    assert.ok(await rounds(() => Promise.all(['a', 'b', 'c'].map(work))) >= 8);
    assert.deepEqual(steps, ['a', 'b', 'c', 'a', 'b', 'c', 'a', 'b', 'c']);
    // and after a pause it starts again
    await work('d');
    assert.equal(steps.length, 12);
});

test('a file and a page are sent with the event loop free before each part, however fast they are read', async () => {
    const app = new Hono();
    app.get('/file', (c) => csvDownload(c, 'a.csv', Array.from({ length: 50 }, () => 'a\n')));
    app.get('/page', (c) => partsResponse(c, Array.from({ length: 50 }, () => new Uint8Array(1))));
    for (const path of ['/file', '/page']) {
        const response = await app.request(path);
        assert.ok(await rounds(() => response.arrayBuffer()) >= 50, path);
    }
});
