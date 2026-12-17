// The Public API (/api/v1, English only, as it skips localization) beyond the list in smoke, and its documentation
// under /api/docs (open to everyone while the module is on). All of them follow the api module, so all are sent with it
// off too.
import { FIXTURES as F } from '../lib/fixtures.mjs';

const en = ['en'];

export default [
    { name: 'consumable', path: `/api/v1/consumables/${F.item.ties}`, route: '/api/v1/consumables/{id:int}', langs: en },
    // A reusable item is no consumable.
    { name: 'consumable-reusable', path: `/api/v1/consumables/${F.item.tester}`, route: '/api/v1/consumables/{id:int}', langs: en },
    { name: 'consumable-missing', path: `/api/v1/consumables/${F.missing}`, route: '/api/v1/consumables/{id:int}', langs: en },
    { name: 'by-sku', path: `/api/v1/consumables/by-sku/${F.sku.ties}`, route: '/api/v1/consumables/by-sku/{sku}', langs: en },
    { name: 'by-sku-unknown', path: '/api/v1/consumables/by-sku/NOPE', route: '/api/v1/consumables/by-sku/{sku}', langs: en },
    { name: 'docs', path: '/api/docs' },
    { name: 'docs-index', path: '/api/docs/index.html', route: '/api/docs/{**file}' },
    { name: 'openapi', path: '/api/docs/v1/openapi.json' },
].map(c => ({ ...c, module: 'api' }));
