// Phase B, the contracts of the clients (#461). The module is off in the seed, as in a new installation, and the seed has none, so every other record of
// the contract test shows the app without them; the rows of lib/service-fixtures.mjs are there for this area only, and the module is on for each request
// (`setting`), but for those that say so. First what is read, then each change and what it refuses, and at the end the checkouts that
// name an entry, which are never refused for it. A refusal writes nothing, so it is sent in both languages.
import { REPORT_FINGERPRINT } from '../cases/fingerprints.mjs';
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { S, setUpServices } from '../lib/service-fixtures.mjs';

const ON = { 'module.services.enabled': 'true' }, NAMED = { ...ON, 'module.services.name': 'S <i>Sub Services</i>' };
const both = c => [c, { ...c, name: `${c.name}-de`, lang: 'de' }];
const get = (name, path, more = {}) => ({ name, method: 'GET', path, identity: 'viewer', setting: ON, ...more });
const page = (name, path, more = {}) => both(get(name, path, { fingerprint: true, ...more }));
// Reports > Checked Out, only what is of this area: the page, and its file
const report = (name, query, more) => page(`services-report-${name}`, `/Reports?tab=checkout&${query}`, { fingerprint: REPORT_FINGERPRINT, ...more });
const file = (name, path, more) => both(get(`services-csv-${name}`, path, { bytes: true, ...more }));
const EVERY = 'show=All&from=&q=s+drill', HISTORY = { route: '/api/clients/{id:int}/history.csv' };
/** The same request while the module is off. */
const off = c => ({ ...c, name: `${c.name}-off`, setting: undefined });
const post = (name, action, json, more = {}) => ({ name, path: `/api/services/${action}`, json, identity: 'manager', setting: ON, idTable: 'ClientServices', ...more });
const refused = (name, action, json, more) => both(post(name, action, json, more));
const ofClient = (name, id) => get(name, `/api/clients/${id}/services`, { route: '/api/clients/{id:int}/services' });
/** What is out gets another entry, or with null none. */
const record = name => ({ recordId: S.out[name], kitCheckoutId: null }), kitOut = name => ({ recordId: null, kitCheckoutId: S.kitOut[name] });
const assign = (name, serviceId, rows, more = {}) => post(name, 'assign', { serviceId, rows }, { identity: 'staff', idTable: undefined, ...more });
const unassigned = (name, serviceId, rows, more) => both(assign(name, serviceId, rows, more));
/** A checkout with an entry: booked with it when it fits, else without one and without a word. */
const book = (name, path, json, more = {}) => ({ name, path, json, identity: 'staff', setting: ON, idTable: 'CheckoutRecords', ...more });
const checkout = (name, serviceId, more = {}, rest = {}) => book(name, '/api/inventory/checkout', { itemId: S.item, checkedOutBy: 'Ada Example', clientId: F.client, quantity: 1, serviceId, ...more }, rest);
// A prepared order (#454), made here and not by the fixtures: while one is open every page links to the orders
const ORDER = '<services-order:PreparedOrders:1>', order = (name, action, json, more = {}) =>
    book(name, `/api/orders${action === '' ? '' : `/${ORDER}/${action}`}`, { requestId: name, ...json }, { route: `/api/orders${action === '' ? '' : `/{id:int}/${action}`}`, setting: { ...ON, 'module.orders.enabled': 'true' }, ...more });
const handOver = (name, quantity, serviceId, after) => order(name, 'handover', { clientId: F.client, forName: 'Ada Example', jobNumber: 'S-J2', serviceId, lines: [{ itemId: S.item, unitId: null, quantity }] }, { after });
const FIELDS = { name: ' S new ', number: ' S-9 ', startsOn: '2026-01-01', endsOn: '2099-06-30', notes: ' S note ' };

export const setUp = setUpServices;

const reads = [
    ...['read', 'forever', 'planned', 'ended'].map(name => get(`services-one-${name}`, `/api/services/${S[name]}`, { route: '/api/services/{id:int}' })),
    get('services-one-missing', `/api/services/${F.missing}`, { route: '/api/services/{id:int}' }),
    // What the checkouts say about it (#461): an item, a kit, a client
    ...[['item', S.item], ['kit', S.kitItem]].map(([name, id]) => get(`services-status-${name}`, `/api/inventory/status/${id}`, { route: '/api/inventory/status/{id:int}' })),
    get('services-status-staff', `/api/inventory/status/${S.item}`, { route: '/api/inventory/status/{id:int}', identity: 'staff' }),
    get('services-history', `/api/clients/${F.client}/history`, { route: '/api/clients/{id:int}/history' }),
    ofClient('services-client', F.client), ofClient('services-client-missing', F.missing),
];

export default [
    ...reads,
    ...reads.map(off),
    ...page('services-page', '/Services'), ...page('services-page-manager', `/Services?client=${F.client}&add=1`, { identity: 'manager' }), ...page('services-page-ended', '/Services?show=ended'),
    ...page('services-page-named', '/Services?show=all&q=s', { identity: 'admin', setting: NAMED }), ...page('services-page-none', '/Services?q=nothing', { identity: 'staff' }),
    off(get('services-page', '/Services')),
    // The window of a client gets a part more, and is as ever while the module is off
    ...page('services-clients', '/Clients', { identity: 'manager' }), ...page('services-clients', '/Clients', { identity: 'manager' }).map(off),

    // The report: one entry, any, one without a checkout, one of another client than the filter says; and as ever while the module is off, also when asked for one
    ...report('all', EVERY), ...report('read', `${EVERY}&service=${S.read}`), ...report('any', `${EVERY}&service=any`), ...report('unused', `service=${S.planned}`, { identity: 'admin' }),
    ...report('other', `client=${F.client}&service=${S.other}`), ...report('named', `client=${F.client}&service=${S.read}`, { identity: 'manager', setting: NAMED }),
    ...report('read', `${EVERY}&service=${S.read}`).map(off),
    ...file('report', `/Reports?handler=ExportCheckoutsCsv&${EVERY}`), ...file('report-read', `/Reports?handler=ExportCheckoutsCsv&${EVERY}&service=${S.read}`, { setting: NAMED }),
    ...file('report-read', `/Reports?handler=ExportCheckoutsCsv&${EVERY}&service=${S.read}`).map(off),
    ...file('client', `/api/clients/${F.client}/history.csv`, HISTORY), ...file('client', `/api/clients/${F.client}/history.csv`, HISTORY).map(off),

    post('service-add', 'add', { requestId: 'services-add', clientId: F.client, ...FIELDS }),
    // The same request once more: the same answer, and nothing is written
    post('service-add-again', 'add', { requestId: 'services-add', clientId: F.client, ...FIELDS }, { after: 'service-add' }),
    post('service-add-name', 'add', { clientId: F.client, name: 'S new' }, { identity: 'admin' }),
    ...refused('service-add-no-client', 'add', FIELDS),
    ...refused('service-add-client-gone', 'add', { ...FIELDS, clientId: F.missing }),
    ...refused('service-add-no-name', 'add', { ...FIELDS, clientId: F.client, name: ' ' }),
    ...refused('service-add-long-name', 'add', { ...FIELDS, clientId: F.client, name: 'S'.repeat(101) }),
    ...refused('service-add-long-number', 'add', { ...FIELDS, clientId: F.client, number: 'S'.repeat(51) }),
    ...refused('service-add-no-day', 'add', { ...FIELDS, clientId: F.client, startsOn: '2026-02-30' }),
    ...refused('service-add-end-first', 'add', { ...FIELDS, clientId: F.client, endsOn: '2025-12-31' }),
    post('service-add-staff', 'add', { ...FIELDS, clientId: F.client }, { identity: 'staff' }),

    post('service-change', 'change', { id: S.change, ...FIELDS }),
    post('service-change-same', 'change', { id: S.change, ...FIELDS }, { after: 'service-change' }),
    ...refused('service-change-end-first', 'change', { id: S.change, ...FIELDS, endsOn: '2025-12-31' }),
    ...refused('service-change-missing', 'change', { id: F.missing, ...FIELDS }),

    ...refused('service-delete-record', 'delete', { id: S.record }),
    ...refused('service-delete-kit', 'delete', { id: S.kit }),
    post('service-delete', 'delete', { id: S.remove }),
    ...refused('service-delete-again', 'delete', { id: S.remove }, { after: 'service-delete' }),

    // ── What is out ──
    assign('service-assign', S.change, [record('free'), record('second')]),
    assign('service-assign-same', S.change, [record('free'), record('second')], { after: 'service-assign' }),
    assign('service-assign-other', S.record, [record('free'), record('under')], { after: 'service-assign-same', identity: 'manager' }),
    assign('service-assign-none', null, [record('free')], { after: 'service-assign-other' }),
    // A kit and its member go together, whichever is named
    assign('service-assign-kit', S.change, [kitOut('out')]), assign('service-assign-member', S.ended, [record('member')], { after: 'service-assign-kit' }),
    ...unassigned('service-assign-missing', F.missing, [record('free')]), ...unassigned('service-assign-record-missing', S.change, [{ recordId: F.missing, kitCheckoutId: null }]),
    ...unassigned('service-assign-back', S.change, [record('back')]), ...unassigned('service-assign-kit-back', S.change, [kitOut('back')]), ...unassigned('service-assign-lost', S.change, [record('lost')]),
    ...unassigned('service-assign-nobody', S.change, [record('nobody')]),
    // One of them does not fit: nothing is written
    ...unassigned('service-assign-others', S.change, [record('second'), record('others')]), ...unassigned('service-assign-empty', S.change, []),
    ...unassigned('service-assign-both', S.change, [{ recordId: S.out.free, kitCheckoutId: S.kitOut.out }]),
    ...unassigned('service-assign-too-many', S.change, Array.from({ length: 501 }, () => record('free'))),
    assign('service-assign-viewer', S.change, [record('free')], { identity: 'viewer' }), off(assign('service-assign', S.change, [record('free')])),

    // ── At the checkout ──
    checkout('service-checkout', S.read), checkout('service-checkout-ended', S.ended), checkout('service-checkout-other', S.other), checkout('service-checkout-missing', F.missing),
    checkout('service-checkout-nobody', S.read, { checkedOutBy: 'Paula Person', clientId: null }), off(checkout('service-checkout', S.read)),
    ...both(checkout('service-checkout-odd', 'x')),
    book('service-list', '/api/scan/move', { requestId: 'services-list', to: 'Ada Example', clientId: F.client, serviceId: S.read, rows: [{ itemId: S.item, quantity: 2 }] }),
    book('service-list-again', '/api/scan/move', { requestId: 'services-list', to: 'Ada Example', clientId: F.client, serviceId: S.read, rows: [{ itemId: S.item, quantity: 2 }] }, { after: 'service-list' }),
    book('service-kit-checkout', '/api/inventory/kit/checkout', { kitId: S.kitItem, quantity: 1, checkedOutBy: 'Ada Example', clientId: F.client, serviceId: S.read }, { idTable: 'KitCheckouts' }),
    order('services-order', '', { clientId: F.client, jobNumber: 'S-J2', reviewOn: '2099-01-01' }, { idTable: 'PreparedOrders' }),
    order('services-order-add', 'add', { itemId: S.item, quantity: 2 }, { after: 'services-order' }),
    handOver('services-hand', 1, S.read, ['services-order', 'services-order-add']), handOver('services-hand-rest', 1, S.other, ['services-order', 'services-order-add', 'services-hand']),
];
