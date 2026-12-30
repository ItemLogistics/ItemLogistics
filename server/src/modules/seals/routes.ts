// The seals on cases and servers (#460): what is done with a seal itself (stock/seals.ts). The question at a return is part of the return
// (modules/stock/book-routes.ts and scan-routes.ts), and the seal of a piece is in the answers about that piece (stock/seal-json.ts).
//   GET /api/seals/{id:int}     every signed-in visitor   every seal the piece ever had, the newest first, also of a removed piece: [{id, number, sealedAt,
//        sealedBy, lookedAt, lookedBy}], one that has ended with endedAt, endedBy and outcome (Broken, Opened), the one that is on it now with valid.
//        404 without a body when there is no such piece
// for Admin, Manager and Staff, a booking each (stock/booking.ts):
//   POST /api/seals/put             {requestId, unitId, number, recordId}   the seal; next: true instead of number gives the next free one (stock/seal-number.ts). A piece on the shelf that may be out with others needs recordId, as in a checkout:
//        its record in check, or 0 for the shelf; without it 409 with ask 'where'. The same requestId again books nothing and is a success
//   POST /api/seals/look            {sealId, isIntact, placeId, recordId}   the seal, with inCheck, the check place its piece went to when it is broken. Without
//        isIntact 409 with ask 'seal', and with the places to choose from when the piece would go to one; so without placeId while there are several
//   POST /api/seals/open            {sealId}   the seal, opened
//   POST /api/seals/after-all       {sealId}   the seal: that it is broken was a wrong answer
//   POST /api/seals/wrong-number    {sealId}   200 without a body: the number was a wrong one and is free again
// The seal is as in the answers about its piece: with state, and canTakeBack while the last answer or the number can be taken back.
// All of it is 404 while the module is off.
import type { Hono } from 'hono';
import { ok, empty, routeInt } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { refused, SIGNED_IN } from '../../lib/guard.ts';
import { NO_STORE } from '../../pages/headers.ts';
import type { Log } from '../../signin/store.ts';
import { Refused, type StockChange } from '../../stock/change.ts';
import { once } from '../../stock/scan-requests.ts';
import { sealAnswer, sealsJson } from '../../stock/seal-json.ts';
import { currentSeal, sealOf, sealsOf, type SealNow } from '../../stock/seal-read.ts';
import { intactAfterAll, lookAt, openSeal, putSeal, wrongNumber } from '../../stock/seals.ts';
import { unitById } from '../../stock/units.ts';
import { bookingRoutes, STAFF } from '../stock/booking.ts';
import type { Texts } from '../texts/catalog.ts';

export function registerSealRoutes(app: Hono, db: DbAccess | null, texts: Texts, now: () => number, log: Log): void {
    app.get('/api/seals/:id', (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id'));
        const answer = id === null ? null : db!.read((d) => (unitById(d, id) === null ? null : sealsJson(sealsOf(d, id), currentSeal(d, id)?.id ?? null)));
        for (const [name, value] of Object.entries(NO_STORE)) c.header(name, value);
        return answer === null ? empty(c, 404) : ok(c, answer);
    });

    const route = bookingRoutes(app, db, texts, now, log);
    const answer = ({ db: d, now: at }: StockChange, seal: SealNow): Json => sealAnswer(d, seal, at);
    route('/api/seals/put', STAFF, { requestId: 'string?', unitId: 'int', number: 'string?', next: 'bool?', recordId: 'int?' }, (change, { requestId, unitId, number, next, recordId }) => {
        const { id } = once(change, requestId, `seal ${unitId}`, () => ({ id: putSeal(change, { unitId, number, next: next === true, recordId }).id })), seal = sealOf(change.db, unitId);
        // Sent again after it was opened, found broken or taken back
        if (seal?.id !== id || seal.endedAt !== null) throw new Refused(change.t('This seal number is no longer valid.'));
        return answer(change, seal);
    });
    route('/api/seals/look', STAFF, { sealId: 'int', isIntact: 'bool?', placeId: 'int?', recordId: 'int?' }, (change, input) => {
        const { seal, inCheck } = lookAt(change, input);
        return { ...(answer(change, seal) as object), ...(inCheck === undefined ? {} : { inCheck: { ...inCheck } }) };
    });
    route('/api/seals/open', STAFF, { sealId: 'int' }, (change, { sealId }) => answer(change, openSeal(change, sealId)));
    route('/api/seals/after-all', STAFF, { sealId: 'int' }, (change, { sealId }) => answer(change, intactAfterAll(change, sealId)));
    route('/api/seals/wrong-number', STAFF, { sealId: 'int' }, (change, { sealId }) => wrongNumber(change, sealId));
}
