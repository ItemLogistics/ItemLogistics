// Phase B, the edges of the changes of an item (#65 step 10h), recorded from .NET before they move: what .NET makes of odd
// values, of an item that changed while its window was open, and of rows that are gone. page-items.mjs has the plain
// changes. The rows are those of lib/item-write-fixtures.mjs. A refusal writes nothing, so it is sent in both languages.
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { E, setUpItemWrites } from '../lib/item-write-fixtures.mjs';

const { item: I, category, template, gone } = E;
const texts = form => Object.fromEntries(Object.entries(form).map(([k, v]) => [k, String(v)]));
const post = (name, handler, form, more = {}) =>
    ({ name: `e-${name}`, path: `/Inventory?handler=${handler}`, form: texts(form), owner: '/Inventory', identity: 'manager', ...more });
const both = c => [c, { ...c, name: `${c.name}-de`, lang: 'de' }];

const create = (name, form, more) => post(`create-${name}`, 'CreateItem',
    { name: `E ${name}`, quantity: 1, minimumQuantity: 0, itemType: 'Consumable', ...form }, { idTable: 'InventoryItems', ...more });
// The form of an item as the window opened it: quantity, place and SKU as given, everything else empty
const edit = (name, id, { quantity = 5, place = 'Shelf A', ...form } = {}, more) => post(`edit-${name}`, 'EditItem', {
    id, name: `E ${name} edited`, quantity, openingQuantity: quantity, minimumQuantity: 0, sku: '', location: place, openingLocation: place,
    categoryId: F.category.tools, tags: '', ...form,
}, more);
const without = (c, ...fields) => ({ ...c, form: Object.fromEntries(Object.entries(c.form).filter(([k]) => !fields.includes(k))) });
const remove = (name, id, more) => post(`delete-${name}`, 'Delete', { id }, more);
const convert = (name, id, more) => post(`convert-${name}`, 'ConvertItemType', { id }, more);
const quick = (name, json, more = {}) => ({ name: `e-quick-${name}`, path: '/api/inventory/quick-add', json, idTable: 'InventoryItems', ...more });
const quickText = (name, text, type) => ({ ...quick(name), json: undefined, text, ...(type === undefined ? {} : { type }) });

export const setUp = setUpItemWrites;

export default [
    // ── Create ───────────────────────────────────────────────────────────
    create('quantity-negative', { quantity: -5 }),
    create('quantity-empty', { quantity: '' }),
    create('quantity-fraction', { quantity: '1.5' }),
    create('minimum-empty', { minimumQuantity: '' }),
    create('minimum-text', { minimumQuantity: 'abc' }),
    create('type-unknown', { itemType: 'Thing' }),
    create('type-lower', { itemType: 'reusable' }),
    create('type-number', { itemType: '1' }),
    create('sku-blank', { sku: '  ' }),
    create('sku-blank-template', { sku: '  ', numberTemplateId: template.blank }),
    // The template's first number is another item's SKU in lower case
    create('number-taken', { numberTemplateId: template.taken }),
    create('sku-and-template', { sku: ' E-TYPED ', numberTemplateId: template.blank }),
    ...both(create('template-gone', { numberTemplateId: gone })),
    ...both(create('template-of-clients', { numberTemplateId: 2 })),
    ...both(create('category-needs-place', { categoryId: category.place })),
    create('category-needs-place-given', { categoryId: category.place, location: 'Shelf A' }),
    create('kit-needs-no-place', { itemType: 'Kit', categoryId: category.place, locationRequired: true }),
    ...both(create('place-required', { locationRequired: true, location: ' ' })),
    ...both(create('category-gone', { categoryId: gone })),
    create('category-text', { categoryId: 'abc' }),
    // The place and the tags in another case than the ones there are; SQLite lowers A to Z only
    create('place-and-tags-case', { location: ' shelf a ', tags: 'FRAGILE,E-ÜBUNG, e-made,E-MADE,, ' }),
    create('expiry-german', { expiryDate: '31.3.2027' }),
    create('expiry-unreadable', { expiryDate: 'soon' }),
    // Two items may share a SKU
    create('sku-twice', { sku: 'E-MOVED' }),

    // ── Edit ─────────────────────────────────────────────────────────────
    // Opened with 10, now 12
    ...both(edit('stock-moved', I.moved, { quantity: 15, openingQuantity: 10 })),
    edit('quantity-untouched', I.untouched, { quantity: 10 }),
    edit('quantity-emptied', I.emptied, { quantity: '', openingQuantity: 9 }),
    edit('quantity-fraction', I.fraction, { quantity: '1.5', openingQuantity: 9 }),
    without(edit('no-opening-quantity', I.noOpening, { quantity: 3 }), 'openingQuantity'),
    // 2 checked out, 1 lost, 1 in maintenance
    ...both(edit('below-pieces-out', I.below, { quantity: 3, openingQuantity: 6 })),
    edit('down-to-pieces-out', I.below, { quantity: 4, openingQuantity: 6 }),
    ...both(edit('already-below-lowered', I.alreadyBelow, { quantity: 0, openingQuantity: 1 })),
    edit('already-below-raised', I.alreadyBelow, { quantity: 2, openingQuantity: 1 }),
    ...both(edit('quantity-negative', I.negative, { quantity: -1, openingQuantity: 5 })),
    edit('sku-removed', I.skuRemoved),
    ...both(edit('sku-kept', I.skuKept, { numberTemplateId: template.kept })),
    ...both(edit('template-gone', I.negative, { numberTemplateId: gone })),
    // Opened on Shelf A, now in E Van
    edit('place-moved', I.placeMoved),
    edit('place-moved-and-entered', I.placeMoved, { place: 'Shelf A', location: 'Workbench' }),
    edit('place-emptied', I.placeEmptied, { location: '' }),
    edit('place-case', I.placeCase, { place: 'Workbench', location: 'WORKBENCH' }),
    // Opened without a place, now in E Van: an empty text is not the same as none
    edit('opened-without-place', I.openedWithout, { place: '' }),
    without(edit('no-opening-place', I.noPlace, { place: '' }), 'openingLocation'),
    ...both(edit('category-needs-place', I.needsPlace, { location: '', categoryId: category.place })),
    ...both(edit('place-required', I.keepsRequired, { location: '' })),
    edit('place-no-longer-required', I.keepsRequired, { location: '', locationRequired: false }),
    edit('metadata-chosen', I.metadata, { selectedMetadataId: E.metadata.chosen }),
    ...both(edit('metadata-gone', I.gone, { selectedMetadataId: gone })),
    ...both(edit('category-gone', I.gone, { categoryId: gone })),
    ...both(edit('name-blank', I.blankName, { name: ' ' })),
    without(edit('tags-not-sent', I.noTags), 'tags'),
    edit('tags-case', I.tagCase, { tags: 'E-OLD, e-next,E-NEXT' }),
    edit('kit-allow-partial', I.kitFlag, { quantity: 1, place: '', allowPartial: true }),
    edit('everything-cleared', I.categoryCleared, { categoryId: '' }),

    // ── Delete ───────────────────────────────────────────────────────────
    remove('everything', I.everything),
    remove('used-in-kit', I.usedInKit),
    remove('kit-back', I.kitBack),
    ...both(remove('kit-out', I.kitOut)),

    // ── Convert ──────────────────────────────────────────────────────────
    convert('visit-closed', I.visitClosed),
    convert('back', I.visitClosed, { after: 'e-convert-visit-closed' }),
    ...both(convert('lost', I.lost)),
    ...both(convert('in-maintenance', I.inMaintenance)),
    convert('minimum', I.convertMinimum),

    // ── A category made in the window ────────────────────────────────────
    post('category-case', 'CreateCategory', { name: ' e needs place ' }),

    // ── Quick-add ────────────────────────────────────────────────────────
    quick('metadata', { name: ' E Quick Pen ', quantity: 2, itemType: 1, location: ' shelf a ', sku: ' E-QUICK ', metadataId: E.metadata.chosen }),
    quick('metadata-gone', { name: 'E Quick Gone', quantity: 1, itemType: 0, metadataId: gone }),
    quick('negative', { name: 'E Quick Negative', quantity: -2, itemType: 0 }),
    quick('no-quantity', { name: 'E Quick Nothing', itemType: 2 }),
    quick('quantity-text', { name: 'E Quick Text', quantity: 'two', itemType: 0 }),
    quick('name-blank', { name: ' ', quantity: 1, itemType: 0 }),
    quickText('broken', '{"name":'),
    quickText('empty', ''),
    quickText('null', 'null'),
    quickText('no-type', '{"name":"E Quick No Type","quantity":1,"itemType":0}', null),
];
