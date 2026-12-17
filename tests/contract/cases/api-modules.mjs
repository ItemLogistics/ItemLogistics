// The cookie APIs of the modules (all on in a contract run) and of the admin's settings: costs, forecast, safety data
// sheets, the chat, product metadata, number templates, webhooks, API keys and the tunnel.
import { FIXTURES as F } from '../lib/fixtures.mjs';

export default [
    { name: 'cost-item', path: `/api/cost/item/${F.item.ties}`, route: '/api/cost/item/{itemId:int}' },
    { name: 'cost-item-none', path: `/api/cost/item/${F.item.tape}`, route: '/api/cost/item/{itemId:int}' },
    { name: 'cost-valuation', path: '/api/cost/valuation' },
    { name: 'forecast', path: '/api/forecast' },
    { name: 'sds', path: '/api/sds' },
    { name: 'sds-item', path: `/api/sds/item/${F.item.tape}`, route: '/api/sds/item/{itemId:int}' },
    { name: 'chat-status', path: '/api/ai/chat/status' },
    { name: 'chat-history', path: `/api/ai/chat/history/${F.chat}`, route: '/api/ai/chat/history/{conversationId:int}' },
    { name: 'metadata', path: '/api/metadata' },
    { name: 'number-templates', path: '/api/number-templates' },
    { name: 'number-templates-item', path: '/api/number-templates?kind=Item' },
    { name: 'webhooks', path: '/api/webhooks' },
    { name: 'apikeys', path: '/api/apikeys' },
    { name: 'tunnel-status', path: '/api/tunnel/status' },
];
