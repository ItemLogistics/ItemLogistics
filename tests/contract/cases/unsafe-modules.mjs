// The unsafe routes of the modules (all on in a contract run) and of the API key management, sent so that nothing is
// changed and no other server is asked: a body the handler refuses, or an id that does not exist (deleting one, or
// switching an API key that does not exist, is a no-op that still answers 200). Also the two lookup routes that would
// write or go online for a new value (barcode-lookup, sds/lookup; POST since #65 step 7c, GET before), asked only in
// ways that do neither. The first case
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
    // A body that does not fit the parameter: 400 {"error": "The request is not valid."} (#80, Node since #65 step 7e;
    // the C# server's body was its exception with the stack trace), so only the status and the type are kept.
    // While the module is off, the 404 of the module as for any other body.
    {
        name: 'cost-wrong-type', module: 'cost', method: 'POST', path: `/api/cost/item/${item.tape}`, route: '/api/cost/item/{itemId:int}',
        json: { unitCost: 'cheap' }, identities: MANAGERS, statusOnly: true,
    },

    // Only ids that do not exist: refreshing a stored one goes online (writes-lookups with the network blocked, and since
    // #65 step 7c writes-lookups-online with sources that answer).
    {
        name: 'metadata-refresh-missing', module: 'lookup', method: 'POST', path: `/api/metadata/${missing}/refresh`,
        route: '/api/metadata/{id:int}/refresh',
    },
    { name: 'metadata-delete-missing', module: 'lookup', method: 'POST', path: `/api/metadata/${missing}/delete`, route: '/api/metadata/{id:int}/delete' },
    // A cached barcode is answered from the database; an unknown one is looked up online and saved (writes-lookups with
    // the network blocked, writes-lookups-online with sources that answer).
    { name: 'barcode-lookup-cached', module: 'lookup', method: 'POST', path: `/api/barcode-lookup?barcode=${F.barcode}` },
    { name: 'barcode-lookup-blank', module: 'lookup', method: 'POST', path: '/api/barcode-lookup?barcode=%20', identities: ['admin', 'manager', 'viewer', 'staff'] },

    { name: 'sds-delete-missing', module: 'sds', method: 'POST', path: `/api/sds/${missing}/delete`, route: '/api/sds/{id:int}/delete' },
    // Without a name nothing is looked up; with one, PubChem is asked and the item's sheets replaced (writes-lookups with
    // the network blocked, writes-lookups-online with sources that answer).
    { name: 'sds-lookup-no-name', module: 'sds', method: 'POST', path: `/api/sds/lookup?itemId=${missing}&name=` },
    { name: 'sds-lookup-blank', module: 'sds', method: 'POST', path: `/api/sds/lookup?itemId=${missing}&name=%20%20`, identities: MANAGERS },

    { name: 'webhook-create-empty', module: 'webhooks', method: 'POST', path: '/api/webhooks', json: {} },
    { name: 'webhook-create-no-scheme', module: 'webhooks', method: 'POST', path: '/api/webhooks', json: { url: 'hooks.example.test/inventory' }, identities: ADMIN },
    // Only http and https are saved (#80); on Linux Uri.TryCreate takes a path starting with "/" as an absolute file URL.
    { name: 'webhook-create-path', module: 'webhooks', method: 'POST', path: '/api/webhooks', json: { url: '/hooks/inventory' }, identities: ADMIN },
    { name: 'webhook-create-ftp', module: 'webhooks', method: 'POST', path: '/api/webhooks', json: { url: 'ftp://hooks.example.test/inventory' }, identities: ADMIN },
    { name: 'webhook-edit-missing', module: 'webhooks', method: 'POST', path: `/api/webhooks/${missing}`, route: '/api/webhooks/{id:int}', json: { enabled: false } },
    { name: 'webhook-edit-ftp', module: 'webhooks', method: 'POST', path: `/api/webhooks/${missing}`, route: '/api/webhooks/{id:int}', json: { url: 'ftp://hooks.example.test/inventory' }, identities: ADMIN },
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

    // The shared label sizes of the Barcode Sheet (#14); modules.json lists it for reports too
    { name: 'label-sizes-bad-body', module: 'labels', method: 'POST', path: '/api/label-sizes', json: {} },

    // Off in the seed; with the module on: server/test/scan-views-routes.test.ts
    { name: 'scan-review-off', module: 'scan-views', method: 'POST', path: '/api/scan/review', json: {} },
]);
