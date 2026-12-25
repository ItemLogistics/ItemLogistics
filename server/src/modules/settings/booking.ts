// The handlers of the Settings page that write to the stock tables (#65 step 11): locations, number templates, single fields
// of an item. Each is one stock change (stock/change.ts), and a rule that says no is the message the visitor gets.
import { whoOf } from '../../audit/who.ts';
import { bookingTime } from '../../lib/guard.ts';
import { bookStock, Refused, type StockChange } from '../../stock/change.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { done, failed, jsonAnswer } from './answer.ts';
import type { Request } from './types.ts';

const book = <T>(r: Request, body: (change: StockChange) => T): Promise<T> =>
    bookStock(r.deps.db!, whoOf(r.c), r.t, r.deps.now, body, { request: bookingTime(r.c) });

/** What a refused change answers; any other error goes on. */
async function orRefused(change: Promise<Response>, answer: (error: Refused) => Response): Promise<Response> {
    try {
        return await change;
    } catch (error) {
        if (error instanceof Refused) return answer(error);
        throw error;
    }
}

/** A form of a tab: back to it with the green message body gives, or the red one of a rule. */
export const bookForm = (r: Request, tab: string, body: (change: StockChange) => string): Promise<Response> =>
    orRefused(book(r, body).then((text) => done(tab, text)), (error) => failed(tab, error.message));

type Fields = { readonly [key: string]: Json };
/** A click in a list, sent by a script. The answer also has the fields body gives, or a refusal those of refused. */
export const bookClick = (r: Request, body: (change: StockChange) => Fields | void, refused: (error: Refused) => Fields = () => ({})): Promise<Response> =>
    orRefused(book(r, body).then((more) => jsonAnswer({ success: true, ...more })), (error) => jsonAnswer({ success: false, error: error.message, ...refused(error) }));
