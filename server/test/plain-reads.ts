// What a timing test measures itself against (#50): reads that go past the way of the server to its database (src/db, src/postgres), so that a
// loss of speed there does not make the yardstick longer as well. With PostgreSQL they take the same steps, from this thread to another one, from
// there to the database and back, so a busy computer holds them up as much.
import { createRequire } from 'node:module';
import { MessageChannel, receiveMessageOnPort, Worker } from 'node:worker_threads';
import { placeAt, type At } from '../src/db/place.ts';
import { openDb } from './any-db.ts';

const THREAD = `const { port, signal, pg, place } = require('node:worker_threads').workerData, client = new (require(pg).Client)(place);
client.on('error', () => {});
const open = client.connect();
port.on('message', async (sql) => {
    let answer;
    try { await open; answer = { rows: (await client.query({ text: sql, rowMode: 'array' })).rows }; } catch (error) { answer = { error: String(error) }; }
    port.postMessage(answer);
    Atomics.add(signal, 0, 1);
    Atomics.notify(signal, 0);
});`;

/** read gives the number of rows of a statement that both databases know as it stands; close when the test is done. */
export function plainReads(at: At): { readonly read: (sql: string) => number; readonly close: () => void } {
    const place = placeAt(at);
    if (place.kind === 'sqlite') {
        const db = openDb(place, { readOnly: true });
        return { read: (sql) => db.prepare(sql).all().length, close: () => db.close() };
    }
    const { port1, port2 } = new MessageChannel(), signal = new Int32Array(new SharedArrayBuffer(4)), { host, port, database, user } = place;
    const thread = new Worker(THREAD, { eval: true, env: {}, transferList: [port2], workerData: { port: port2, signal, pg: createRequire(import.meta.url).resolve('pg'), place: { host, port, database, user } } });
    thread.unref();
    const read = (sql: string): number => {
        const seen = Atomics.load(signal, 0);
        port1.postMessage(sql);
        Atomics.wait(signal, 0, seen, 15_000);
        const { rows, error } = (receiveMessageOnPort(port1) as { message: { rows?: unknown[]; error?: string } } | undefined)?.message ?? { error: 'no answer within 15 s' };
        if (rows === undefined) throw new Error(error);
        return rows.length;
    };
    return { read, close: () => { port1.close(); void thread.terminate(); } };
}
