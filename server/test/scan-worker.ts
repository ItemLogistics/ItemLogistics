// One of several threads that send the same lists at the same time, each with its own connections (stock-scan-requests.test.ts).
import { workerData } from 'node:worker_threads';
import { bookStock } from '../src/stock/change.ts';
import { bookList, discardUnlessBooked } from '../src/stock/move.ts';
import { accessTo, joinPlace, type At } from './any-db.ts';
import { list, row } from './scan-helpers.ts';
import { LONG_WRITE_MS } from './step7-helpers.ts';
import { ALEX, english } from './stock-helpers.ts';

const { file, folder, item, ids, ask, start, out } = workerData as { file: At; folder: string; item: number; ids: string[]; ask: boolean; start: SharedArrayBuffer; out: SharedArrayBuffer };
joinPlace(file, folder);
const access = accessTo(file), gate = new Int32Array(start), answers = new Int32Array(out);
Atomics.add(gate, 1, 1);
Atomics.wait(gate, 0, 0);
for (const [i, id] of ids.entries()) {
    // 1: booked, 2: discarded or refused as discarded
    answers[i] = await bookStock(access, ALEX, english, Date.now, (c) =>
        (ask ? discardUnlessBooked(c, id) !== null : bookList(c, list([row(item)], { requestId: id, to: 'Anna' })).rows === 1) ? 1 : 2,
    { request: { deadlineMs: LONG_WRITE_MS }, batch: true }).catch((error: Error) => error.message === 'This list was discarded.' ? 2 : 3);
}
