// The bookings of one item (#65 step 10a), answered as the .NET handlers answered them (Program.cs before 10a; recorded in
// tests/contract/expected), and the two that only the item window's page handlers had:
//   POST /api/inventory/checkout    Admin, Manager, Staff   {itemId, checkedOutBy, quantity, notes, clientId, jobNumber}
//   POST /api/inventory/checkin     Admin, Manager, Staff   {recordId, notes}
//   POST /api/inventory/lost        Admin, Manager          {recordId, notes}
//   POST /api/inventory/found       Admin, Manager          {recordId, notes}
//   POST /api/inventory/writeoff    Admin, Manager          {recordId, notes}
//   POST /api/inventory/consume     Admin, Manager, Staff   {itemId, quantity, notes, jobNumber, clientId}
//   POST /api/inventory/restock     Admin, Manager          {itemId, quantity, notes}
//   POST /api/inventory/move        Admin, Manager, Staff   {itemId, locationId}: the usual place of the item (step 10c)
// The .NET app checks the sign-in, the role and the token, then forwards. Here, in order:
//   1. the database and the role (lib/guard.ts), then who books (visitor.ts): without a readable user 503, nothing is booked
//   2. the body: the JSON null 400 empty; one that cannot be read, or has a field of the wrong type, 400 {"error": ...}
//      (#80, was a 500)
//   3. the booking (src/stock) in one transaction: the record, or 200 without a body for consume, restock and move. A rule
//      that says no answers 400 with its text as text/plain; a database busy or held back to the end answers 503, nothing
//      booked; so does a request sent on more than 12 s ago, or without that time (guard.ts bookingTime)
import type { Context, Hono } from 'hono';
import { empty, jsonError, ok } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { bookingTime, refused } from '../../lib/guard.ts';
import { bindBody, isJsonNull, type Bound, type Fields } from '../../lib/json-body.ts';
import { errorText } from '../../log.ts';
import { isBusy, type Log } from '../../signin/store.ts';
import { bookStock, Refused, type StockChange } from '../../stock/change.ts';
import { consume, restock } from '../../stock/consume.ts';
import { recordJson } from '../../stock/dto.ts';
import { moveItem } from '../../stock/item-location.ts';
import { checkIn, checkOut, markFound, markLost, writeOff, type Booked } from '../../stock/records.ts';
import { language, user } from '../../visitor.ts';
import type { Texts } from '../texts/catalog.ts';

const WRITERS = ['Admin', 'Manager'];
const STAFF = [...WRITERS, 'Staff'];

const CHECKOUT = { itemId: 'int', checkedOutBy: 'string?', quantity: 'int', notes: 'string?', clientId: 'int?', jobNumber: 'string?' } as const;
const RECORD = { recordId: 'int', notes: 'string?' } as const;
const CONSUME = { itemId: 'int', quantity: 'int', notes: 'string?', jobNumber: 'string?', clientId: 'int?' } as const;
const RESTOCK = { itemId: 'int', quantity: 'int', notes: 'string?' } as const;
const MOVE = { itemId: 'int', locationId: 'int' } as const;

const recordOf = ({ record, item }: Booked): Json => recordJson(record, item.name);

export function registerBookRoutes(app: Hono, db: DbAccess | null, texts: Texts, now: () => number, log: Log): void {
    // book answers with the JSON of the answer, or null for an empty one
    const route = <F extends Fields>(action: string, roles: readonly string[], fields: F,
        book: (change: StockChange, input: Bound<F>) => Json): void => {
        app.post(`/api/inventory/${action}`, async (c) => {
            const stop = refused(c, db, roles);
            if (stop !== null) return stop;
            const visitor = user(c);
            if (visitor === null) {
                log('error', 'a booking without a readable user was not made', { path: c.req.path });
                return empty(c, 503);
            }
            const t = texts.translator(language(c));
            if (await isJsonNull(c)) return empty(c, 400);
            const input = await bindBody(c, { fields, phase: 'handler', onError: 'json' }, t, () => null);
            if (input instanceof Response) return input;
            try {
                const answer = await bookStock(db!, visitor, t, now, (change) => book(change, input), { request: bookingTime(c) });
                return answer === null ? empty(c, 200) : ok(c, answer);
            } catch (error) {
                if (error instanceof Refused) return refusal(c, error.message);
                if (!isBusy(error)) throw error;
                log('warn', 'a booking was not made in time', { path: c.req.path, error: errorText(error) });
                return jsonError(c, 503, t('The data is in use right now. Nothing was booked. Try again.'));
            }
        });
    };

    route('checkout', STAFF, CHECKOUT, (change, input) => recordOf(checkOut(change, input)));
    route('checkin', STAFF, RECORD, (change, input) => recordOf(checkIn(change, input.recordId, input.notes)));
    route('lost', WRITERS, RECORD, (change, input) => recordOf(markLost(change, input.recordId, input.notes)));
    route('found', WRITERS, RECORD, (change, input) => recordOf(markFound(change, input.recordId, input.notes)));
    route('writeoff', WRITERS, RECORD, (change, input) => recordOf(writeOff(change, input.recordId, input.notes)));
    route('consume', STAFF, CONSUME, (change, input) => {
        consume(change, input);
        return null;
    });
    route('restock', WRITERS, RESTOCK, (change, input) => {
        restock(change, input);
        return null;
    });
    route('move', STAFF, MOVE, (change, input) => {
        moveItem(change, input.itemId, input.locationId);
        return null;
    });
}

/** Results.Text(message, "text/plain") with 400: the item window and the Terminal show the body as it is. */
const refusal = (c: Context, message: string): Response => c.body(message, 400, { 'Content-Type': 'text/plain' });
