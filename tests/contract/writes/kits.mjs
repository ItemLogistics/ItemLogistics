// Phase B, kits (/api/inventory/kit: checkout, checkin, reconcile, lost), each on a kit of its own with component items
// of its own: the service kit, the short kit and the five site kits, each out once (lib/write-fixtures.mjs). The
// reconciliation option is on (seed), so a check-in without counts flags the checkout. The refusals are in
// cases/unsafe-kits.mjs.
import { W } from '../lib/write-fixtures.mjs';

const { kit, kitCheckout: K } = W;
const post = (name, path, json, more = {}) => ({ name, path, json, ...more });
const usedTape = (checkout, n) => [{ consumableItemId: kit[checkout].tape, usedQuantity: n }];

export default [
    post('kit-checkout', '/api/inventory/kit/checkout',
        { kitId: kit.service.kit, quantity: 1, checkedOutBy: 'Bob Builder', jobNumber: 'J-410' }, { identity: 'staff' }),
    // More kits than there are torches: the kit allows no partial checkout, so the answer asks and nothing is written
    post('kit-checkout-short', '/api/inventory/kit/checkout', { kitId: kit.short.kit, quantity: 5, checkedOutBy: 'Bob Builder' },
        { identity: 'staff' }),
    // One of the two tape rolls used: the other one comes back
    post('kit-checkin-counted', '/api/inventory/kit/checkin', { kitCheckoutId: K.checkinCounted, usage: usedTape('checkinCounted', 1) },
        { identity: 'staff' }),
    // Skipped: the checkout waits for reconciliation
    post('kit-checkin-skipped', '/api/inventory/kit/checkin', { kitCheckoutId: K.checkinSkipped }, { identity: 'manager' }),
    post('kit-reconcile', '/api/inventory/kit/reconcile', { kitCheckoutId: K.reconcile, usage: usedTape('reconcile', 0) },
        { identity: 'manager' }),
    post('kit-lost', '/api/inventory/kit/lost', { kitCheckoutId: K.lost }, { identity: 'manager' }),
    // A checkout that is still out: the route does not ask whether the kit is back
    post('kit-reconcile-out', '/api/inventory/kit/reconcile', { kitCheckoutId: K.reconcileOut, usage: usedTape('reconcileOut', 0) }),
];
