// Phase B, the Terminal's "Scan several" (/api/scan/move): an id that is only asked about, which saves it as discarded
// so that a booking of it is refused, then a list to a person, onto a shelf and back, and the same list sent again
// (answered from its saved result, nothing booked twice). The refusals are in cases/unsafe-kits.mjs.
//
// Every saved list, the discarded one too, also removes all lists older than 30 days (KEEP_MS in server/src/stock/scan-requests.ts), here the six
// of the base seed, whichever case saves first. So the ask runs first and removes them, and the cases that save a list
// after it say so (after): without the ask they would remove the six instead.
import { W } from '../lib/write-fixtures.mjs';

const { item, scan } = W;
const toPerson = {
    requestId: scan.person, rows: [{ itemId: item.reel, quantity: 2 }, { itemId: item.laser, quantity: 1 }], to: 'Bob Builder',
    jobNumber: 'J-500',
};
const ASK = 'scan-ask-unknown';

export default [
    {
        name: ASK, method: 'GET', path: `/api/scan/move/${scan.unknown}`, route: '/api/scan/move/{requestId}', identity: 'staff',
    },
    {
        name: 'scan-book-discarded', path: '/api/scan/move', identity: 'staff', after: ASK,
        json: { requestId: scan.unknown, rows: [{ itemId: item.spool }], to: 'Bob Builder' },
    },
    // German, as the note of a consumable taken by a person is written in the language of the request
    { name: 'scan-person', path: '/api/scan/move', identity: 'staff', lang: 'de', json: toPerson, after: ASK },
    { name: 'scan-person-again', path: '/api/scan/move', identity: 'staff', lang: 'de', json: toPerson, after: 'scan-person' },
    {
        name: 'scan-shelf', path: '/api/scan/move', identity: 'manager', after: ASK,
        json: { requestId: scan.shelf, rows: [{ itemId: item.box }], locationId: W.location.shelf },
    },
    { name: 'scan-back', path: '/api/scan/move', identity: 'staff', json: { requestId: scan.back, rows: [{ itemId: item.clamp }] }, after: ASK },
];
