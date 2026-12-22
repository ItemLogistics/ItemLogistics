// Phase B, the stock bookings of the item window (page handlers of /Inventory until #65 step 10a, now /api/inventory),
// each on an item and checkout record of its own (lib/page-fixtures.mjs), as Manager and as the window sends them. The
// refusals are in cases/unsafe-pages-stock.mjs.
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { P } from '../lib/page-fixtures.mjs';

const { item, record } = P;
const post = (name, action, json) => ({ name, path: `/api/inventory/${action}`, json, owner: '/Inventory', identity: 'manager' });

export default [
    post('check-out', 'checkout', {
        itemId: item.checkout, checkedOutBy: 'Bob Builder', quantity: 2, notes: 'Site C', clientId: F.client, jobNumber: 'J-600',
    }),
    post('check-in', 'checkin', { recordId: record.checkin, notes: 'Back on the page' }),
    post('mark-lost', 'lost', { recordId: record.lost, notes: 'Not on site' }),
    post('mark-found', 'found', { recordId: record.found, notes: 'Found in the van' }),
    post('write-off', 'writeoff', { recordId: record.writeOff, notes: 'Gone for good' }),
    // Below the minimum afterwards
    post('consume-item', 'consume', { itemId: item.consume, quantity: 36, notes: 'Fence', jobNumber: 'J-610' }),
    post('restock-item', 'restock', { itemId: item.restock, quantity: 12, notes: 'Delivery 77' }),
];
