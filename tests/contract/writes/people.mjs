// Phase B, clients and vendors (/api/clients, /api/vendors: create, edit, delete, quick-create), each on rows of its own
// (lib/write-fixtures.mjs). The refusals are in cases/unsafe-people.mjs. Since #65 step 7c also the vendor bodies the
// server cannot read (broken JSON, a name that is a number), with the maintenance module on and off, names reused in
// another letter case, a blank quick name and a vendor with spaces and empty fields (lib/api-fixtures.mjs).
import { W } from '../lib/write-fixtures.mjs';
import { A } from '../lib/api-fixtures.mjs';

const { client, vendor } = W;
const BROKEN = '{"name": "A Broken Vendor"';
const vendorBodies = off => {
    const more = off ? { moduleOff: 'maintenance' } : {};
    const suffix = off ? '-off' : '';
    const update = { method: 'PUT', path: `/api/vendors/${A.vendor.update}`, route: '/api/vendors/{id:int}', identity: 'manager', ...more };
    const create = { path: '/api/vendors', identity: 'manager', ...more };
    const quick = { path: '/api/vendors/quick-create', identity: 'manager', ...more };
    return [
        { name: `vendor-create-bad-body${suffix}`, ...create, text: BROKEN },
        { name: `vendor-create-wrong-type${suffix}`, ...create, json: { name: 5 } },
        { name: `vendor-update-bad-body${suffix}`, ...update, text: BROKEN },
        { name: `vendor-update-wrong-type${suffix}`, ...update, json: { name: 5 } },
        { name: `vendor-quick-create-bad-body${suffix}`, ...quick, text: BROKEN },
        { name: `vendor-quick-create-wrong-type${suffix}`, ...quick, json: { name: 5 } },
    ];
};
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
    { name: 'vendor-quick-create', path: '/api/vendors/quick-create', identity: 'manager', json: { name: 'W Quick Vendor' } },
    // The name of an existing vendor in another letter case: that vendor, nothing written
    { name: 'vendor-quick-create-other-case', path: '/api/vendors/quick-create', identity: 'manager', json: { name: A.vendorReuse.toUpperCase() } },
    // The same with a letter outside A to Z, which the database does not lower: a new vendor
    { name: 'vendor-quick-create-umlaut', path: '/api/vendors/quick-create', identity: 'manager', json: { name: 'äPFEL' } },
    { name: 'vendor-quick-create-blank', path: '/api/vendors/quick-create', identity: 'manager', json: { name: '   ' } },
    {
        name: 'vendor-create-spaces', path: '/api/vendors', identity: 'manager',
        json: { name: '  A Spaced Vendor  ', phone: '', email: '   ', address: ' Dock 4 ', notes: '' },
    },
    ...vendorBodies(false),
    ...vendorBodies(true),
];
