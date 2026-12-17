// Phase B, clients and vendors (/api/clients, /api/vendors: create, edit, delete, quick-create), each on rows of its own
// (lib/write-fixtures.mjs). The refusals are in cases/unsafe-people.mjs.
import { W } from '../lib/write-fixtures.mjs';

const { client, vendor } = W;
const CLIENT_TEMPLATE = 2; // the seed's client number template "C-", next number 2

export default [
    {
        name: 'client-create', path: '/api/clients', identity: 'manager',
        json: { firstName: 'Xena', lastName: 'New', number: 'C-0100', phone: '+49 30 3333333', email: 'xena@example.test', dateOfBirth: '1990-05-04' },
    },
    { name: 'client-create-numbered', path: '/api/clients', json: { firstName: 'Yuri', lastName: 'Next', numberTemplateId: CLIENT_TEMPLATE } },
    {
        name: 'client-edit', method: 'PUT', path: `/api/clients/${client.edit}`, route: '/api/clients/{id:int}', identity: 'manager',
        json: { firstName: 'Wendy', lastName: 'Edited', phone: '+49 30 4444444', number: 'C-0200', notes: 'Prefers mornings' },
    },
    { name: 'client-delete', method: 'DELETE', path: `/api/clients/${client.remove}`, route: '/api/clients/{id:int}', identity: 'manager' },
    // Still named in a returned checkout
    { name: 'client-delete-used', method: 'DELETE', path: `/api/clients/${client.used}`, route: '/api/clients/{id:int}' },
    // With the numbers module on and one client template, a quick client gets the next number; with it off none. The
    // template is the one client-create-numbered took a number of (a second client template would mean no number here).
    {
        name: 'client-quick-create', path: '/api/clients/quick-create', identity: 'staff', json: { name: 'Zoe Quick' },
        after: 'client-create-numbered',
    },
    { name: 'client-quick-create-numbers-off', path: '/api/clients/quick-create', identity: 'staff', json: { name: 'Zack Plain' }, moduleOff: 'numbers' },

    {
        name: 'vendor-create', path: '/api/vendors', identity: 'manager',
        json: { name: 'W New Vendor', phone: '+49 30 5555555', email: 'new@vendor.example.test', address: 'Main St 1', notes: 'Fast' },
    },
    {
        name: 'vendor-edit', method: 'PUT', path: `/api/vendors/${vendor.edit}`, route: '/api/vendors/{id:int}', identity: 'manager',
        json: { name: 'W Edited Vendor', phone: '+49 30 6666666' },
    },
    { name: 'vendor-delete', method: 'DELETE', path: `/api/vendors/${vendor.remove}`, route: '/api/vendors/{id:int}', identity: 'manager' },
    // Still named in a maintenance visit
    { name: 'vendor-delete-used', method: 'DELETE', path: `/api/vendors/${vendor.used}`, route: '/api/vendors/{id:int}' },
    { name: 'vendor-quick-create', path: '/api/vendors/quick-create', identity: 'staff', json: { name: 'W Quick Vendor' } },
];
