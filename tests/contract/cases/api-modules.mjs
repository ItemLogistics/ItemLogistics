// The cookie APIs of the modules (all on in a contract run) and of the admin's settings: costs, forecast, safety data
// sheets, product metadata, number templates, webhooks, API keys, the tunnel, the lookup switches and the mail server. The cases of a module's routes carry
// its name (`module`) and are sent once more with it off (modules.json).
import { FIXTURES as F } from '../lib/fixtures.mjs';

export default [
    { name: 'cost-item', module: 'cost', path: `/api/cost/item/${F.item.ties}`, route: '/api/cost/item/{itemId:int}' },
    { name: 'cost-item-none', module: 'cost', path: `/api/cost/item/${F.item.tape}`, route: '/api/cost/item/{itemId:int}' },
    { name: 'cost-valuation', module: 'cost', path: '/api/cost/valuation' },
    { name: 'forecast', module: 'forecast', path: '/api/forecast' },
    { name: 'sds', module: 'sds', path: '/api/sds' },
    { name: 'sds-item', module: 'sds', path: `/api/sds/item/${F.item.tape}`, route: '/api/sds/item/{itemId:int}' },
    { name: 'metadata', module: 'lookup', path: '/api/metadata' },
    { name: 'number-templates', module: 'numbers', path: '/api/number-templates' },
    { name: 'number-templates-item', module: 'numbers', path: '/api/number-templates?kind=Item' },
    { name: 'webhooks', module: 'webhooks', path: '/api/webhooks' },
    { name: 'apikeys', module: 'api', path: '/api/apikeys' },
    { name: 'tunnel-status', path: '/api/tunnel/status' },
    // The switches of the lookup services (#65 step 7f): no module check, recorded from Node, as .NET never had them
    { name: 'lookup-sources', path: '/api/lookup/sources' },
    // The mail server's card (#12) and who gets mails about what (#13)
    { name: 'mail-settings', module: 'email', path: '/api/mail/settings' },
    { name: 'mail-notify', module: 'email', path: '/api/mail/notify' },
];
