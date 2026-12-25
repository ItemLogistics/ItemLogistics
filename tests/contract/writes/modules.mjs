// Phase B, the module routes that only write the database: cost, deleting a safety data sheet or stored product data.
// Since #65 step 7c also the purchase date in three forms, a unit cost sent as a text, a cost for an item that does not
// exist, and the delete of an item with a cost and a sheet (the rows the database removes with it). Then the shared label
// sizes (#14): saved, refused for a page made before that save, and emptied again. The refusals are in
// cases/unsafe-modules.mjs.
import { W } from '../lib/write-fixtures.mjs';
import { A } from '../lib/api-fixtures.mjs';
import { FIXTURES as F } from '../lib/fixtures.mjs';

const { item } = W;
const cost = (name, id, json) => ({ name, path: `/api/cost/item/${id}`, route: '/api/cost/item/{itemId:int}', identity: 'manager', json });
const labels = (name, json, more) =>
    ({ name, path: '/api/label-sizes', json: { locations: null, uncategorized: null, categories: {}, ...json }, ...more });
const SIZES = [{ name: 'Small', width: 62, height: 29 }, { name: 'Kiste groß', width: 100, height: 60.5 }];
// Of the text label-sizes-save stores (modules/labels/sizes.ts): the start of its SHA-256
const SAVED = '3803ede1181cca23';

export default [
    {
        name: 'cost-new', path: `/api/cost/item/${item.filter}`, route: '/api/cost/item/{itemId:int}', identity: 'manager',
        json: { unitCost: 1.25, purchaseDate: '2026-03-01', usefulLifeMonths: 24 },
    },
    { name: 'cost-update', path: `/api/cost/item/${item.hose}`, route: '/api/cost/item/{itemId:int}', identity: 'manager', json: { unitCost: 3.75 } },
    // An empty body saves a cost of 0
    { name: 'cost-empty', path: `/api/cost/item/${item.spacer}`, route: '/api/cost/item/{itemId:int}', json: {} },
    { name: 'sds-delete', path: `/api/sds/${W.sds.sealant}/delete`, route: '/api/sds/{id:int}/delete', identity: 'manager' },
    // The item linked to it is unlinked
    { name: 'metadata-delete', path: `/api/metadata/${W.metadata.marker}/delete`, route: '/api/metadata/{id:int}/delete', identity: 'manager' },
    cost('cost-date-de', A.item.costDe, { unitCost: 2.5, purchaseDate: '15.03.2025', usefulLifeMonths: 12 }),
    cost('cost-date-iso', A.item.costIso, { unitCost: 2.5, purchaseDate: '2025-03-15' }),
    // Not a date: saved without one
    cost('cost-date-garbage', A.item.costGarbage, { unitCost: 2.5, purchaseDate: 'next week' }),
    cost('cost-text-number', A.item.costText, { unitCost: '2.50' }),
    // No such item: 404 "Item not found." (#65 decision 31; the C# server failed on the foreign key, a 500)
    cost('cost-post-missing-item', 999, { unitCost: 1 }),
    {
        name: 'item-delete-with-cost', path: '/api/inventory/delete', json: { id: A.item.deleteWithCost }, identity: 'admin',
    },
    // The category that does not exist is left out
    labels('label-sizes-save', {
        rev: '', sizes: SIZES, locations: 'Kiste groß', categories: { [F.category.cables]: 'Small', [F.missing]: 'Small' },
    }, { identity: 'manager' }),
    labels('label-sizes-stale', { rev: '', sizes: [] }, { lang: 'de', after: 'label-sizes-save' }),
    labels('label-sizes-clear', { rev: SAVED, sizes: [] }, { after: 'label-sizes-save', cleanup: true }),
    // The check of the audit history by hand (#236): no row but its entry (audit-routes.json). Its numbers are those of the run
    { name: 'audit-check', path: '/api/audit/check', statusOnly: true },
];
