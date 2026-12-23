// What the inventory list sends to edit items and categories (/api/inventory/..., Node since #65 step 10i) and a kit's members
// (/api/inventory/kit, Node since step 10e), and the import (/Inventory?handler=...), sent so that nothing is changed: the
// first case of a route goes to all seven identities, the further ones only to Admin and Manager, who may write, and every
// request is refused before anything is written (an id that does not exist, an item of the wrong kind, an empty or taken
// name, no file). Viewer and Staff get a 403, or are sent back to the list (the import). The stock bookings are in
// unsafe-pages-stock.mjs. withoutCsrf adds each request once more without the antiforgery token.
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { withoutCsrf } from '../lib/cases.mjs';

const { item, missing } = F;
const WRITERS = ['admin', 'manager'];
const post = (name, handler, form, more = {}) =>
    ({ name, method: 'POST', path: `/Inventory?handler=${handler}`, form, owner: '/Inventory', ...more });
const writers = (name, handler, form) => post(name, handler, form, { identities: WRITERS });
const api = (name, action, json, more = {}) => ({ name, method: 'POST', path: `/api/inventory/${action}`, json, ...more });
// A new kit is refused while the kits module is off, and the routes of the members are not there then; the first case of
// each is sent with it off too (modules.json).
const KITS = { module: 'kits' };
const member = (name, action, json, more = {}) =>
    ({ name, method: 'POST', path: `/api/inventory/kit/${action}`, json, owner: '/Inventory', ...more });
const EDITORS = { identities: WRITERS };

export default withoutCsrf([
    api('create-item-empty', 'create', { name: ' ', quantity: 1, minimumQuantity: 0, itemType: 'Consumable' }),
    // A kit is refused only while the kits module is off; with it on, this request would make one.
    api('create-kit-module-off', 'create', { name: 'Contract Kit', quantity: 1, minimumQuantity: 0, itemType: 'Kit' },
        { ...KITS, offOnly: true }),

    api('edit-item-missing', 'edit', { id: missing, name: 'Nothing', quantity: 1, minimumQuantity: 0 }),

    api('delete-missing', 'delete', { id: missing }),

    api('create-category-empty', 'categories', { name: '' }),
    api('create-category-taken', 'categories', { name: 'Tools' }, { identities: WRITERS }),

    // No file: the form is answered before anything is read.
    post('import-csv-empty', 'ImportCsv', {}),

    api('convert-missing', 'convert', { id: missing }),
    api('convert-kit', 'convert', { id: item.kit }, { identities: WRITERS }),
    api('convert-checked-out', 'convert', { id: item.tester }, { identities: WRITERS }),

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
