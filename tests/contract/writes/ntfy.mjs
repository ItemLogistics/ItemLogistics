// Phase B, ntfy pushes: what a stock change, a sign-in and the Test button send to the ntfy server. The seed sets up no
// ntfy, so every other write runs with it off. Each case here sets it up for its own request only (ntfy: true): the
// receiver on 127.0.0.1 (lib/receiver.mjs) as the server, a topic, a token and every kind of push on, put back after
// the pushes came (lib/modules.mjs, ntfyOn). The server's address changes with every run, so the seed cannot set it,
// for the reason writes/webhooks.mjs gives. Recorded per push (pushes): method, path (/<topic>), content type, the
// headers Title, Priority and Tags, whether the token was sent, and the text. Each case has rows of its own
// (lib/notify-fixtures.mjs).
//
// The "Scan several" lists run after writes/scan.mjs: its first case removes the lists of the base seed, which every
// saved list would otherwise do here.
import { PASSWORD } from '../lib/fixtures.mjs';
import { N } from '../lib/notify-fixtures.mjs';
import { P } from '../lib/page-fixtures.mjs';

const { item, record, kitCheckout, scan } = N;
const post = (name, path, json, more = {}) => ({ name, path, json, ntfy: true, push: 1, ...more });

export default [
    post('ntfy-checkout', '/api/inventory/checkout', { itemId: item.checkout, checkedOutBy: 'Bob Builder', quantity: 1 },
        { identity: 'staff' }),
    // In German: the push text does not follow the language of the request
    post('ntfy-checkin', '/api/inventory/checkin', { recordId: record.checkin }, { identity: 'staff', lang: 'de' }),
    post('ntfy-lost', '/api/inventory/lost', { recordId: record.lost }, { identity: 'manager' }),
    // Goes below the minimum: the low-stock push (a consume itself sends none)
    post('ntfy-consume-low', '/api/inventory/consume', { itemId: item.lowStock, quantity: 2 }, { identity: 'staff' }),
    // The kit's name in the push of an item
    post('ntfy-kit-checkout', '/api/inventory/kit/checkout', { kitId: item.kit, quantity: 1, checkedOutBy: 'Bob Builder' },
        { identity: 'staff' }),
    post('ntfy-kit-checkin', '/api/inventory/kit/checkin', { kitCheckoutId: kitCheckout.returnKit }, { identity: 'staff' }),
    // Three items booked at once: one push for the list
    post('ntfy-scan-three', '/api/scan/move', {
        requestId: scan.three, to: 'Bob Builder',
        rows: [{ itemId: item.scanSaw, quantity: 2 }, { itemId: item.scanLamp, quantity: 1 }, { itemId: item.scanMeter, quantity: 1 }],
    }, { identity: 'staff' }),
    // One item: the text of a single checkout
    post('ntfy-scan-single', '/api/scan/move', { requestId: scan.single, to: 'Bob Builder', rows: [{ itemId: item.scanSingle }] },
        { identity: 'staff' }),
    // A sign-in with a new jar, as a user of its own: the login push with the user's display name. .NET sends it without
    // awaiting it, from a service of the request (Login.cshtml.cs), so it can be lost when the request ends first; it
    // came in every run so far. Node sends it as part of the sign-in (#65 step 6c).
    {
        name: 'ntfy-login', path: '/Auth/Login', identity: 'anonymous', owner: '/Auth/Login', verify: 'signed-in', ntfy: true,
        push: 1, form: { username: P.username.ntfyLogin, password: PASSWORD, returnUrl: '/Inventory' },
    },
    // The Test button of the Settings page
    { name: 'ntfy-test', path: '/api/ntfy/test', ntfy: true, push: 1 },
];
