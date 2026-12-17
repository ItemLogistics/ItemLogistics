// Phase B, the module routes that only write the database: cost, deleting a safety data sheet or stored product data,
// and the AI assistant without a key (the seed sets none, so no provider is asked). The refusals are in
// cases/unsafe-modules.mjs.
import { W } from '../lib/write-fixtures.mjs';

const { item } = W;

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
    { name: 'chat-ask', path: '/api/ai/chat/ask', identity: 'viewer', json: { message: 'How many bolts are left?' } },
];
