// A route that books (#65 step 10): what the bookings of items, kits and maintenance have in common. The front checks
// the sign-in, the role and the token first (front/visitor.ts, front/token.ts). Here, in order:
//   1. the database and the role (lib/guard.ts), then a switch of the route beside its module's (isThere): 404 without a
//      body while it is off, as for a number in the address that is none; the module itself was asked before (lib/module-guard.ts). Then who books (visitor.ts): without
//      a readable user 503, nothing is booked
//   2. the body: one over MAX_BYTES 413 without being parsed; the JSON null 400 empty; one that cannot be read, or has a field of the wrong type, 400 {"error": ...}
//      (#80, was a 500)
//   3. the booking (src/stock) in one transaction: its answer as JSON, or 200 without a body. A rule that says no answers
//      400 with its text as text/plain, and one that asks first 409 (unit-routes.ts, book-routes.ts, stock/seal-rules.ts); a database busy or held back to the
//      end answers 503, nothing booked; so does a request sent on more than 12 s ago, or without that time (guard.ts bookingTime)
import type { Context, Hono } from 'hono';
import { whoOf } from '../../audit/who.ts';
import type { Db } from '../../db/db.ts';
import { empty, jsonError, ok, routeInt } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { bookingTime, refused } from '../../lib/guard.ts';
import { bindBody, isJsonNull, type Bound, type Fields } from '../../lib/json-body.ts';
import { errorText } from '../../log.ts';
import { isBusy, type Log } from '../../signin/store.ts';
import { bookStock, Question, Refused, type SealAsked, type StockChange } from '../../stock/change.ts';
import { language, user } from '../../visitor.ts';
import type { Texts } from '../texts/catalog.ts';

export const WRITERS = ['Admin', 'Manager'];
export const STAFF = [...WRITERS, 'Staff'];

/** Far more than a page sends: the longest body is the count of a kit, less than 60 bytes for each of its consumables. */
export const MAX_BYTES = 64 * 1024;

export interface BookingOptions {
    /** false while a switch of its own turns the route off (the count of kits) */
    readonly isThere?: (db: Db) => boolean;
    /** Several bookings in one request: one push for all of them (stock/change.ts) */
    readonly batch?: boolean;
    /** The most bytes of the body, for a route whose list is longer than that of a page */
    readonly maxBytes?: number;
}

/**
 * The route of one booking: book answers with the JSON of the answer, or nothing for an empty one. id: the number in an address with :id, else 0.
 * lang: the language of the change, for a day in a text.
 */
export type BookingRoute = <F extends Fields>(path: string, roles: readonly string[], fields: F,
    book: (change: StockChange, input: Bound<F>, id: number, lang: string) => Json | void, options?: BookingOptions) => void;

/** Adds booking routes to the app. */
export const bookingRoutes = (app: Hono, db: DbAccess | null, texts: Texts, now: () => number, log: Log): BookingRoute =>
    (path, roles, fields, book, { isThere, batch = false, maxBytes = MAX_BYTES } = {}) => void app.post(path, async (c) => {
        const stop = refused(c, db, roles);
        if (stop !== null) return stop;
        const number = c.req.param('id'), id = number === undefined ? 0 : routeInt(number);
        if (id === null || (isThere !== undefined && !db!.read(isThere))) return empty(c, 404);
        const visitor = user(c);
        if (visitor === null) {
            log('error', 'a booking without a readable user was not made', { path: c.req.path });
            return empty(c, 503);
        }
        const lang = language(c), t = texts.translator(lang);
        // Hono keeps the bytes for the two reads below. Parsing holds up every other request, so a large body never gets there
        if ((await c.req.arrayBuffer()).byteLength > maxBytes) return jsonError(c, 413, t('The request is not valid.'));
        if (await isJsonNull(c)) return empty(c, 400);
        const input = await bindBody(c, { fields, onError: 'json' }, t);
        if (input instanceof Response) return input;
        try {
            const answer = await bookStock(db!, whoOf(c), t, now, (change) => book(change, input, id, lang), { request: bookingTime(c), batch });
            return answer === undefined ? empty(c, 200) : ok(c, answer);
        } catch (error) {
            if (error instanceof Question) return ok(c, {
                error: error.message, ask: error.ask, ...(error.quantity === undefined ? {} : { quantity: error.quantity }),
                ...(error.choices === undefined ? {} : { choices: error.choices.map((choice) => ({ ...choice })) }),
                ...(error.which === undefined ? {} : { pieces: error.which.pieces.map((piece) => ({ ...piece })), ...(error.which.must ? { must: true } : {}) }),
                ...(error.seal === undefined ? {} : { seal: sealJson(error.seal) }),
            }, 409);
            if (error instanceof Refused) return refusal(c, error.message);
            if (!isBusy(error)) throw error;
            log('warn', 'a booking was not made in time', { path: c.req.path, error: errorText(error) });
            return jsonError(c, 503, t('The data is in use right now. Nothing was booked. Try again.'));
        }
    });

/** The seal a refusal is about, with the check places to choose from when it asks for one. */
export const sealJson = ({ places, ...seal }: SealAsked): Json => ({ ...seal, ...(places === undefined ? {} : { places: places.map((place) => ({ ...place })) }) });

/** Results.Text(message, "text/plain") with 400: the item window and the Terminal show the body as it is. */
export const refusal = (c: Context, message: string): Response => c.body(message, 400, { 'Content-Type': 'text/plain' });
