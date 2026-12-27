// One of the two servers of stock-both.test.ts, a process of its own: it books when it reads a line, and says at the end which records it made
// and how often it was refused. Arguments: the place of the database, its data folder, the item, the item with few pieces, how many rounds.
import { once } from 'node:events';
import type { Who } from '../src/audit/who.ts';
import type { Place } from '../src/db/place.ts';
import { bookStock, Refused, type StockChange } from '../src/stock/change.ts';
import { checkIn, checkOut } from '../src/stock/records.ts';
import { accessTo, joinPlace } from './any-db.ts';
import { LONG_WRITE_MS } from './step7-helpers.ts';
import { english } from './stock-helpers.ts';

const [place, folder, name, ...numbers] = process.argv.slice(2) as [string, string, string, ...string[]], at = JSON.parse(place) as Place;
const [item, few, rounds] = numbers.map(Number) as [number, number, number];
joinPlace(at, folder);
const access = accessTo(at), who: Who = { id: 1, username: 'alex', origin: 'page' };
const book = <T>(body: (change: StockChange) => T): Promise<T> => bookStock(access, who, english, Date.now, body, { request: { deadlineMs: LONG_WRITE_MS }, batch: false });
const out = (itemId: number): Promise<number> => book((c) => checkOut(c, { itemId, checkedOutBy: name, quantity: 1, notes: null }).record.id);

console.log('ready');
await once(process.stdin, 'data');
const records: number[] = [], got: number[] = [];
let refused = 0;
for (let round = 0; round < rounds; round++) {
    // Five bookings, after which one piece more is out
    for (const back of [true, true, false]) {
        const record = await out(item);
        records.push(record);
        if (back) await book((c) => void checkIn(c, record, null));
    }
    // Both want the last pieces
    if (round < 10) await out(few).then((record) => got.push(record), (error: unknown) => {
        if (!(error instanceof Refused)) throw error;
        refused++;
    });
}
console.log(JSON.stringify({ records, got, refused }));
process.exit(0);
