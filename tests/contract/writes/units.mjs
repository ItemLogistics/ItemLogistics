// Phase B, pieces with a serial number (#10): the bookings of single items (writes/stock.mjs) with one piece named, and which piece
// a record is about; then lists of scanned items
// (writes/scan.mjs) with one piece named, the numbers entered, changed and removed, and what the reads say about them. The rows are those of lib/unit-fixtures.mjs. A refusal writes nothing, so it is sent in both languages.
import { U, setUpUnits, undoFrom } from '../lib/unit-fixtures.mjs';

const { item, unit, record, place } = U;
const post = (name, action, json, more = {}) => ({ name, path: `/api/inventory/${action}`, json, identity: 'staff', ...more });
const both = c => [c, { ...c, name: `${c.name}-de`, lang: 'de' }];
const checkout = (name, itemId, unitId) => post(name, 'checkout', { itemId, checkedOutBy: 'Ada Example', quantity: 1, jobNumber: 'J-901', unitId });
const manager = { identity: 'manager' };
// A list with one row, onto a location, to a person or back; the refusals save nothing, so their id is not taken
const move = (name, row, target = {}) => ({ name, path: '/api/scan/move', identity: 'staff', json: { requestId: `contract-w-${name}`, rows: [row], ...target } });
// The reads, on an item no write touches
const get = (name, path, route) => ({ name, method: 'GET', path, identity: 'viewer', ...(route === undefined ? {} : { route }) });
const status = (name, unitId) => get(name, `/api/inventory/status/${item.read}${unitId === undefined ? '' : `?unit=${unitId}`}`, '/api/inventory/status/{id:int}');
const scan = (name, code) => get(name, `/api/scan?code=${code}`);

// The numbers themselves; the questions (409) write nothing either
const EAN = '4042448563446';
const edit = (name, action, json) => post(name, `units/${action}`, json, manager);
const add = (name, itemId, serialNumber, answers = {}) => edit(name, 'add', { itemId, serialNumber, ...answers });

// A return taken back (#199): its time is that of the start of the area
const undo = (name, recordId, more) => post(name, 'checkin/undo', () => ({ recordId, checkedInAt: undoFrom.at, notes: 'Fragile' }), more);

export const setUp = setUpUnits;

// The Barcode Sheet with the button of the serial numbers, and their labels with those of one item ticked, before anything is changed
const sheet = (name, query) => ({ ...get(name, `/Reports?tab=barcodes${query}`), fingerprint: { maskTimes: true } });

export default [
    ...both(sheet('unit-labels', `&show=serials&pick=${item.linked}`)),
    sheet('unit-labels-items', ''),
    sheet('unit-labels-locations', '&show=locations'),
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
    // The only piece was lost without its number: said now, so that it can be written off. Before that the write-off asks, and only the
    // piece is an answer
    ...both(post('unit-writeoff-must', 'writeoff', { recordId: record.link }, manager)),
    post('unit-link', 'units/link', { id: unit.link, recordId: record.link }, manager),
    // The id of the answer is that of the piece; the record is a new one
    post('unit-link-part', 'units/link', { id: unit.linkPart, recordId: record.linkPart }, { ...manager, idTable: 'ItemUnits' }),
    ...both(post('unit-link-twice', 'units/link', { id: unit.spare, recordId: record.linked }, manager)),

    undo('checkin-undo', record.undo),
    ...both(undo('checkin-undo-again', record.undo, { after: 'checkin-undo' })),
    // Released from check: in check again, and nobody is told
    undo('checkin-undo-check', record.undoCheck),
    undo('unit-checkin-undo', record.undoPiece),
    // The piece is out again
    ...both(undo('unit-checkin-undo-taken', record.undoTaken)),

    move('unit-list-out', { itemId: item.scanOut, unitId: unit.scanOut }, { to: 'Ada Example', jobNumber: 'J-901' }),
    // Only this piece gets the shelf
    move('unit-list-shelf', { itemId: item.scanBack, unitId: unit.scanBack, moveAll: true }, { locationId: 2 }),
    move('unit-list-check', { itemId: item.scanCheck, unitId: unit.scanCheck }, { locationId: place.scan, check: true }),
    ...both(move('unit-list-by-sku', { itemId: item.scanNumbered })),
    ...both(move('unit-list-quantity', { itemId: item.scanAsk, unitId: unit.scanAsk, quantity: 2 })),
    ...both({ ...move('unit-list-twice', {}), json: { requestId: 'contract-w-unit-list-twice', rows: [1, 2].map(() => ({ itemId: item.scanAsk, unitId: unit.scanAsk })) } }),
    // Two went out before the piece got its number, and it may be one of them: the row asks, and is told whose it was
    ...both(move('unit-list-ask', { itemId: item.scanAsk, unitId: unit.scanAsk })),
    move('unit-list-chosen', { itemId: item.scanChosen, unitId: unit.scanChosen, recordId: record.scanChosen }),

    // Two are out without a number, and the new piece may be one of them
    add('unit-add', item.add, ' U-new '),
    ...both(add('unit-add-taken', item.add, 'u-ADD')),
    ...both(add('unit-add-product', item.full, EAN)),
    ...both(add('unit-add-quantity', item.full, EAN, { sameOnEvery: true })),
    add('unit-add-raise', item.full, EAN, { sameOnEvery: true, raise: true }),
    // Its piece had left the quantity
    ...both(add('unit-add-back', item.gone, 'U-gone')),
    add('unit-add-restore', item.gone, 'U-gone', { raise: true }),
    ...both(edit('unit-rename-removed', 'rename', { id: unit.rename, serialNumber: 'u-renameremoved' })),
    edit('unit-rename', 'rename', { id: unit.rename, serialNumber: 'U-renamed' }),
    edit('unit-remove', 'remove', { id: unit.remove, gone: false }),
    edit('unit-remove-gone', 'remove', { id: unit.removeGone, gone: true }),
    ...both(edit('unit-remove-out', 'remove', { id: unit.out, gone: false })),

    status('unit-status'),
    status('unit-status-free', unit.read),
    ...['Out', 'Check', 'Lost', 'Removed'].map(state => status(`unit-status-${state.toLowerCase()}`, unit[`read${state}`])),
    // A piece of another item is as no item, and a value that is no number is refused
    status('unit-status-foreign', unit.spare),
    status('unit-status-odd', 'x'),
    get('unit-list', `/api/inventory/units/${item.read}`, '/api/inventory/units/{id:int}'),
    get('unit-search', '/api/inventory/search?q=u-readout'),
    scan('unit-scan', 'u-readout'),
    scan('unit-scan-removed', 'U-readRemoved'),
    // The shelf the item has, that of its single piece and the check place
    scan('unit-scan-shelf', `LOC${place.shelf}`),
    scan('unit-scan-own-shelf', `LOC${place.own}`),
    scan('unit-scan-check-place', `LOC${place.check}`),
    // The number in the list of the checkouts, which its text finds, and in the jobs of an item
    ...both({ ...get('unit-csv', '/Reports?handler=ExportCheckoutsCsv&show=All&from=&q=u-read'), bytes: true }),
    { ...get('unit-jobs', `/api/jobs/item/${item.scanOut}`, '/api/jobs/item/{id:int}'), after: 'unit-list-out' },

    // Two are lost without a number, and two pieces that have one may be among them: the write-off asks. One is named, and only that one
    // leaves; of the other nobody knows which it was, so the number stays
    post('unit-lost-by-sku', 'lost', { recordId: record.add }, { ...manager, after: 'unit-add' }),
    ...both(post('unit-writeoff-ask', 'writeoff', { recordId: record.add }, { ...manager, after: 'unit-lost-by-sku' })),
    post('unit-writeoff-named', 'writeoff', { recordId: record.add, unitId: unit.add }, { ...manager, after: 'unit-lost-by-sku' }),
    post('unit-writeoff-none', 'writeoff', { recordId: record.add, notes: 'Not found', unitId: 0 }, { ...manager, after: 'unit-writeoff-named' }),
];
