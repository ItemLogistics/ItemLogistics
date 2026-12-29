// The serial numbers of an item's pieces (#10), for Admin and Manager, and the condition of a piece, for Staff too; the rules are in stock/unit-edit.ts:
//   POST /api/inventory/units/add      {itemId, serialNumber, sameOnEvery, raise}
//        {id, serialNumber, quantity, active}, and restored: true for a removed number that is back. assetNumber: the additional number
//        the piece kept, or null, only while that module is on (#457). condition: the one it kept, or null, only while there is one (#455). outWithout: the open records
//        without a serial number that may be about this piece, each {recordId, holder, quantity}, in check with check: true and
//        the name of the place as its holder, with comesBack: true a part that a client gives back; units/link (book-routes.ts) says that one is
//   POST /api/inventory/units/rename   {id, serialNumber, sameOnEvery}   {id, serialNumber}
//   POST /api/inventory/units/remove   {id, gone}                        {quantity, active}
//   POST /api/inventory/units/asset    {id, number}                      {id, assetNumber}
//        the additional number (#457, stock/asset-number.ts), null once it is cleared; refused with a text while its module is off
//   POST /api/inventory/units/condition {id, conditionId}               {id, condition: {id, name}}
//        the condition (#455, stock/unit-condition.ts); conditionId null clears it, and condition is null then
// booking.ts has what every booking checks. A question is 409 {"error": text, "ask": ..., "quantity": ...}, and nothing is
// written. The same request with every answer given so far goes on:
//   product    probably the number of the product                      sameOnEvery: true
//   quantity   more numbers than pieces; quantity: what it would be    raise: true
//   back       a piece that left the quantity is back; quantity: same  raise: true or false
import type { Hono } from 'hono';
import type { DbAccess } from '../../lib/db-access.ts';
import type { Log } from '../../signin/store.ts';
import { setAssetNumber } from '../../stock/asset-number.ts';
import { setCondition } from '../../stock/unit-condition.ts';
import { addSerial, removeSerial, renameSerial } from '../../stock/unit-edit.ts';
import type { Texts } from '../texts/catalog.ts';
import { bookingRoutes, STAFF, WRITERS } from './booking.ts';

const ADD = { itemId: 'int', serialNumber: 'string?', sameOnEvery: 'bool?', raise: 'bool?' } as const;
const RENAME = { id: 'int', serialNumber: 'string?', sameOnEvery: 'bool?' } as const;
// Whether the piece is gone changes the quantity, so a request must say it
const REMOVE = { id: 'int', gone: { type: 'bool', required: true } } as const;
// An empty number clears it, so a request must say it
const ASSET = { id: 'int', number: { type: 'string', required: true } } as const;
// null clears it. A request that does not say it asks for none there is (0), and is refused
const CONDITION = { id: 'int', conditionId: { type: 'int?', default: 0 } } as const;

export function registerUnitRoutes(app: Hono, db: DbAccess | null, texts: Texts, now: () => number, log: Log): void {
    const route = bookingRoutes(app, db, texts, now, log);
    route('/api/inventory/units/add', WRITERS, ADD, (change, input) => {
        const { restored, outWithout, ...added } = addSerial(change, input);
        return {
            ...added, ...(restored ? { restored } : {}),
            ...(outWithout.length === 0 ? {} : { outWithout: outWithout.map(({ check, ...record }) => ({ ...record, ...(check ? { check } : {}) })) }),
        };
    });
    route('/api/inventory/units/rename', WRITERS, RENAME, renameSerial);
    route('/api/inventory/units/remove', WRITERS, REMOVE, (change, input) => removeSerial(change, input.id, input.gone));
    route('/api/inventory/units/asset', WRITERS, ASSET, setAssetNumber);
    route('/api/inventory/units/condition', STAFF, CONDITION, (change, input) => {
        const { id, condition } = setCondition(change, input);
        return { id, condition: condition === null ? null : { ...condition } };
    });
}
