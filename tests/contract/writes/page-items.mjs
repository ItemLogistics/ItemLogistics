// Phase B, the page handlers of the inventory list that make, change and delete items, kits and their members
// (/Inventory?handler=..., the members since #65 step 10e /api/inventory/kit), each on rows of its own (lib/page-fixtures.mjs), as Admin or Manager. The answers are JSON
// without a message, so English only, except the CSV import: it redirects with its message in the query, and as the
// rows it writes do not depend on the language it is sent in both, with a file of its own each. The refusals are in
// cases/unsafe-pages-inventory.mjs.
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { P } from '../lib/page-fixtures.mjs';

const { item, template } = P;
const post = (name, handler, form, more = {}) =>
    ({ name, path: `/Inventory?handler=${handler}`, form, owner: '/Inventory', identity: 'manager', ...more });
const member = (name, action, json) => ({ name, path: `/api/inventory/kit/${action}`, json, owner: '/Inventory', identity: 'manager' });
const csv = (name, rows) => ({
    csvFile: { name, type: 'text/csv', content: ['Type,Name,Quantity,MinimumQuantity,SKU,Location,Category,ExpiryDate,Description,ScanWarning,Tags', ...rows, ''].join('\n') },
});

export default [
    // A new location and a new tag next to an existing one
    post('create-item', 'CreateItem', {
        name: ' P New Cable ', quantity: '12', minimumQuantity: '3', itemType: 'Consumable', sku: 'P-NEW-1', location: 'P Van',
        categoryId: String(F.category.cables), expiryDate: '2027-03-31', description: 'Cat 6, 5 m', scanWarning: 'Check length',
        tags: 'fragile, p-new-tag',
    }, { idTable: 'InventoryItems' }),
    post('create-item-kit', 'CreateItem', { name: 'P New Kit', quantity: '1', minimumQuantity: '0', itemType: 'Kit', allowPartial: 'true' },
        { identity: 'admin' }),
    // No SKU and a template: the item takes the template's next number
    post('create-item-numbered', 'CreateItem',
        { name: 'P Numbered Tool', quantity: '1', minimumQuantity: '0', itemType: 'Reusable', numberTemplateId: String(template.create) }),
    // The same with the numbers module off: no number, the template is not touched
    post('create-item-numbers-off', 'CreateItem',
        { name: 'P Plain Tool', quantity: '1', minimumQuantity: '0', itemType: 'Reusable', numberTemplateId: String(template.create) },
        { moduleOff: 'numbers' }),
    // Quantity raised from the one the form opened with, a new location and tags that replace the old one
    post('edit-item', 'EditItem', {
        id: String(item.edit), name: 'P Edited', quantity: '12', openingQuantity: '10', minimumQuantity: '3', sku: 'P-EDIT',
        location: 'P Garage', openingLocation: 'Shelf A', categoryId: String(F.category.cables), expiryDate: '2027-06-30',
        description: 'Edited on the page', scanWarning: 'Heavy', tags: 'p-edit-tag',
    }),
    // No SKU yet and a template: the answer names the number it took
    post('edit-item-numbered', 'EditItem', {
        id: String(item.editNumber), name: 'P Without Number', quantity: '4', openingQuantity: '4', minimumQuantity: '0',
        location: 'Shelf A', openingLocation: 'Shelf A', categoryId: String(F.category.tools), numberTemplateId: String(template.edit),
    }),
    // With a returned checkout and a member of a kit: both go with it
    post('delete-item', 'Delete', { id: String(item.remove) }, { identity: 'admin' }),
    post('delete-kit', 'Delete', { id: String(item.removeKit) }),
    post('convert-consumable', 'ConvertItemType', { id: String(item.convertC) }),
    post('convert-reusable', 'ConvertItemType', { id: String(item.convertR) }),
    member('kit-link', 'link', { kitId: item.linkKit, componentItemId: item.linkPart, quantity: 3 }),
    // Already a member: the quantity is set instead
    member('kit-link-existing', 'link', { kitId: item.relinkKit, componentItemId: item.relinkPart, quantity: 4 }),
    member('kit-unlink', 'unlink', { kitId: item.unlinkKit, componentItemId: item.unlinkPart }),
    member('kit-set-qty', 'quantity', { kitId: item.setQtyKit, componentItemId: item.setQtyPart, quantity: 5 }),
    post('create-category', 'CreateCategory', { name: 'P Quick Category', color: '#123456' }),
    // A row with a SKU and a new tag, a row without one in a category whose template gives it a number (at a new
    // location), and a kit, which is refused: the message counts and names the failed row
    post('import-csv-en', 'ImportCsv', { giveNumbers: 'true' }, {
        identity: 'admin',
        files: csv('items-en.csv', [
            'Consumable,P Import Tape,20,5,P-IMP-1,Shelf A,Cables,2027-01-31,Grey tape,,p-import',
            'Reusable,P Import Drill,2,0,,P Import Shelf,P Import Numbered,,,Charge first,',
            'Kit,P Import Kit,1',
        ]),
    }),
    // A category that does not exist yet is made
    post('import-csv-de', 'ImportCsv', {}, { lang: 'de', files: csv('items-de.csv', ['Consumable,P Import Gloves,100,10,,,P Import New Category']) }),
];
