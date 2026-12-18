// The cookie APIs of the modules (all on in a contract run) and of the admin's settings: costs, forecast, safety data
// sheets, the chat, product metadata, number templates, webhooks, API keys and the tunnel. The cases of a module's
// routes carry its name (`module`) and are sent once more with it off (modules.json).
import { FIXTURES as F } from '../lib/fixtures.mjs';

export default [
    { name: 'cost-item', module: 'cost', path: `/api/cost/item/${F.item.ties}`, route: '/api/cost/item/{itemId:int}' },
    { name: 'cost-item-none', module: 'cost', path: `/api/cost/item/${F.item.tape}`, route: '/api/cost/item/{itemId:int}' },
    { name: 'cost-valuation', module: 'cost', path: '/api/cost/valuation' },
    { name: 'forecast', module: 'forecast', path: '/api/forecast' },
    { name: 'sds', module: 'sds', path: '/api/sds' },
    { name: 'sds-item', module: 'sds', path: `/api/sds/item/${F.item.tape}`, route: '/api/sds/item/{itemId:int}' },
    { name: 'chat-status', module: 'ai', path: '/api/ai/chat/status' },
    // A conversation belongs to the user who started it: c-admin's own, one without an owner, and one that is not there
    { name: 'chat-history', module: 'ai', path: `/api/ai/chat/history/${F.chat}`, route: '/api/ai/chat/history/{conversationId:int}' },
    { name: 'chat-history-own', module: 'ai', path: `/api/ai/chat/history/${F.chatOwn}`, route: '/api/ai/chat/history/{conversationId:int}' },
    { name: 'chat-history-unknown', module: 'ai', path: `/api/ai/chat/history/${F.missing}`, route: '/api/ai/chat/history/{conversationId:int}' },
    { name: 'metadata', module: 'lookup', path: '/api/metadata' },
    { name: 'number-templates', module: 'numbers', path: '/api/number-templates' },
    { name: 'number-templates-item', module: 'numbers', path: '/api/number-templates?kind=Item' },
    { name: 'webhooks', module: 'webhooks', path: '/api/webhooks' },
    { name: 'apikeys', module: 'api', path: '/api/apikeys' },
    { name: 'tunnel-status', path: '/api/tunnel/status' },
];
