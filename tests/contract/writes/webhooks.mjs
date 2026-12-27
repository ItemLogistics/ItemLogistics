// Phase B, webhooks (/api/webhooks: create, test, change, delete) and what a stock change sends. The endpoint created here
// points at the harness's own receiver on 127.0.0.1 (lib/receiver.mjs), whose address changes with every run, so the
// seed cannot add it: the cases after the create work on the endpoint it made and say so (after). The test delivery
// and the deliveries of the consume after it are recorded (deliveries), and that nothing is sent while the webhooks
// module is off. It is deleted right after, so every other write of phase B runs with all endpoints off, as seeded.
import { W } from '../lib/write-fixtures.mjs';

const created = '<webhook-create:WebhookEndpoints:1>';

export default [
    { name: 'webhook-create', path: '/api/webhooks', json: ({ hook }) => ({ url: hook, events: 'all', secret: W.webhookSecret }) },
    { name: 'webhook-test', path: `/api/webhooks/${created}/test`, route: '/api/webhooks/{id:int}/test', webhook: 1, after: 'webhook-create' },
    // Goes below the minimum: "item.consumed" and "item.lowstock". The endpoint's last status and time were set by the test.
    {
        name: 'webhook-consume', path: '/api/inventory/consume', identity: 'staff', webhook: 2, after: 'webhook-test',
        json: { itemId: W.item.glue, quantity: 1, notes: 'Webhook check' },
    },
    // The same with the webhooks module off: nothing is sent, although the endpoint is on
    {
        name: 'webhook-consume-module-off', path: '/api/inventory/consume', identity: 'staff', webhook: 0, moduleOff: 'webhooks',
        after: 'webhook-create', json: { itemId: W.item.rope, quantity: 1 },
    },
    // Switched off: the address, the secret and the last status stay
    {
        name: 'webhook-off', path: `/api/webhooks/${created}`, route: '/api/webhooks/{id:int}', json: { enabled: false }, after: 'webhook-consume',
    },
    // The removed row shows the status of the last delivery. Sent also when a case before failed, so that the endpoint
    // never stays on for the areas after this one.
    {
        name: 'webhook-delete', path: `/api/webhooks/${created}/delete`, route: '/api/webhooks/{id:int}/delete', after: 'webhook-consume',
        cleanup: true,
    },
    // Everything but the switch: it stays off, as seeded
    {
        name: 'webhook-edit', path: `/api/webhooks/${W.webhook.remove}`, route: '/api/webhooks/{id:int}',
        json: { url: ' https://hooks.example.test/changed ', events: 'item.lost,item.found', secret: 'another-secret' },
    },
    { name: 'webhook-delete-seeded', path: `/api/webhooks/${W.webhook.remove}/delete`, route: '/api/webhooks/{id:int}/delete' },
];
