// The page handlers of the inventory list that edit items and categories (/Inventory?handler=...) and the routes of a kit's
// members (page handlers until #65 step 10e, now /api/inventory/kit), sent so that nothing is changed: the first case of a route goes to all seven identities, the further ones only to Admin and
// Manager, who may write, and every form is refused before the handler writes (an id that does not exist, an item of
// the wrong kind, an empty or taken name, no file). Viewer and Staff get a JSON 403, a redirect to the sign-in page
// (Delete) or back to the list (the import). The stock bookings are in unsafe-pages-stock.mjs. withoutCsrf adds each
// request once more without the antiforgery token.
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { withoutCsrf } from '../lib/cases.mjs';

const { item, missing } = F;
const WRITERS = ['admin', 'manager'];
const post = (name, handler, form, more = {}) =>
    ({ name, method: 'POST', path: `/Inventory?handler=${handler}`, form, owner: '/Inventory', ...more });
const writers = (name, handler, form) => post(name, handler, form, { identities: WRITERS });
// A new kit is refused while the kits module is off, and the routes of the members are not there then; the first case of
// each is sent with it off too (modules.json).
const KITS = { module: 'kits' };
const member = (name, action, json, more = {}) =>
    ({ name, method: 'POST', path: `/api/inventory/kit/${action}`, json, owner: '/Inventory', ...more });
const EDITORS = { identities: WRITERS };

export default withoutCsrf([
    post('create-item-empty', 'CreateItem', { name: ' ', quantity: '1', minimumQuantity: '0', itemType: 'Consumable' }),
    // A kit is refused only while the kits module is off; with it on, this form would make one.
    post('create-kit-module-off', 'CreateItem', { name: 'Contract Kit', quantity: '1', minimumQuantity: '0', itemType: 'Kit' },
        { ...KITS, offOnly: true }),

    post('edit-item-missing', 'EditItem', { id: String(missing), name: 'Nothing', quantity: '1', minimumQuantity: '0' }),

    post('delete-missing', 'Delete', { id: String(missing) }),

    post('create-category-empty', 'CreateCategory', { name: '' }),
    writers('create-category-taken', 'CreateCategory', { name: 'Tools' }),

    // No file: the form is answered before anything is read.
    post('import-csv-empty', 'ImportCsv', {}),

    post('convert-missing', 'ConvertItemType', { id: String(missing) }),
    writers('convert-kit', 'ConvertItemType', { id: String(item.kit) }),
    writers('convert-checked-out', 'ConvertItemType', { id: String(item.tester) }),

    member('kit-link-missing', 'link', { kitId: missing, componentItemId: item.tape, quantity: 1 }, KITS),
    member('kit-link-not-kit', 'link', { kitId: item.ties, componentItemId: item.tape, quantity: 1 }, EDITORS),
    member('kit-link-self', 'link', { kitId: item.kit, componentItemId: item.kit, quantity: 1 }, EDITORS),
    member('kit-unlink-missing', 'unlink', { kitId: missing, componentItemId: item.ties }, KITS),
    member('kit-unlink-not-kit', 'unlink', { kitId: item.ties, componentItemId: item.tape }, EDITORS),
    // Refused since step 10e (#83 item 3); it answered success and wrote a row into the log before
    member('kit-unlink-not-member', 'unlink', { kitId: item.kit, componentItemId: item.tape }, EDITORS),
    member('kit-set-qty-missing', 'quantity', { kitId: missing, componentItemId: item.ties, quantity: 2 }, KITS),
    member('kit-set-qty-not-member', 'quantity', { kitId: item.kit, componentItemId: item.tape, quantity: 2 }, EDITORS),
]);
