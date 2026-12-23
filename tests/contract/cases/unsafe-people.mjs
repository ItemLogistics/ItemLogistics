// The unsafe routes of the clients and vendors APIs, sent so that nothing is changed: a body without the name the
// handler requires, or an id that does not exist (deleting one is a no-op that still answers 200, see ClientRepository
// and, since #65 step 7e, deleteVendor in server/src/modules/maintenance/vendors/store.ts). The first case of a route goes to all
// seven identities, the further ones only to the roles that are let through. withoutCsrf adds each request once more
// without the antiforgery token; one client is sent once more with the token of another sign-in (wrongCsrf), which is
// refused the same way. The vendors API belongs to the maintenance module: the first case of each of its routes is
// sent with the module off too (modules.json).
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { withoutCsrf, wrongCsrf } from '../lib/cases.mjs';

const { missing } = F;
const MANAGERS = ['admin', 'manager'];
const BOOKERS = ['admin', 'manager', 'staff'];
const MAINTENANCE = { module: 'maintenance' };

const clientBlank = { name: 'client-create-blank', method: 'POST', path: '/api/clients', json: { firstName: '  ', lastName: 'Example' }, identities: MANAGERS };

export default [...withoutCsrf([
    { name: 'client-create-empty', method: 'POST', path: '/api/clients', json: {} },
    clientBlank,
    { name: 'client-update-empty', method: 'PUT', path: `/api/clients/${F.client}`, route: '/api/clients/{id:int}', json: {} },
    {
        name: 'client-update-missing', method: 'PUT', path: `/api/clients/${missing}`, route: '/api/clients/{id:int}',
        json: { firstName: 'Nobody' }, identities: MANAGERS,
    },
    { name: 'client-delete-missing', method: 'DELETE', path: `/api/clients/${missing}`, route: '/api/clients/{id:int}' },
    { name: 'client-quick-create-empty', method: 'POST', path: '/api/clients/quick-create', json: {} },
    { name: 'client-quick-create-blank', method: 'POST', path: '/api/clients/quick-create', json: { name: ' ' }, identities: BOOKERS },

    { name: 'vendor-create-empty', method: 'POST', path: '/api/vendors', json: {}, ...MAINTENANCE },
    {
        name: 'vendor-update-empty', method: 'PUT', path: `/api/vendors/${F.vendor}`, route: '/api/vendors/{id:int}', json: {},
        ...MAINTENANCE,
    },
    {
        name: 'vendor-update-missing', method: 'PUT', path: `/api/vendors/${missing}`, route: '/api/vendors/{id:int}',
        json: { name: 'Nobody' }, identities: MANAGERS,
    },
    {
        name: 'vendor-delete-missing', method: 'DELETE', path: `/api/vendors/${missing}`, route: '/api/vendors/{id:int}',
        ...MAINTENANCE,
    },
    { name: 'vendor-quick-create-empty', method: 'POST', path: '/api/vendors/quick-create', json: {}, ...MAINTENANCE },
]), wrongCsrf(clientBlank, 'staff')];
