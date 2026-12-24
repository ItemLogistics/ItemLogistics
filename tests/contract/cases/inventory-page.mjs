// The Inventory page asked in odd ways, its alias and the old edit address (#65 step 10h), recorded from .NET before the
// page moved. What the list shows is in cases/pages.mjs and in the write area inventory-data; the plain page of every role
// is in cases/fingerprints.mjs.
import { FIXTURES as F } from '../lib/fixtures.mjs';

const ADMIN = { identities: ['admin'] };
const ROLES = { identities: ['admin', 'viewer'] };
const odd = (name, path, more = {}) => ({ name, path, route: '/Inventory', fingerprint: true, ...ADMIN, ...more });
const head = (name, path) => ({ name: `head-${name}`, method: 'HEAD', path, statusOnly: true });

export default [
    { name: 'index', path: '/Inventory/Index', fingerprint: true },
    odd('path-lower', '/inventory', { lenient: true }),
    odd('path-slash', '/Inventory/', { lenient: true }),
    // A handler no page has shows the page
    odd('handler-unknown', '/Inventory?handler=Nope', { lenient: true, ...ROLES }),
    odd('category-empty', '/Inventory?category='),
    odd('category-unknown', '/Inventory?category=999999'),
    odd('category-twice', `/Inventory?category=${F.category.cables}&category=${F.category.tools}`),
    odd('category-key-upper', `/Inventory?CATEGORY=${F.category.cables}`),
    odd('category-spaces', `/Inventory?category=%20${F.category.cables}%20`),
    odd('category-too-large', '/Inventory?category=99999999999'),
    odd('search-twice', '/Inventory?q=tape&q=ties'),
    odd('search-empty', '/Inventory?q='),
    // The filters and the order of #199: a value given twice counts once, an unknown or a blank one is none
    odd('state', '/Inventory?state=out', ROLES),
    odd('state-twice', '/Inventory?state=lost&state=low'),
    odd('state-unknown', '/Inventory?state=gone'),
    odd('state-empty', '/Inventory?state=&type=&sort='),
    // Off, it is an unknown value like any other
    odd('state-maintenance', '/Inventory?state=maint', { module: 'maintenance' }),
    odd('type', '/Inventory?type=kit', ROLES),
    odd('type-unknown', '/Inventory?type=2'),
    odd('sort', '/Inventory?sort=-av', ROLES),
    odd('sort-unknown', '/Inventory?sort=--name'),
    odd('open-text', '/Inventory?open=abc'),
    odd('open-missing', `/Inventory?open=${F.missing}`),
    odd('open-negative', '/Inventory?open=-1'),
    odd('open-viewer', `/Inventory?open=${F.item.tester}`, { identities: ['admin', 'viewer', 'staff'] }),
    // The import of a file with long refused cells sends the browser to such an address
    { name: 'result-too-long', path: `/Inventory?importResult=${'x'.repeat(9000)}`, route: '/Inventory', ...ADMIN, statusOnly: true },

    head('inventory', '/Inventory'),
    head('inventory-index', '/Inventory/Index'),
    head('inventory-edit', `/Inventory/Edit?id=${F.item.tester}`),
    { name: 'edit-no-id', path: '/Inventory/Edit' },
    { name: 'edit-id-text', path: '/Inventory/Edit?id=abc' },
    { name: 'edit-id-empty', path: '/Inventory/Edit?id=', ...ADMIN },
    { name: 'edit-id-missing', path: `/Inventory/Edit?id=${F.missing}`, ...ADMIN },
];
