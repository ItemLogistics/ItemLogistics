// The stock bookings of the inventory list (/Inventory?handler=CheckOutItem and the others) and the client import
// (/Clients?handler=ImportCsv), sent so that nothing is changed, the same way as unsafe-pages-inventory.mjs: a quantity
// below 1, a record already returned, an item of the wrong kind or an id that does not exist, and an import without a
// file. Viewer and Staff get a JSON 403 for a booking and a redirect to the sign-in page for the import. withoutCsrf
// adds each request once more without the antiforgery token.
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { withoutCsrf } from '../lib/cases.mjs';

const { item, missing } = F;
const WRITERS = ['admin', 'manager'];
const post = (name, handler, form, more = {}) =>
    ({ name, method: 'POST', path: `/Inventory?handler=${handler}`, form, owner: '/Inventory', ...more });
const writers = (name, handler, form) => post(name, handler, form, { identities: WRITERS });

// The client import keeps its message in TempData (a cookie) for the next view of /Clients, so each language posts and
// then shows the list once, and the cookie is gone again for the later cases.
const clientImport = lang => [
    {
        name: `clients-import-empty-${lang}`, method: 'POST', path: '/Clients?handler=ImportCsv', form: {}, owner: '/Clients',
        identities: WRITERS, langs: [lang],
    },
    { name: `clients-import-empty-${lang}-shown`, path: '/Clients', identities: WRITERS, langs: [lang] },
];

export default withoutCsrf([
    post('check-out-zero', 'CheckOutItem', { itemId: String(item.tester), checkedOutBy: 'Ada Example', quantity: '0' }),
    writers('check-out-missing', 'CheckOutItem', { itemId: String(missing), checkedOutBy: 'Ada Example', quantity: '1' }),
    writers('check-out-consumable', 'CheckOutItem', { itemId: String(item.ties), checkedOutBy: 'Ada Example', quantity: '1' }),

    post('check-in-returned', 'CheckInItem', { recordId: String(F.returnedRecord) }),
    writers('check-in-missing', 'CheckInItem', { recordId: String(missing) }),
    post('mark-lost-returned', 'MarkLostItem', { recordId: String(F.returnedRecord) }),
    writers('mark-lost-missing', 'MarkLostItem', { recordId: String(missing) }),
    post('mark-found-returned', 'MarkFoundItem', { recordId: String(F.returnedRecord) }),
    writers('mark-found-missing', 'MarkFoundItem', { recordId: String(missing) }),
    post('write-off-returned', 'WriteOffItem', { recordId: String(F.returnedRecord) }),
    writers('write-off-missing', 'WriteOffItem', { recordId: String(missing) }),

    post('consume-zero', 'ConsumeItem', { itemId: String(item.ties), quantity: '0' }),
    writers('consume-reusable', 'ConsumeItem', { itemId: String(item.tester), quantity: '1' }),
    writers('consume-missing', 'ConsumeItem', { itemId: String(missing), quantity: '1' }),
    post('restock-zero', 'RestockItem', { itemId: String(item.ties), quantity: '0' }),
    writers('restock-reusable', 'RestockItem', { itemId: String(item.tester), quantity: '1' }),

    {
        name: 'clients-import-refused', method: 'POST', path: '/Clients?handler=ImportCsv', form: {}, owner: '/Clients',
        identities: ['anonymous', 'viewer', 'staff', 'apikey', 'tray'],
    },
    ...clientImport('de'),
    ...clientImport('en'),
]);
