// The bookings of one item (#65 step 10a), answered as the .NET handlers answered them (Program.cs before 10a; recorded in
// tests/contract/expected), and the two that only the item window's page handlers had:
//   POST /api/inventory/checkout    Admin, Manager, Staff   {itemId, checkedOutBy, quantity, notes, clientId, jobNumber, unitId, recordId, serviceId}
//   POST /api/inventory/checkin     Admin, Manager, Staff   {recordId, notes, unitId, sealId, sealIntact, sealPlaceId}
//   POST /api/inventory/checkin/undo   Admin, Manager, Staff   {recordId, checkedInAt, notes, unlink}: a return of the last minutes is taken
//                                   back (#199, stock/reopen.ts); checkedInAt as its answer had it, notes from before it; unlink: the
//                                   return was sent with a unitId the record did not name yet, which it loses again
//   POST /api/inventory/lost        Admin, Manager          {recordId, notes}
//   POST /api/inventory/found       Admin, Manager          {recordId, notes}
//   POST /api/inventory/writeoff    Admin, Manager          {recordId, notes, unitId}: what is lost
//   POST /api/inventory/writeoff/check   Admin, Manager     {recordId, quantity, notes, unitId, placeId, inCheck}: what is in check, without
//                                   calling it lost (#455, stock/write-off.ts). placeId and inCheck: the check place, null for one that is gone,
//                                   and how many the page showed there. Refused when that is not so any more: the same request twice books once
//   POST /api/inventory/writeoff/shelf   Admin, Manager     {unitId, recordId, notes}: a free piece with a number, in the same way
//   POST /api/inventory/consume     Admin, Manager, Staff   {itemId, quantity, notes, jobNumber, clientId}
//   POST /api/inventory/restock     Admin, Manager          {itemId, quantity, notes}
//   POST /api/inventory/move        Admin, Manager, Staff   {itemId, locationId, unitId}: the usual place of the item (step 10c)
//   POST /api/inventory/locations/move   Admin, Manager, Staff   {id, parentId}: a location with what is in it into another one
//                                   (#23); where it is already, nothing is written. Out of every other one only in the settings
//   POST /api/inventory/units/link  Admin, Manager          {id, recordId}: the piece a record is about (#10)
// unitId and id are a piece with a serial number (stock/units.ts). With one, checkout takes it, checkin takes back only it, also
// from a record that names no piece yet, and move gives only it another shelf. While others are out without a number a free piece
// may be one of them: then checkout and writeoff/shelf ask for recordId, 0: it was on the shelf, and move is refused (stock/unit-places.ts). checkin
// of a part in a machine (#11) takes it out.
// checkin of a sealed piece (#460, stock/seal-return.ts) asks (409, ask: seal) whether its seal is intact: sealId says which seal the answer sealIntact is about.
// When it is not, the piece goes into check, at sealPlaceId or at the only check place there is, and the answer has inCheck, that place, at the end. A
// note sent with that answer replaced the one from before, which is notesBefore. A part in a sealed machine is refused (409, ask: openSeal) until the seal of that one is opened, also for lost.
// writeoff and writeoff/check of a record without a number ask (409, ask: which) as long as the item has free pieces with one, because what goes may be
// one of them: unitId says which, 0: none of these, or nobody knows. pieces are those to choose from; must: 0 is no answer.
// Nobody can tell the records of one item in one check place or machine apart, so recordId means any of them there for checkin, lost,
// found, both write-offs and units/link: the answer names the one that was booked (stock/groups.ts). When checkin wrote a note on another one in check, notesBefore is what
// that had until then, for checkin/undo.
// The record of what was written off without being lost has direct: true, at the end.
// The answer is the record, or 200 without a body for consume, restock and both moves; booking.ts has what every booking checks. That
// of units/link names the piece and its record, which is a new one if the record had several pieces.
import type { Hono } from 'hono';
import type { DbAccess } from '../../lib/db-access.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import type { Log } from '../../signin/store.ts';
import type { StockChange } from '../../stock/change.ts';
import { consume, restock } from '../../stock/consume.ts';
import { recordJson } from '../../stock/dto.ts';
import { moveItem } from '../../stock/item-location.ts';
import { putInside } from '../../stock/locations.ts';
import { bookedInstalled } from '../../stock/machine-status.ts';
import { moveUnit } from '../../stock/move-unit.ts';
import { checkOut, linkRecord, markFound, markLost, type Booked } from '../../stock/records.ts';
import { reopen } from '../../stock/reopen.ts';
import { comeBack, type CameBack } from '../../stock/seal-return.ts';
import { serviceJson } from '../../stock/service-read.ts';
import { writeOff, writeOffFromShelf, writeOffInCheck } from '../../stock/write-off.ts';
import type { Texts } from '../texts/catalog.ts';
import { bookingRoutes, STAFF, WRITERS } from './booking.ts';

const CHECKOUT = { itemId: 'int', checkedOutBy: 'string?', quantity: 'int', notes: 'string?', clientId: 'int?', jobNumber: 'string?', unitId: 'int?', recordId: 'int?', serviceId: 'int?' } as const;
const CHECKIN = { recordId: 'int', notes: 'string?', unitId: 'int?', sealId: 'int?', sealIntact: 'bool?', sealPlaceId: 'int?' } as const;
const REOPEN = { recordId: 'int', checkedInAt: 'string?', notes: 'string?', unlink: 'bool?' } as const;
const RECORD = { recordId: 'int', notes: 'string?' } as const;
const WRITEOFF = { ...RECORD, unitId: 'int?' } as const;
const FROM_CHECK = { ...WRITEOFF, quantity: 'int', placeId: 'int?', inCheck: 'int' } as const;
const FROM_SHELF = { unitId: 'int', recordId: 'int?', notes: 'string?' } as const;
const CONSUME = { itemId: 'int', quantity: 'int', notes: 'string?', jobNumber: 'string?', clientId: 'int?' } as const;
const RESTOCK = { itemId: 'int', quantity: 'int', notes: 'string?' } as const;
const MOVE = { itemId: 'int', locationId: 'int', unitId: 'int?' } as const;
const PUT = { id: 'int', parentId: 'int' } as const;
const LINK = { id: 'int', recordId: 'int' } as const;

/** Only a record of a part in a machine (#11), or of one that came out of it, has installed, at the end, and only one of a checkout that belongs to a contract (#461) has service. */
const recordOf = ({ db }: StockChange, { record, item }: Booked): Json => ({ ...(recordJson(record, item.name) as object), ...bookedInstalled(db, record), ...serviceJson(db)(record) });
/**
 * Only the return of a piece that belongs to a kit has kitCheckoutId. That one and the return of a part from a machine (installed)
 * cannot be undone, so the page does not offer it. That of the view Review (modules/scan-views/routes.ts) is the same.
 */
export const returnOf = ({ db }: StockChange, { record, item, notesBefore, inCheck }: CameBack): Json => ({
    ...(recordJson(record, item.name) as object), ...(record.kitCheckoutId === null ? {} : { kitCheckoutId: record.kitCheckoutId }), ...bookedInstalled(db, record), ...serviceJson(db)(record),
    ...(notesBefore === undefined ? {} : { notesBefore }), ...(inCheck === undefined ? {} : { inCheck: { id: inCheck.id, name: inCheck.name } }),
});

export function registerBookRoutes(app: Hono, db: DbAccess | null, texts: Texts, now: () => number, log: Log): void {
    const route = bookingRoutes(app, db, texts, now, log);
    route('/api/inventory/checkout', STAFF, CHECKOUT, (change, input) => recordOf(change, checkOut(change, input)));
    route('/api/inventory/checkin', STAFF, CHECKIN, (change, input) => returnOf(change, comeBack(change, input)));
    route('/api/inventory/checkin/undo', STAFF, REOPEN, (change, input) => recordOf(change, reopen(change, input)));
    route('/api/inventory/lost', WRITERS, RECORD, (change, input) => recordOf(change, markLost(change, input.recordId, input.notes)));
    route('/api/inventory/found', WRITERS, RECORD, (change, input) => recordOf(change, markFound(change, input.recordId, input.notes)));
    route('/api/inventory/writeoff', WRITERS, WRITEOFF, (change, input) => recordOf(change, writeOff(change, input.recordId, input.notes, input.unitId)));
    route('/api/inventory/writeoff/check', WRITERS, FROM_CHECK, (change, input) => recordOf(change, writeOffInCheck(change, input)));
    route('/api/inventory/writeoff/shelf', WRITERS, FROM_SHELF, (change, input) => recordOf(change, writeOffFromShelf(change, input)));
    route('/api/inventory/consume', STAFF, CONSUME, (change, input) => void consume(change, input));
    route('/api/inventory/restock', WRITERS, RESTOCK, (change, input) => void restock(change, input));
    route('/api/inventory/move', STAFF, MOVE, (change, { itemId, locationId, unitId }) =>
        void (unitId === null ? moveItem(change, itemId, locationId) : moveUnit(change, itemId, unitId, locationId)));
    route('/api/inventory/locations/move', STAFF, PUT, (change, input) => void putInside(change, input.id, input.parentId));
    route('/api/inventory/units/link', WRITERS, LINK, (change, input) => ({ id: input.id, recordId: linkRecord(change, input.recordId, input.id).id }));
}
