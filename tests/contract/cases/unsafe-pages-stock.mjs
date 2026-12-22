// The stock bookings of the item window (page handlers of /Inventory until #65 step 10a, now /api/inventory) and the
// client import (/Clients?handler=ImportCsv), sent so that nothing is changed, the same way as
// unsafe-pages-inventory.mjs: a quantity below 1, a record already returned, an item of the wrong kind or an id that
// does not exist, and an import without a file. withoutCsrf adds each request once more without the antiforgery token.
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { withoutCsrf } from '../lib/cases.mjs';

const { item, missing } = F;
const WRITERS = ['admin', 'manager'];
const post = (name, action, json, more = {}) =>
    ({ name, method: 'POST', path: `/api/inventory/${action}`, json, owner: '/Inventory', ...more });
const writers = (name, action, json) => post(name, action, json, { identities: WRITERS });

// The client import answers with its message in the address of /Clients (since #65 step 10f; before, it was kept in a cookie
// for the next view), so each language posts and then opens the address it got.
const NO_FILE = { de: 'Eine CSV-Datei mit höchstens 2 MB auswählen.', en: 'Choose a CSV file no larger than 2 MB.' };
const clientImport = lang => [
    {
        name: `clients-import-empty-${lang}`, method: 'POST', path: '/Clients?handler=ImportCsv', form: {}, owner: '/Clients',
        identities: WRITERS, langs: [lang],
    },
    { name: `clients-import-empty-${lang}-shown`, path: `/Clients?problem=${encodeURIComponent(NO_FILE[lang])}`, identities: WRITERS, langs: [lang] },
];

export default withoutCsrf([
    post('check-out-zero', 'checkout', { itemId: item.tester, checkedOutBy: 'Ada Example', quantity: 0 }),
    writers('check-out-missing', 'checkout', { itemId: missing, checkedOutBy: 'Ada Example', quantity: 1 }),
    writers('check-out-consumable', 'checkout', { itemId: item.ties, checkedOutBy: 'Ada Example', quantity: 1 }),

    post('check-in-returned', 'checkin', { recordId: F.returnedRecord }),
    writers('check-in-missing', 'checkin', { recordId: missing }),
    post('mark-lost-returned', 'lost', { recordId: F.returnedRecord }),
    writers('mark-lost-missing', 'lost', { recordId: missing }),
    post('mark-found-returned', 'found', { recordId: F.returnedRecord }),
    writers('mark-found-missing', 'found', { recordId: missing }),
    post('write-off-returned', 'writeoff', { recordId: F.returnedRecord }),
    writers('write-off-missing', 'writeoff', { recordId: missing }),

    post('consume-zero', 'consume', { itemId: item.ties, quantity: 0 }),
    writers('consume-reusable', 'consume', { itemId: item.tester, quantity: 1 }),
    writers('consume-missing', 'consume', { itemId: missing, quantity: 1 }),
    post('restock-zero', 'restock', { itemId: item.ties, quantity: 0 }),
    writers('restock-reusable', 'restock', { itemId: item.tester, quantity: 1 }),

    {
        name: 'clients-import-refused', method: 'POST', path: '/Clients?handler=ImportCsv', form: {}, owner: '/Clients',
        identities: ['anonymous', 'viewer', 'staff', 'apikey', 'tray'],
    },
    // A post that names no handler of the page changes nothing
    ...['/Clients', '/Clients/Index'].map((path, i) => (
        { name: `clients-post-plain${i === 0 ? '' : '-alias'}`, method: 'POST', path, form: {}, owner: '/Clients', identities: ['admin'], langs: ['en'] })),
    ...clientImport('de'),
    ...clientImport('en'),
]);
