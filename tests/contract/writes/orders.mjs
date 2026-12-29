// Phase B, the prepared orders (#454). The module is off in the seed, as in a new installation, and the seed has no order, so every other record of
// the contract test shows the app without them; the rows of lib/order-fixtures.mjs are there for this area only, and the module is on for each request
// (`setting`), but for those that say so. First what is read, then each booking and what it refuses. A refusal writes nothing, so it is sent in both languages.
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { P, setUpOrders } from '../lib/order-fixtures.mjs';

const { item, unit, order, record } = P, ON = { 'module.orders.enabled': 'true' }, DAY = '2099-02-01';
const both = c => [c, { ...c, name: `${c.name}-de`, lang: 'de' }];
const get = (name, path, more = {}) => ({ name, method: 'GET', path, identity: 'viewer', setting: ON, ...more });
const page = (name, path, more = {}) => both(get(name, path, { fingerprint: true, ...more }));
/** The same request while the module is off. */
const off = c => ({ ...c, name: `${c.name}-off`, setting: undefined });
const one = id => get(`orders-one-${id}`, `/api/orders/${order[id]}`, { route: '/api/orders/{id:int}' });
const post = (name, path, json, more = {}) => ({
    name, path: `/api/orders${path}`, json, identity: 'staff', setting: ON, idTable: 'PreparedOrders', ...(path === '' ? {} : { route: `/api/orders/{id:int}${path.replace(/^\/\d+/, '')}` }), ...more,
});
// Each with a request number of its own, which is the name of the case
const book = (name, path, json, more) => post(name, path, { requestId: `orders-${name}`, ...json }, more);
const refused = (name, path, json, more) => both(book(name, path, json, more));
const line = (itemId, quantity, unitId = null) => ({ itemId, unitId, quantity });
const WHO = { clientId: null, forName: 'Paula Person', jobNumber: null }, HAND = { clientId: F.client, forName: 'Ada Example', jobNumber: 'P-2' };

export const setUp = setUpOrders;

const reads = [
    get('orders-list', '/api/orders'), get('orders-list-ended', '/api/orders?show=ended'), get('orders-list-client', `/api/orders?client=${F.client}`),
    ...['read', 'empty', 'handed', 'cancelled'].map(one), get('orders-one-missing', `/api/orders/${F.missing}`, { route: '/api/orders/{id:int}' }),
];
const pages = [
    ...page('orders-page', '/Orders'), ...page('orders-page-staff', `/Orders?open=${order.read}`, { identity: 'staff' }), ...page('orders-page-ended', '/Orders?show=ended'),
];

export default [
    ...reads,
    ...reads.map(off),
    ...pages,
    // Still there while the module is off, as orders are open
    ...pages.map(off),

    book('order-create', '', { forName: ' Paula New ', wanted: 'P wanted', jobNumber: 'P-9', locationId: P.shelf, reviewOn: DAY }),
    // The same request once more: the same answer, and nothing is written
    { ...book('order-create', '', { forName: ' Paula New ', wanted: 'P wanted', jobNumber: 'P-9', locationId: P.shelf, reviewOn: DAY }), name: 'order-create-again', after: 'order-create' },
    book('order-create-client', '', { clientId: F.client, reviewOn: DAY }, { identity: 'admin' }),
    ...refused('order-create-nobody', '', { reviewOn: DAY }),
    ...refused('order-create-no-day', '', { forName: 'Paula New' }),
    ...refused('order-create-client-gone', '', { clientId: F.missing, reviewOn: DAY }),
    ...both(off(book('order-create-refused', '', { forName: 'Paula New', reviewOn: DAY }))),

    book('order-change', `/${order.change}`, { clientId: F.client, wanted: 'P new', jobNumber: 'P-3', locationId: P.shelf, reviewOn: DAY }, { identity: 'manager' }),
    ...refused('order-change-ended', `/${order.handed}`, { forName: 'Paula Person', reviewOn: DAY }),
    post('order-ready', `/${order.add}/ready`, { ready: true }),
    post('order-ready-not', `/${order.back}/ready`, { ready: false }),
    ...both(post('order-ready-missing', `/${F.missing}/ready`, { ready: true })),

    book('order-add', `/${order.add}/add`, { itemId: item.work, quantity: 2 }),
    book('order-add-more', `/${order.add}/add`, { itemId: item.work }, { after: 'order-add' }),
    book('order-add-consumable', `/${order.add}/add`, { itemId: item.paste, quantity: 4 }),
    book('order-add-piece', `/${order.add}/add`, { itemId: item.work, unitId: unit.shelf, recordId: 0 }),
    ...both(book('order-add-piece-again', `/${order.add}/add`, { itemId: item.work, unitId: unit.shelf }, { after: 'order-add-piece' })),
    book('order-add-piece-in-check', `/${order.add}/add`, { itemId: item.work, unitId: unit.check }),
    // One is out without a number, so it is asked where this one was
    ...refused('order-add-piece-where', `/${order.add}/add`, { itemId: item.work, unitId: unit.maybe }),
    ...refused('order-add-too-many', `/${order.add}/add`, { itemId: item.paste, quantity: 1000 }),
    ...refused('order-add-kit', `/${order.add}/add`, { itemId: item.kit }),
    ...refused('order-add-nothing-there', `/${order.add}/add`, { itemId: item.none }),
    ...refused('order-add-cancelled', `/${order.cancelled}/add`, { itemId: item.work }),
    ...both(off(book('order-add-refused', `/${order.add}/add`, { itemId: item.work }))),

    book('order-back', `/${order.back}/putback`, { lines: [line(item.work, 1, unit.back), line(item.work, 1), line(item.paste, 2)] }),
    ...refused('order-back-nothing', `/${order.back}/putback`, { lines: [] }),
    ...refused('order-back-many', `/${order.back}/putback`, { lines: Array.from({ length: 2001 }, () => line(1, 1)) }),
    // Every other booking of a piece of an order is refused
    ...both({ name: 'order-piece-checkin', path: '/api/inventory/checkin', json: { recordId: record.read }, identity: 'staff' }),

    ...refused('order-hand-other-client', `/${order.hand}/handover`, { ...HAND, clientId: null, lines: [line(item.work, 1, unit.hand)] }),
    ...refused('order-hand-nothing', `/${order.hand}/handover`, { ...HAND, lines: [] }),
    book('order-hand', `/${order.hand}/handover`, { ...HAND, lines: [line(item.work, 1, unit.hand), line(item.paste, 2)] }),
    book('order-hand-rest', `/${order.hand}/handover`, { ...HAND, lines: [line(item.work, 2), line(item.paste, 4)] }, { after: 'order-hand' }),
    ...both(book('order-hand-over', `/${order.hand}/handover`, { ...HAND, lines: [line(item.work, 1)] }, { after: 'order-hand-rest' })),

    ...refused('order-cancel-changed', `/${order.cancel}/cancel`, { lines: [line(item.work, 2)] }),
    book('order-cancel', `/${order.cancel}/cancel`, { lines: [line(item.work, 2), line(item.paste, 3)] }),
    // Its piece gets that location, and at the check place it goes into check
    book('order-cancel-place', `/${order.place}/cancel`, { lines: [line(item.work, 1, unit.place)], locationId: P.shelf }),
    // While the module is off an open order is ended
    off(book('order-finish', `/${order.finish}/cancel`, { lines: [line(item.work, 1)], locationId: P.check })),
];
