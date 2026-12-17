// The unsafe routes of the modules (all on in a contract run) and of the API key management, sent so that nothing is
// changed and no other server is asked: a body the handler refuses, or an id that does not exist (deleting one, or
// switching an API key that does not exist, is a no-op that still answers 200). Also the two GET routes that would
// write or go online for a new value (barcode-lookup, sds/lookup), asked only in ways that do neither. The first case
// of a route goes to all seven identities, the further ones only to the roles that are let through. withoutCsrf adds
// each unsafe request once more without the antiforgery token. The cases carry their module's name (`module`) and are
// sent once more with it off (modules.json).
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { withoutCsrf } from '../lib/cases.mjs';

const { item, missing } = F;
const ADMIN = ['admin'];
const MANAGERS = ['admin', 'manager'];

export default withoutCsrf([
    // A negative cost is refused; an empty body would save a cost of 0 and is never sent.
    {
        name: 'cost-negative', module: 'cost', method: 'POST', path: `/api/cost/item/${item.tape}`, route: '/api/cost/item/{itemId:int}',
        json: { unitCost: -1 },
    },
    // A body that does not fit the parameter is refused by the framework with 400. In Development its body is the
    // exception with its stack trace, which changes with every build, so only the status is kept.
    {
        name: 'cost-wrong-type', module: 'cost', method: 'POST', path: `/api/cost/item/${item.tape}`, route: '/api/cost/item/{itemId:int}',
        json: { unitCost: 'cheap' }, identities: MANAGERS, statusOnly: true,
    },

    // Only ids that do not exist: refreshing a stored one goes online (phase B: writes-lookups, with the network blocked).
    {
        name: 'metadata-refresh-missing', module: 'lookup', method: 'POST', path: `/api/metadata/${missing}/refresh`,
        route: '/api/metadata/{id:int}/refresh',
        partial: 'a stored row is refreshed from the online source; phase B covers it only with the network blocked (no data, nothing written)',
    },
    { name: 'metadata-delete-missing', module: 'lookup', method: 'POST', path: `/api/metadata/${missing}/delete`, route: '/api/metadata/{id:int}/delete' },
    // A cached barcode is answered from the database; an unknown one is looked up online and saved (phase B:
    // writes-lookups, with the network blocked).
    {
        name: 'barcode-lookup-cached', module: 'lookup', path: `/api/barcode-lookup?barcode=${F.barcode}`,
        partial: 'a barcode that is not cached is looked up online and saved; phase B covers it only with the network blocked (nothing found, nothing saved)',
    },
    { name: 'barcode-lookup-blank', module: 'lookup', path: '/api/barcode-lookup?barcode=%20', identities: ['admin', 'manager', 'viewer', 'staff'] },

    { name: 'sds-delete-missing', module: 'sds', method: 'POST', path: `/api/sds/${missing}/delete`, route: '/api/sds/{id:int}/delete' },
    // Without a name nothing is looked up; with one, PubChem is asked and the item's sheets replaced (phase B:
    // writes-lookups, with the network blocked).
    {
        name: 'sds-lookup-no-name', module: 'sds', path: `/api/sds/lookup?itemId=${missing}&name=`,
        partial: 'a name is looked up at PubChem and replaces the sheets of the item; phase B covers it only with the network blocked (no match, nothing written)',
    },
    { name: 'sds-lookup-blank', module: 'sds', path: `/api/sds/lookup?itemId=${missing}&name=%20%20`, identities: MANAGERS },

    // Without a message nothing is asked; with one, the AI provider is, once a key is set (phase B: writes-modules, without
    // a key).
    {
        name: 'chat-ask-empty', module: 'ai', method: 'POST', path: '/api/ai/chat/ask', json: {},
        partial: 'with an AI key set, a message asks the AI provider; phase B covers it only without a key',
    },
    { name: 'chat-ask-blank', module: 'ai', method: 'POST', path: '/api/ai/chat/ask', json: { message: '   ' }, identities: ['admin', 'manager', 'viewer', 'staff'] },

    { name: 'webhook-create-empty', module: 'webhooks', method: 'POST', path: '/api/webhooks', json: {} },
    { name: 'webhook-create-no-scheme', module: 'webhooks', method: 'POST', path: '/api/webhooks', json: { url: 'hooks.example.test/inventory' }, identities: ADMIN },
    // Only http and https are saved (#80); on Linux Uri.TryCreate takes a path starting with "/" as an absolute file URL.
    { name: 'webhook-create-path', module: 'webhooks', method: 'POST', path: '/api/webhooks', json: { url: '/hooks/inventory' }, identities: ADMIN },
    { name: 'webhook-create-ftp', module: 'webhooks', method: 'POST', path: '/api/webhooks', json: { url: 'ftp://hooks.example.test/inventory' }, identities: ADMIN },
    { name: 'webhook-delete-missing', module: 'webhooks', method: 'POST', path: `/api/webhooks/${missing}/delete`, route: '/api/webhooks/{id:int}/delete' },
    // Only an endpoint that does not exist: a stored one is sent a test delivery (phase B: writes-webhooks, to the
    // harness's own receiver).
    { name: 'webhook-test-missing', module: 'webhooks', method: 'POST', path: `/api/webhooks/${missing}/test`, route: '/api/webhooks/{id:int}/test' },

    { name: 'apikey-create-empty', module: 'api', method: 'POST', path: '/api/apikeys', json: {} },
    { name: 'apikey-create-long', module: 'api', method: 'POST', path: '/api/apikeys', json: { name: 'k'.repeat(61) }, identities: ADMIN },
    // Only keys that do not exist: the seeded key is the one the apikey identity uses.
    {
        name: 'apikey-rotate-missing', module: 'api', method: 'POST', path: `/api/apikeys/${missing}/rotate`, route: '/api/apikeys/{id:int}/rotate',
        json: {},
    },
    {
        name: 'apikey-enabled-missing', module: 'api', method: 'POST', path: `/api/apikeys/${missing}/enabled`,
        route: '/api/apikeys/{id:int}/enabled', json: { enabled: false },
    },
    { name: 'apikey-delete-missing', module: 'api', method: 'POST', path: `/api/apikeys/${missing}/delete`, route: '/api/apikeys/{id:int}/delete' },
]);
