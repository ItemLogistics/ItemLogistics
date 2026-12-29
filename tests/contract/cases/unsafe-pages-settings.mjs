// The page handlers of the Settings page that change categories, tags, conditions, number templates and the items' category,
// location, tags and public flag (Admin and Manager, the public flag only Admin). Sent so that nothing is changed: the first case of a route goes
// to all seven identities, the further ones only to Admin and Manager, and every form is refused before the handler
// writes (an id that does not exist, an empty, taken or malformed name, or no field at all: the cases ending in -none,
// one for each handler, page-config.mjs has those of the forms that save whatever they get). Staff may not open Settings at all; Viewer
// gets a redirect to the sign-in page or a JSON 403. Deleting a category or tag that does not exist changes nothing
// but is answered as done. Users and locations are in unsafe-pages-users.mjs. withoutCsrf adds each request once more
// without the antiforgery token.
// The save of My Account (#13) is here too: without a switch that was shown it changes nothing.
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { withoutCsrf } from '../lib/cases.mjs';

const MANAGERS = ['admin', 'manager'];
const post = (name, handler, form, identities) =>
    ({ name, method: 'POST', path: `/Settings?handler=${handler}`, form, owner: '/Settings', ...(identities ? { identities } : {}) });
// The number template handlers answer 404 while the numbers module is off.
const numbers = (...args) => ({ ...post(...args), module: 'numbers' });
const id = String(F.missing);

export default withoutCsrf([
    { name: 'account-save-nothing', method: 'POST', path: '/Account', form: { shown: '', lost: 'true' }, owner: '/Account' },
    // A colour that is not on the list (#199)
    { name: 'account-accent-unknown', method: 'POST', path: '/Account?handler=Accent', form: { accent: 'pink' }, owner: '/Account' },
    // The own password on My Account (#200): without the present one, and as Staff, who have no tab for it, with a wrong one
    { name: 'account-password-none', method: 'POST', path: '/Account?handler=ChangePassword', form: {}, owner: '/Account' },
    { name: 'account-password-wrong', method: 'POST', path: '/Account?handler=ChangePassword', owner: '/Account', identities: ['staff'],
        form: { CurrentPassword: 'Local-Test-Only-43!', NewPassword: 'Local-Test-Only-44!', ConfirmPassword: 'Local-Test-Only-44!' } },
    post('set-item-category-missing', 'SetItemCategory', { itemId: id, newCategoryId: String(F.category.tools) }),
    post('set-item-location-missing', 'SetItemLocation', { itemId: id, newLocation: F.location }),
    post('set-item-tag-missing', 'SetItemTag', { itemId: id, tagId: String(F.tag), assigned: 'true' }),
    // Nothing set, or a category that does not exist: the item stays as it is (an unknown tag: writes/page-catalog.mjs)
    post('set-item-category-none', 'SetItemCategory', {}, MANAGERS),
    post('set-item-category-unknown', 'SetItemCategory', { itemId: String(F.item.ties), newCategoryId: id }, MANAGERS),
    post('set-item-tag-none', 'SetItemTag', {}, MANAGERS),
    post('toggle-public-item-none', 'TogglePublicItem', {}, MANAGERS),
    // The handler does not catch the error of an item that does not exist and answers 500, recorded as it is.
    post('toggle-public-item-missing', 'TogglePublicItem', { itemId: id, isPublic: 'true' }),

    post('add-category-empty', 'AddCategory', { name: '' }),
    post('add-category-taken', 'AddCategory', { name: 'Tools', color: '#000000' }, MANAGERS),
    post('edit-category-missing', 'EditCategory', { categoryId: id, name: 'Nothing' }),
    post('edit-category-empty', 'EditCategory', { categoryId: String(F.category.cables), name: '' }, MANAGERS),
    post('edit-category-taken', 'EditCategory', { categoryId: String(F.category.cables), name: 'Tools' }, MANAGERS),
    post('add-category-none', 'AddCategory', {}, MANAGERS),
    post('edit-category-none', 'EditCategory', {}, MANAGERS),
    post('delete-category-none', 'DeleteCategory', {}, MANAGERS),
    post('delete-category-missing', 'DeleteCategory', { categoryId: id }),

    post('add-tag-empty', 'AddTag', { name: ' ' }),
    post('add-tag-taken', 'AddTag', { name: 'fragile' }, MANAGERS),
    post('edit-tag-missing', 'EditTag', { tagId: id, name: 'nothing' }),
    post('edit-tag-empty', 'EditTag', { tagId: String(F.tag), name: '' }, MANAGERS),
    post('add-tag-none', 'AddTag', {}, MANAGERS),
    post('edit-tag-none', 'EditTag', {}, MANAGERS),
    post('delete-tag-none', 'DeleteTag', {}, MANAGERS),
    post('delete-tag-missing', 'DeleteTag', { tagId: id }),

    post('add-condition-empty', 'AddCondition', { name: ' ' }),
    post('edit-condition-missing', 'EditCondition', { conditionId: id, name: 'nothing' }),
    post('delete-condition-missing', 'DeleteCondition', { conditionId: id }),
    post('add-condition-none', 'AddCondition', {}, MANAGERS),
    post('edit-condition-none', 'EditCondition', {}, MANAGERS),
    post('delete-condition-none', 'DeleteCondition', {}, MANAGERS),

    // Kind 1 is items; the seed has the templates IT-0001 (items) and C-0002 (clients). The case adds IT- for
    // clients (kind 0) on purpose: a prefix is taken across kinds.
    numbers('add-number-template-empty', 'AddNumberTemplate', { kind: '1', next: '' }),
    numbers('add-number-template-no-digits', 'AddNumberTemplate', { kind: '1', next: 'NEW-' }, MANAGERS),
    numbers('add-number-template-long', 'AddNumberTemplate', { kind: '1', next: `${'N'.repeat(40)}1` }, MANAGERS),
    numbers('add-number-template-taken', 'AddNumberTemplate', { kind: '0', next: 'IT-0100' }, MANAGERS),
    numbers('add-number-template-none', 'AddNumberTemplate', {}, MANAGERS),
    numbers('edit-number-template-none', 'EditNumberTemplate', {}, MANAGERS),
    numbers('delete-number-template-none', 'DeleteNumberTemplate', {}, MANAGERS),
    numbers('edit-number-template-missing', 'EditNumberTemplate', { id, next: 'X-0001' }),
    numbers('delete-number-template-missing', 'DeleteNumberTemplate', { id }),
    // A post that names no handler of the page changes nothing
    ...['/Settings', '/Settings/Index'].map((path, i) => (
        { name: `settings-post-plain${i === 0 ? '' : '-alias'}`, method: 'POST', path, form: {}, owner: '/Settings', identities: ['admin'], langs: ['en'] })),
]);
