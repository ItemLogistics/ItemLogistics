// Phase B, pieces with a serial number (#10): the bookings of single items (writes/stock.mjs) with one piece named, and which piece
// a record is about. The rows are those of lib/unit-fixtures.mjs. A refusal writes nothing, so it is sent in both languages.
import { U, setUpUnits } from '../lib/unit-fixtures.mjs';

const { item, unit, record } = U;
const post = (name, action, json, more = {}) => ({ name, path: `/api/inventory/${action}`, json, identity: 'staff', ...more });
const both = c => [c, { ...c, name: `${c.name}-de`, lang: 'de' }];
const checkout = (name, itemId, unitId) => post(name, 'checkout', { itemId, checkedOutBy: 'Ada Example', quantity: 1, jobNumber: 'J-901', unitId });
const manager = { identity: 'manager' };

export const setUp = setUpUnits;

export default [
    checkout('unit-checkout', item.checkout, unit.checkout),
    // Every piece on the shelf has a number, and none is named
    ...both(checkout('unit-checkout-by-sku', item.bySku, null)),
    ...both(checkout('unit-checkout-out-already', item.out, unit.out)),
    post('unit-checkin', 'checkin', { recordId: record.checkin }),
    // Three are out without a number: the one that comes back is named, the other two stay out
    post('unit-checkin-part', 'checkin', { recordId: record.checkinPart, unitId: unit.checkinPart, notes: 'Scratched' }),
    // Sent again: that piece is back, so it does not take a second one back
    ...both(post('unit-checkin-part-again', 'checkin', { recordId: record.checkinPart, unitId: unit.checkinPart }, { after: 'unit-checkin-part' })),
    post('unit-lost', 'lost', { recordId: record.lost }, manager),
    post('unit-found', 'found', { recordId: record.found }, manager),
    // The number leaves with the piece, and its own shelf
    post('unit-writeoff', 'writeoff', { recordId: record.writeOff }, manager),
    post('unit-move', 'move', { itemId: item.move, locationId: 2, unitId: unit.move }),
    // The only piece was lost without its number: said now, so that it can be written off
    post('unit-link', 'units/link', { id: unit.link, recordId: record.link }, manager),
    // The id of the answer is that of the piece; the record is a new one
    post('unit-link-part', 'units/link', { id: unit.linkPart, recordId: record.linkPart }, { ...manager, idTable: 'ItemUnits' }),
    ...both(post('unit-link-twice', 'units/link', { id: unit.spare, recordId: record.linked }, manager)),
];
