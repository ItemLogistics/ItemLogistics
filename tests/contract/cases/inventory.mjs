// The data the inventory and Terminal pages load: the /api/inventory, /api/scan and /api/jobs routes (cookie sign-in
// only). item-status was the page handler ItemStatus until #65 step 10b; its answer is the same. kit-components was one
// too, KitComponents, until step 10e, and the three form-data cases were AddItemData and EditItemData until step 10h.
import { FIXTURES as F } from '../lib/fixtures.mjs';

const { item, sku } = F;

export default [
    { name: 'item-status', path: `/api/inventory/item/${item.tester}`, route: '/api/inventory/item/{id:int}' },
    { name: 'item-status-missing', path: `/api/inventory/item/${F.missing}`, route: '/api/inventory/item/{id:int}' },
    { name: 'add-item-data', path: '/api/inventory/form-data' },
    { name: 'edit-item-data', path: `/api/inventory/form-data?item=${item.tester}` },
    { name: 'edit-item-data-missing', path: `/api/inventory/form-data?item=${F.missing}` },
    { name: 'kit-components', module: 'kits', path: `/api/inventory/kit/${item.kit}/components`, route: '/api/inventory/kit/{id:int}/components' },
    { name: 'available', path: '/api/inventory/available' },
    { name: 'search', path: '/api/inventory/search?q=cable' },
    { name: 'search-empty', path: '/api/inventory/search' },
    // The desk field asks for the best hits only (#199)
    { name: 'search-limit', path: '/api/inventory/search?q=cable&limit=2' },
    // The full-text search (#237): two words in different places, and one with a typing mistake
    { name: 'search-words', module: 'search', path: `/api/inventory/search?q=${encodeURIComponent('tools TÉST')}&limit=5` },
    { name: 'search-similar', module: 'search', path: '/api/inventory/search?q=cabel&limit=5' },
    // The same for a scanned code: compared as a whole
    { name: 'search-whole', module: 'search', path: '/api/inventory/search?q=cabel&limit=5&whole=true' },
    { name: 'search-items', module: 'search', path: '/api/search/items?q=cable' },
    { name: 'search-past', module: 'search', path: '/api/search/past?q=cable' },
    { name: 'search-limit-wrong', path: '/api/inventory/search?q=cable&limit=51' },
    { name: 'status-by-sku', path: `/api/inventory/status?sku=${sku.tester}` },
    { name: 'status-by-sku-unknown', path: '/api/inventory/status?sku=NOPE' },
    { name: 'status', path: `/api/inventory/status/${item.tester}`, route: '/api/inventory/status/{id:int}' },
    { name: 'status-missing', path: `/api/inventory/status/${F.missing}`, route: '/api/inventory/status/{id:int}' },
    { name: 'status-piece-missing', path: `/api/inventory/status/${item.tester}?unit=${F.missing}`, route: '/api/inventory/status/{id:int}' },
    // The seed of phase A has no piece with a serial number (#10): writes/units.mjs has them
    { name: 'units', path: `/api/inventory/units/${item.tester}`, route: '/api/inventory/units/{id:int}' },
    { name: 'units-missing', path: `/api/inventory/units/${F.missing}`, route: '/api/inventory/units/{id:int}' },
    { name: 'kit-status', module: 'kits', path: `/api/inventory/kit/status/${item.kit}`, route: '/api/inventory/kit/status/{id:int}' },
    {
        name: 'kit-reconcile-meta', module: 'kits', path: `/api/inventory/kit/reconcile/meta/${F.kitCheckout}`,
        route: '/api/inventory/kit/reconcile/meta/{kitCheckoutId:int}',
    },
    { name: 'kit-reconcile-pending', module: 'kits', path: '/api/inventory/kit/reconcile/pending' },
    {
        name: 'maintenance-status', module: 'maintenance', path: `/api/inventory/maintenance/status/${item.tester}`,
        route: '/api/inventory/maintenance/status/{id:int}',
    },
    { name: 'scan-sku', path: `/api/scan?code=${sku.ties}` },
    { name: 'scan-location', path: '/api/scan?code=LOC00001' },
    { name: 'scan-client', path: '/api/scan?code=C-0001' },
    // Off in the seed; with the module on: server/test/scan-views-routes.test.ts
    { name: 'scan-views-off', module: 'scan-views', path: '/api/scan/views' },
    { name: 'scan-waiting-off', module: 'scan-views', path: '/api/scan/waiting' },
    { name: 'job-history', module: 'jobs', path: `/api/jobs/item/${item.tester}`, route: '/api/jobs/item/{id:int}' },
    // For Admin and Manager; the seed wrote the item without the server, so it has no entry (server/test/audit-item-route.test.ts)
    { name: 'item-audit', module: 'audit', path: `/api/inventory/item/${item.tester}/audit`, route: '/api/inventory/item/{id:int}/audit' },
];
