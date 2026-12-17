// The unsafe routes of kits, maintenance and the Terminal's "Scan several" (/api/inventory/kit, /api/inventory/maintenance,
// /api/scan/move), sent so that nothing is changed, the same way as cases/unsafe-inventory.mjs: the first case of a
// route goes to all seven identities, the further ones only to the roles that are let through, and every body is
// refused before the handler writes (see Program.cs and Api/ScanEndpoints.cs). withoutCsrf adds each unsafe request
// once more without the antiforgery token.
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { withoutCsrf } from '../lib/cases.mjs';

const { item, missing } = F;
const MANAGERS = ['admin', 'manager'];
const BOOKERS = ['admin', 'manager', 'staff'];
const post = (name, path, json, more = {}) => ({ name, method: 'POST', path, json, ...more });

export default withoutCsrf([
    post('kit-checkout-empty', '/api/inventory/kit/checkout', {}),
    post('kit-checkout-missing', '/api/inventory/kit/checkout', { kitId: missing, checkedOutBy: 'Ada Example' },
        { identities: BOOKERS }),
    post('kit-checkout-zero', '/api/inventory/kit/checkout', { kitId: item.kit, checkedOutBy: 'Ada Example', quantity: 0 },
        { identities: BOOKERS }),

    post('kit-checkin-empty', '/api/inventory/kit/checkin', {}),
    post('kit-checkin-returned', '/api/inventory/kit/checkin', { kitCheckoutId: F.kitCheckout }, { identities: BOOKERS }),

    // Never the seeded kit checkout: it waits for reconciliation and would be reconciled.
    post('kit-reconcile-missing', '/api/inventory/kit/reconcile', { kitCheckoutId: missing }),

    post('kit-lost-empty', '/api/inventory/kit/lost', {}),
    post('kit-lost-returned', '/api/inventory/kit/lost', { kitCheckoutId: F.kitCheckout }, { identities: MANAGERS }),

    post('maintenance-schedule-missing', '/api/inventory/maintenance/schedule', { itemId: missing, intervalValue: 6 }),

    post('maintenance-out-missing', '/api/inventory/maintenance/out', { itemId: missing }),
    post('maintenance-out-consumable', '/api/inventory/maintenance/out', { itemId: item.ties }, { identities: BOOKERS }),
    post('maintenance-out-zero', '/api/inventory/maintenance/out', { itemId: item.tester, quantity: 0 }, { identities: BOOKERS }),

    post('maintenance-return-missing', '/api/inventory/maintenance/return', { itemId: missing }),
    post('maintenance-return-not-out', '/api/inventory/maintenance/return', { itemId: item.tester }, { identities: BOOKERS }),

    // "Scan several": refused before the list is looked at (no id, no rows, a row that cannot be booked).
    post('scan-move-no-id', '/api/scan/move', { rows: [{ itemId: item.ties }] }),
    post('scan-move-no-rows', '/api/scan/move', { requestId: 'contract-unsafe', rows: [] }, { identities: BOOKERS }),
    post('scan-move-bad-row', '/api/scan/move', { requestId: 'contract-unsafe', rows: [{ itemId: item.ties, quantity: 0 }] },
        { identities: BOOKERS }),
    // Reading a saved list changes nothing; any other id would be saved as discarded, so only the seeded ones are asked.
    { name: 'scan-move-booked', path: `/api/scan/move/${F.scanRequest.booked}`, route: '/api/scan/move/{requestId}' },
    {
        name: 'scan-move-discarded', path: `/api/scan/move/${F.scanRequest.discarded}`, route: '/api/scan/move/{requestId}',
        identities: BOOKERS,
    },
    // An id longer than 100 characters is refused before anything is read or saved.
    { name: 'scan-move-long-id', path: `/api/scan/move/${'x'.repeat(101)}`, route: '/api/scan/move/{requestId}', identities: BOOKERS },
]);
