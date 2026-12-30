// The unsafe routes of single items (/api/inventory: move, locations/move, quick-add, checkout, checkin, checkin/undo, lost, writeoff/check, writeoff/shelf, consume, restock, units/link, units/add, units/rename, units/asset, units/condition, units/remove) and those of machines (/api/machines), sent
// so that nothing is changed: the first case of a route goes to all seven identities (the refused ones get 401 or 403),
// the further ones only to the roles that are let through. Every body is refused by the handler before it writes: a
// quantity below 1, an id that does not exist, an item of the wrong kind, or a record that is already returned (see the
// handlers in server/src/modules and server/src/stock). withoutCsrf adds each request once more without the antiforgery token;
// one checkout is sent once more with the token of another sign-in (wrongCsrf), which is refused the same way.
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { withoutCsrf, wrongCsrf } from '../lib/cases.mjs';

const { item, missing } = F;
const MANAGERS = ['admin', 'manager'];
const BOOKERS = ['admin', 'manager', 'staff'];
const post = (name, path, json, more = {}) => ({ name, method: 'POST', path, json, ...more });

const checkoutMissing = post('checkout-item-missing', '/api/inventory/checkout', { itemId: missing, checkedOutBy: 'Ada Example', quantity: 1 },
    { identities: BOOKERS });

export default [...withoutCsrf([
    post('move-empty', '/api/inventory/move', {}),
    post('move-null', '/api/inventory/move', null, { identities: BOOKERS }),
    post('move-item-missing', '/api/inventory/move', { itemId: missing, locationId: 1 }, { identities: BOOKERS }),
    // A form body to a JSON route: 400 with a JSON error (#80)
    { name: 'move-form', method: 'POST', path: '/api/inventory/move', form: { itemId: '1' }, identities: BOOKERS },

    // A location into another one (#23)
    post('move-location-empty', '/api/inventory/locations/move', {}),
    post('move-location-null', '/api/inventory/locations/move', null, { identities: BOOKERS }),
    post('move-location-missing', '/api/inventory/locations/move', { id: missing, parentId: 1 }, { identities: BOOKERS }),

    post('quick-add-empty', '/api/inventory/quick-add', {}),

    post('checkout-empty', '/api/inventory/checkout', {}),
    checkoutMissing,
    post('checkout-consumable', '/api/inventory/checkout', { itemId: item.ties, checkedOutBy: 'Ada Example', quantity: 1 },
        { identities: BOOKERS }),
    post('checkout-too-many', '/api/inventory/checkout', { itemId: item.tester, checkedOutBy: 'Ada Example', quantity: 5 },
        { identities: BOOKERS }),
    // Wrong types: 400 with a JSON error (#80)
    post('checkout-wrong-type', '/api/inventory/checkout', { itemId: 'one', quantity: 'two' }, { identities: BOOKERS }),

    // A piece with a serial number (#10) that is not there; phase A has none
    post('checkout-unit-missing', '/api/inventory/checkout', { itemId: item.tester, checkedOutBy: 'Ada Example', quantity: 1, unitId: missing },
        { identities: BOOKERS }),
    post('move-unit-missing', '/api/inventory/move', { itemId: item.tester, locationId: 1, unitId: missing }, { identities: BOOKERS }),
    post('units-link-empty', '/api/inventory/units/link', {}),
    post('units-link-returned', '/api/inventory/units/link', { id: missing, recordId: F.returnedRecord }, { identities: MANAGERS }),
    post('units-add-empty', '/api/inventory/units/add', {}),
    post('units-add-consumable', '/api/inventory/units/add', { itemId: item.ties, serialNumber: 'FXC' }, { identities: MANAGERS }),
    post('units-rename-empty', '/api/inventory/units/rename', {}),
    post('units-rename-missing', '/api/inventory/units/rename', { id: missing, serialNumber: 'FXC' }, { identities: MANAGERS }),
    // The additional number (#457): its module is off in the seed
    post('units-asset-empty', '/api/inventory/units/asset', {}),
    post('units-asset-off', '/api/inventory/units/asset', { id: missing, number: 'INV-1' }, { identities: MANAGERS, module: 'asset-number' }),
    // The condition (#455): the seed has none
    post('units-condition-empty', '/api/inventory/units/condition', {}),
    post('units-condition-missing', '/api/inventory/units/condition', { id: missing, conditionId: 1 }),
    // The prepared orders (#454): their module is off in the seed, which has none, so nothing can be made or set aside
    post('orders-create-off', '/api/orders', { forName: 'Ada Example', reviewOn: '2099-01-01' }, { identities: BOOKERS, module: 'orders' }),
    post('orders-add-off', `/api/orders/${missing}/add`, { itemId: item.tester }, { identities: BOOKERS, module: 'orders', route: '/api/orders/{id:int}/add' }),
    ...['', '/ready', '/putback', '/handover', '/cancel'].map(action => post(`orders-${action.slice(1) || 'change'}-empty`, `/api/orders/${missing}${action}`, {}, { route: `/api/orders/{id:int}${action}` })),
    // The contracts of the clients (#461): their module is off in the seed too
    ...['add', 'change', 'delete', 'assign'].map(action => post(`services-${action}-off`, `/api/services/${action}`, { id: missing, clientId: F.client, name: 'SLA' }, { module: 'services' })),
    // The software and the licences (#459): off in the seed as well
    ...['add', 'change', 'delete'].map(action => post(`software-${action}-off`, `/api/software/${action}`, { id: missing, kind: 'software', name: 'Debian' }, { module: 'software' })),
    ...['find', 'put', 'take', 'version'].map(action => post(`software-${action}-off`, `/api/software/${action}`, { softwareId: missing, unitId: missing, text: 'x' }, { module: 'software' })),
    ...['checked', 'renew', 'quiet'].map(action => post(`software-${action}-off`, `/api/software/${action}`, { id: missing }, { module: 'software' })),
    // The seals (#460): off in the seed as well
    ...['put', 'look', 'open', 'after-all', 'wrong-number'].map(action => post(`seals-${action}-off`, `/api/seals/${action}`, { unitId: missing, sealId: missing, number: 'FX-SEAL' }, { module: 'seals' })),
    post('software-key-off', `/api/software/${missing}/key`, {}, { module: 'software', route: '/api/software/{id:int}/key' }),
    // Without gone: 400 with a JSON error
    post('units-remove-empty', '/api/inventory/units/remove', {}),
    post('units-remove-missing', '/api/inventory/units/remove', { id: missing, gone: true }, { identities: MANAGERS }),

    // Machines of clients, and the missing number of an own one (#11)
    post('client-machine-add-empty', '/api/machines/client/add', {}, { module: 'machines' }),
    post('client-machine-add-client-missing', '/api/machines/client/add', { clientId: missing, name: 'PC', number: 'PC-1' }, { identities: BOOKERS, module: 'machines' }),
    post('client-machine-change-empty', '/api/machines/client/change', {}),
    post('client-machine-change-missing', '/api/machines/client/change', { id: missing, clientId: F.client, name: 'PC', number: 'PC-1' }, { identities: MANAGERS }),
    post('client-machine-delete-empty', '/api/machines/client/delete', {}),
    post('machine-number-empty', '/api/machines/number', {}, { module: 'machines' }),
    post('machine-number-consumable', '/api/machines/number', { itemId: item.ties, number: 'FXC' }, { identities: BOOKERS, module: 'machines' }),

    post('checkin-empty', '/api/inventory/checkin', {}),
    post('checkin-returned', '/api/inventory/checkin', { recordId: F.returnedRecord }, { identities: BOOKERS }),

    // A return that was long ago cannot be taken back (#199)
    post('checkin-undo-empty', '/api/inventory/checkin/undo', {}),
    post('checkin-undo-old', '/api/inventory/checkin/undo', { recordId: F.returnedRecord, checkedInAt: '2026-01-02T00:00:00.000Z', notes: null }, { identities: BOOKERS }),

    post('lost-empty', '/api/inventory/lost', {}),
    post('lost-returned', '/api/inventory/lost', { recordId: F.returnedRecord }, { identities: MANAGERS }),

    // Written off without being lost (#455)
    post('writeoff-check-empty', '/api/inventory/writeoff/check', {}),
    post('writeoff-check-returned', '/api/inventory/writeoff/check', { recordId: F.returnedRecord, quantity: 1, placeId: 1, inCheck: 1 }, { identities: MANAGERS }),
    post('writeoff-shelf-empty', '/api/inventory/writeoff/shelf', {}),
    post('writeoff-shelf-missing', '/api/inventory/writeoff/shelf', { unitId: missing }, { identities: MANAGERS }),

    post('consume-empty', '/api/inventory/consume', {}),
    post('consume-item-missing', '/api/inventory/consume', { itemId: missing, quantity: 1 }, { identities: BOOKERS }),
    post('consume-reusable', '/api/inventory/consume', { itemId: item.tester, quantity: 1 }, { identities: BOOKERS }),
    post('consume-too-many', '/api/inventory/consume', { itemId: item.tape, quantity: 100 }, { identities: BOOKERS }),

    post('restock-empty', '/api/inventory/restock', {}),
    post('restock-reusable', '/api/inventory/restock', { itemId: item.tester, quantity: 1 }, { identities: MANAGERS }),
]), wrongCsrf(checkoutMissing, 'viewer')];
