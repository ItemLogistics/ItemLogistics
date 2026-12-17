// Phase B, the Public API's stock changes with the seeded key (identity apikey, English only like all of /api/v1).
// The refusals are in cases/unsafe-admin.mjs.
import { W } from '../lib/write-fixtures.mjs';

const { item } = W;
const v1 = (name, id, action, json) => ({
    name, path: `/api/v1/consumables/${id}/${action}`, route: `/api/v1/consumables/{id:int}/${action}`, identity: 'apikey', json,
});

export default [
    v1('v1-consume', item.paint, 'consume', { quantity: 4, notes: ' Paint job ' }),
    v1('v1-restock', item.primer, 'restock', { quantity: 6 }),
    // More than there is: refused, nothing written
    v1('v1-consume-too-many', item.varnish, 'consume', { quantity: 999 }),
];
