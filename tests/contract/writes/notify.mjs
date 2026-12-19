// Phase B, which webhook endpoints a stock change goes to: an endpoint subscribed to item.checkout only gets a checkout,
// nothing of a consume below the minimum (item.consumed, item.lowstock), and one delivery per row of a "Scan several"
// list; an endpoint that is off gets nothing. The endpoint is created here and points at the harness's own receiver
// (lib/receiver.mjs), as in writes/webhooks.mjs, and is deleted right after, so every other write runs with all
// endpoints off, as seeded. The endpoint that is off is the base seed's, pointed at the receiver for its case only
// (pointHook), so a delivery to it would show. Each case has rows of its own (lib/notify-fixtures.mjs); the list runs
// after writes/scan.mjs (see writes/ntfy.mjs).
import { N } from '../lib/notify-fixtures.mjs';
import { W } from '../lib/write-fixtures.mjs';

const { item, scan } = N;
const created = '<notify-create:WebhookEndpoints:1>';
const CREATE = 'notify-create';

export default [
    { name: CREATE, path: '/api/webhooks', json: ({ hook }) => ({ url: hook, events: 'item.checkout', secret: W.webhookSecret }) },
    {
        name: 'notify-checkout', path: '/api/inventory/checkout', identity: 'staff', webhook: 1, after: CREATE,
        json: { itemId: item.hookDrill, checkedOutBy: 'Bob Builder', quantity: 1 },
    },
    {
        name: 'notify-consume-low', path: '/api/inventory/consume', identity: 'staff', webhook: 0, after: CREATE,
        json: { itemId: item.hookGlue, quantity: 2 },
    },
    {
        // The endpoint's LastStatus is already 200 from notify-checkout's delivery: only LastSentAt changes here
        name: 'notify-scan-three', path: '/api/scan/move', identity: 'staff', webhook: 3, after: [CREATE, 'notify-checkout'],
        json: {
            requestId: scan.hooks, to: 'Bob Builder',
            rows: [{ itemId: item.hookSaw }, { itemId: item.hookLamp, quantity: 2 }, { itemId: item.hookMeter }],
        },
    },
    // The removed row shows the status of the last delivery. Sent also when a case before failed, so that the endpoint
    // never stays on for the areas after this one.
    {
        name: 'notify-delete', path: `/api/webhooks/${created}/delete`, route: '/api/webhooks/{id:int}/delete',
        after: [CREATE, 'notify-checkout', 'notify-scan-three'],
        cleanup: true,
    },
    // Every endpoint off: the base seed's, subscribed to all, is pointed at the receiver and gets nothing
    {
        name: 'notify-endpoint-off', path: '/api/inventory/checkout', identity: 'staff', webhook: 0, pointHook: N.seededHook,
        json: { itemId: item.hookOff, checkedOutBy: 'Bob Builder', quantity: 1 },
    },
];
