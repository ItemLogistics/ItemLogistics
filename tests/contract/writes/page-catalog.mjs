// Phase B, the Settings handlers of categories, tags, locations and number templates, and of the item's category,
// location, tags and public flag (Admin and Manager), each on rows of its own (lib/page-fixtures.mjs). The ones that
// redirect with a message (in the query of Location) are sent in English and in German, each on rows of its own, as
// the rows they write do not depend on the language; the item handlers answer JSON without a message, in English. The
// refusals are in cases/unsafe-pages-settings.mjs and cases/unsafe-pages-users.mjs. At the end one of the new
// locations in another one (#23), through the /api route and through Settings, and the refusal of the way round, which needs that.
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { P } from '../lib/page-fixtures.mjs';

const { item, category, tag, location, template } = P;
const post = (name, handler, form, more = {}) =>
    ({ name, path: `/Settings?handler=${handler}`, form, owner: '/Settings', identity: 'manager', ...more });
const move = (name, id, parentId, more) =>
    ({ name, path: '/api/inventory/locations/move', json: { id, parentId }, identity: 'staff', ...more });
const de = { lang: 'de' };
const ITEMS = '1', CLIENTS = '0';

export default [
    // With a number template: SetCategoryTemplateAsync links it while the numbers module is on
    post('add-category-en', 'AddCategory',
        { name: 'P Category En', color: '#0d6efd', locationRequired: 'true', numberTemplateId: String(template.category) }),
    post('add-category-de', 'AddCategory', { name: 'P Kategorie De', color: '#198754' }, de),
    post('add-category-numbers-off', 'AddCategory', { name: 'P Category Off', numberTemplateId: String(template.category) },
        { moduleOff: 'numbers' }),
    // Location required now, and one of its items has none: the message counts it
    post('edit-category-en', 'EditCategory', {
        categoryId: String(category.edit), name: 'P Edited Category', color: '#fd7e14', locationRequired: 'true',
        numberTemplateId: String(template.category),
    }),
    // A template nobody has: what is saved of the category all the same
    post('add-category-template-unknown', 'AddCategory', { name: 'P Category Unknown', numberTemplateId: String(F.missing) }),
    post('edit-category-template-unknown', 'EditCategory',
        { categoryId: '<add-category-de:Categories:1>', name: 'P Kategorie Unknown', numberTemplateId: String(F.missing) }, { after: 'add-category-de' }),
    // The form always sends the color; the seed's color, unchanged
    post('edit-category-de', 'EditCategory', { categoryId: String(category.editDe), name: 'P Kategorie Neu', color: '#6c757d' }, de),
    // Its item stays, without a category
    post('delete-category-en', 'DeleteCategory', { categoryId: String(category.remove) }),
    post('delete-category-de', 'DeleteCategory', { categoryId: String(category.removeDe) }, de),

    post('add-tag-en', 'AddTag', { name: ' p-tag-en ' }),
    post('add-tag-de', 'AddTag', { name: 'p-tag-de' }, de),
    post('edit-tag-en', 'EditTag', { tagId: String(tag.edit), name: 'p-edited-en' }),
    post('edit-tag-de', 'EditTag', { tagId: String(tag.editDe), name: 'p-edited-de' }, de),
    // Its item loses it
    post('delete-tag-en', 'DeleteTag', { tagId: String(tag.remove) }),
    post('delete-tag-de', 'DeleteTag', { tagId: String(tag.removeDe) }, de),

    post('create-location-en', 'CreateLocation', { name: ' P Location En ' }),
    post('create-location-de', 'CreateLocation', { name: 'P Ort De' }, de),
    // Its item moves along
    post('rename-location-en', 'RenameLocation', { id: String(location.rename), name: 'P New Room' }),
    // The name of another location, with its id: the two are merged
    post('rename-location-de', 'RenameLocation',
        { id: String(location.mergeFrom), name: P.locationName.mergeInto, mergeInto: String(location.mergeInto) }, de),
    // Its one item, as the form expected, is left without a location
    post('delete-location-en', 'DeleteLocation', { id: String(location.remove), items: '1' }),
    post('delete-location-de', 'DeleteLocation', { id: String(location.removeDe), items: '0' }, de),

    post('add-number-template-en', 'AddNumberTemplate', { kind: ITEMS, next: 'PE-0100' }, { identity: 'admin' }),
    post('add-number-template-de', 'AddNumberTemplate', { kind: CLIENTS, next: 'PF-1' }, de),
    post('edit-number-template-en', 'EditNumberTemplate', { id: String(template.editEn), next: 'PG-0500' }),
    post('edit-number-template-de', 'EditNumberTemplate', { id: String(template.editDe), next: 'PH-20' }, de),
    // A category uses it: the category keeps no template
    post('delete-number-template-en', 'DeleteNumberTemplate', { id: String(template.remove) }),
    post('delete-number-template-de', 'DeleteNumberTemplate', { id: String(template.removeDe) }, de),

    post('set-item-category', 'SetItemCategory', { itemId: String(item.setCategory), newCategoryId: String(F.category.cables) }),
    // 0 stands for no category
    post('set-item-category-none', 'SetItemCategory', { itemId: String(item.clearCategory), newCategoryId: '0' }),
    post('set-item-location', 'SetItemLocation', { itemId: String(item.setLocation), newLocation: 'P Shed' }),
    post('set-item-tag-add', 'SetItemTag', { itemId: String(item.tagAdd), tagId: String(tag.assign), assigned: 'true' }),
    post('set-item-tag-remove', 'SetItemTag', { itemId: String(item.tagRemove), tagId: String(tag.assign), assigned: 'false' }),
    // For an admin only: a manager is refused
    post('toggle-public-item', 'TogglePublicItem', { itemId: String(item.public), isPublic: 'true' }),
    post('toggle-public-item-admin', 'TogglePublicItem', { itemId: String(item.public), isPublic: 'true' }, { identity: 'admin' }),
    // A tag that does not exist: the item keeps its tags, the activity log gets a row with the number
    post('set-item-tag-unknown', 'SetItemTag', { itemId: String(item.tagRemove), tagId: '999999', assigned: 'true' }),
    // A check place (#9): an empty location, one whose item moves to another place in the same step, and an ordinary location again
    post('set-check-place-en', 'SetCheckPlace', { id: '<create-location-en:Locations:1>', on: 'true' }, { after: 'create-location-en' }),
    post('set-check-place-move', 'SetCheckPlace', { id: String(location.rename), on: 'true', moveTo: String(location.mergeInto) }, { after: 'rename-location-en' }),
    post('set-check-place-off-de', 'SetCheckPlace', { id: '<create-location-en:Locations:1>', on: 'false' }, { ...de, after: 'set-check-place-en' }),
    move('move-location', '<create-location-de:Locations:1>', '<create-location-en:Locations:1>', { after: ['create-location-en', 'create-location-de', 'set-check-place-off-de'] }),
    move('move-location-circle', '<create-location-en:Locations:1>', '<create-location-de:Locations:1>', { after: 'move-location' }),
    post('put-location-circle', 'PutLocation', { id: '<create-location-en:Locations:1>', parent: '<create-location-de:Locations:1>' }, { after: 'move-location' }),
    // Out of the other one, and into it again
    post('put-location-none-de', 'PutLocation', { id: '<create-location-de:Locations:1>', parent: '' }, { ...de, after: 'move-location' }),
    post('put-location-en', 'PutLocation', { id: '<create-location-de:Locations:1>', parent: '<create-location-en:Locations:1>' }, { after: 'put-location-none-de' }),
];
