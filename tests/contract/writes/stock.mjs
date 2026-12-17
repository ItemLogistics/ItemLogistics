// Phase B, single items (/api/inventory: consume, restock, checkout, checkin, lost, move, quick-add): each write on rows
// of its own (lib/write-fixtures.mjs), as a role that may do it. The refusals are in cases/unsafe-inventory.mjs.
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { W } from '../lib/write-fixtures.mjs';

const { item, record, location } = W;
const post = (name, path, json, more = {}) => ({ name, path, json, ...more });

export default [
    // With a client and a job number written the way people type it
    post('consume', '/api/inventory/consume',
        { itemId: item.bolts, quantity: 3, notes: 'Shelf repair', jobNumber: ' j-310 ', clientId: F.client }, { identity: 'staff' }),
    post('restock', '/api/inventory/restock', { itemId: item.washers, quantity: 25, notes: 'Delivery 42' }, { identity: 'manager' }),
    // A customer number typed as the borrower stands for its client (Borrower.FindAsync)
    post('checkout', '/api/inventory/checkout',
        { itemId: item.drill, checkedOutBy: 'C-0001', quantity: 2, notes: 'Site B', jobNumber: 'J-320' }, { identity: 'staff' }),
    post('checkin', '/api/inventory/checkin', { recordId: record.ladder, notes: 'Back in one piece' }, { identity: 'staff' }),
    post('lost', '/api/inventory/lost', { recordId: record.multimeter, notes: 'Left on site' }, { identity: 'manager' }),
    post('move', '/api/inventory/move', { itemId: item.crate, locationId: location.shelf }, { identity: 'staff' }),
    // A place that is no location yet (a new location row too, so the answer's id is named), and a SKU given
    post('quick-add', '/api/inventory/quick-add',
        { name: 'W Quick Tool', quantity: 2, itemType: 1, location: 'W Van', sku: 'W-QUICK' }, { identity: 'manager', idTable: 'InventoryItems' }),
    // No SKU: quick-add asks for no number template, so the item stays without a number although the numbers module is
    // on and has an item template
    post('quick-add-consumable', '/api/inventory/quick-add',
        { name: 'W Quick Tape', quantity: 5, itemType: 0, location: 'Shelf A' }, { lang: 'de' }),
];
