// The page handlers of the inventory list that edit items, categories and kits (/Inventory?handler=...), sent so that
// nothing is changed: the first case of a route goes to all seven identities, the further ones only to Admin and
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
// The kit handlers answer an error while the kits module is off; the first case of each is sent with it off too
// (modules.json).
const KITS = { module: 'kits' };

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

    post('kit-link-missing', 'KitLink', { kitId: String(missing), componentItemId: String(item.tape), quantity: '1' }, KITS),
    writers('kit-link-not-kit', 'KitLink', { kitId: String(item.ties), componentItemId: String(item.tape), quantity: '1' }),
    writers('kit-link-self', 'KitLink', { kitId: String(item.kit), componentItemId: String(item.kit), quantity: '1' }),
    // Unlinking from an existing kit writes an activity row even when the item is no member, so never sent.
    post('kit-unlink-missing', 'KitUnlink', { kitId: String(missing), componentItemId: String(item.ties) }, KITS),
    writers('kit-unlink-not-kit', 'KitUnlink', { kitId: String(item.ties), componentItemId: String(item.tape) }),
    post('kit-set-qty-missing', 'KitSetQty', { kitId: String(missing), componentItemId: String(item.ties), quantity: '2' },
        KITS),
    writers('kit-set-qty-not-member', 'KitSetQty', { kitId: String(item.kit), componentItemId: String(item.tape), quantity: '2' }),
]);
