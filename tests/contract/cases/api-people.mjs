// The clients, vendors, prepared orders and contracts APIs (cookie sign-in only).
import { FIXTURES as F } from '../lib/fixtures.mjs';

export default [
    { name: 'clients-search', path: '/api/clients/search?q=ada' },
    { name: 'clients-search-empty', path: '/api/clients/search' },
    { name: 'client', path: `/api/clients/${F.client}`, route: '/api/clients/{id:int}' },
    { name: 'client-missing', path: `/api/clients/${F.missing}`, route: '/api/clients/{id:int}' },
    { name: 'client-machines', path: `/api/clients/${F.client}/machines`, route: '/api/clients/{id:int}/machines' },
    { name: 'client-machines-missing', path: `/api/clients/${F.missing}/machines`, route: '/api/clients/{id:int}/machines' },
    { name: 'client-machine-missing', path: `/api/machines/client/${F.missing}`, route: '/api/machines/client/{id:int}' },
    { name: 'client-history', path: `/api/clients/${F.client}/history`, route: '/api/clients/{id:int}/history' },
    { name: 'client-history-csv', path: `/api/clients/${F.client}/history.csv`, route: '/api/clients/{id:int}/history.csv' },
    {
        name: 'client-history-csv-returned', path: `/api/clients/${F.client}/history.csv?show=Returned`,
        route: '/api/clients/{id:int}/history.csv',
    },
    // The vendors belong to the maintenance module (the Settings tab shows them only while it is on), and the API
    // answers 404 while it is off: the first case of each route is sent with the module off too.
    { name: 'vendors', module: 'maintenance', path: '/api/vendors' },
    { name: 'vendors-search', module: 'maintenance', path: '/api/vendors/search?q=acme' },
    { name: 'vendor', module: 'maintenance', path: `/api/vendors/${F.vendor}`, route: '/api/vendors/{id:int}' },
    { name: 'vendor-missing', path: `/api/vendors/${F.missing}`, route: '/api/vendors/{id:int}' },
    // The prepared orders (#454): the seed has none, and reading them needs no module
    { name: 'orders', path: '/api/orders' },
    { name: 'orders-ended', path: '/api/orders?show=ended' },
    { name: 'order-missing', path: `/api/orders/${F.missing}`, route: '/api/orders/{id:int}' },
    // The contracts of the clients (#461): their module is off in the seed, which has none. More: writes/services.mjs
    { name: 'service-off', module: 'services', path: `/api/services/${F.missing}`, route: '/api/services/{id:int}' },
    { name: 'client-services-off', module: 'services', path: `/api/clients/${F.client}/services`, route: '/api/clients/{id:int}/services' },
    // The software and the licences (#459): their module is off in the seed, which has none. More: writes/software.mjs
    { name: 'software-off', module: 'software', path: `/api/software/${F.missing}`, route: '/api/software/{id:int}' },
    { name: 'software-choices-off', module: 'software', path: '/api/software/choices' },
    // The seals (#460): off in the seed, which has none. With the module on: server/test/seal-routes.test.ts
    { name: 'seals-off', module: 'seals', path: `/api/seals/${F.missing}`, route: '/api/seals/{id:int}' },
];
