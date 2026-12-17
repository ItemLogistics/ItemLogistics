// Phase B, the stock bookings of the inventory list (/Inventory?handler=CheckOutItem and the others), each on an item
// and checkout record of its own (lib/page-fixtures.mjs), as Manager. The answers are JSON without a message, so
// English only. The refusals are in cases/unsafe-pages-stock.mjs.
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { P } from '../lib/page-fixtures.mjs';

const { item, record } = P;
const post = (name, handler, form) => ({ name, path: `/Inventory?handler=${handler}`, form, owner: '/Inventory', identity: 'manager' });

export default [
    post('check-out', 'CheckOutItem', {
        itemId: String(item.checkout), checkedOutBy: 'Bob Builder', quantity: '2', notes: 'Site C', clientId: String(F.client), jobNumber: 'J-600',
    }),
    post('check-in', 'CheckInItem', { recordId: String(record.checkin), notes: 'Back on the page' }),
    post('mark-lost', 'MarkLostItem', { recordId: String(record.lost), notes: 'Not on site' }),
    post('mark-found', 'MarkFoundItem', { recordId: String(record.found), notes: 'Found in the van' }),
    post('write-off', 'WriteOffItem', { recordId: String(record.writeOff), notes: 'Gone for good' }),
    // Below the minimum afterwards
    post('consume-item', 'ConsumeItem', { itemId: String(item.consume), quantity: '36', notes: 'Fence', jobNumber: 'J-610' }),
    post('restock-item', 'RestockItem', { itemId: String(item.restock), quantity: '12', notes: 'Delivery 77' }),
];
