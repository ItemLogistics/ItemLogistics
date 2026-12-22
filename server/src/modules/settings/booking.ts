// The handlers of the Settings page that write to the stock tables (#65 step 11): locations, number templates, single fields
// of an item. Each is one stock change (stock/change.ts), and a rule that says no is the message the visitor gets.
import { bookingTime } from '../../lib/guard.ts';
import { bookStock, Refused, type StockChange } from '../../stock/change.ts';
import { done, failed, jsonAnswer } from './answer.ts';
import type { Request } from './types.ts';

const book = <T>(r: Request, body: (change: StockChange) => T): Promise<T> =>
    bookStock(r.deps.db!, { id: r.visitor.id, username: r.visitor.username }, r.t, r.deps.now, body, { request: bookingTime(r.c) });

/** What a refused change answers; any other error goes on. */
async function orRefused(change: Promise<Response>, answer: (message: string) => Response): Promise<Response> {
    try {
        return await change;
    } catch (error) {
        if (error instanceof Refused) return answer(error.message);
        throw error;
    }
}

/** A form of a tab: back to it with the green message body gives, or the red one of a rule. */
export const bookForm = (r: Request, tab: string, body: (change: StockChange) => string): Promise<Response> =>
    orRefused(book(r, body).then((text) => done(tab, text)), (message) => failed(tab, message));

/** A click in a list of items, sent by a script. */
export const bookClick = (r: Request, body: (change: StockChange) => void): Promise<Response> =>
    orRefused(book(r, body).then(() => jsonAnswer({ success: true })), (error) => jsonAnswer({ success: false, error }));
