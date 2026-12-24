// The page handlers of the Settings page for users (Admin; the own password: every role that may open Settings) and
// locations (Admin and Manager), sent so that nothing is changed, the same way as unsafe-pages-settings.mjs: an id
// that does not exist, an empty, short or taken name, a short password, the own account, a wrong current password, a
// location whose number of items is not the one the form expects. withoutCsrf adds each request once more without the
// antiforgery token.
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { withoutCsrf } from '../lib/cases.mjs';

const ADMIN = ['admin'];
const MANAGERS = ['admin', 'manager'];
const post = (name, handler, form, identities) =>
    ({ name, method: 'POST', path: `/Settings?handler=${handler}`, form, owner: '/Settings', ...(identities ? { identities } : {}) });
const id = String(F.missing);
const password = 'Local-Test-Only-43!';

export default withoutCsrf([
    // Every role that may open Settings may change the own password; a wrong current one changes nothing.
    post('change-password-wrong', 'ChangePassword', { currentPassword: password, newPassword: password, confirmPassword: password }),

    post('add-user-taken', 'AddUser', { 'add.Username': 'c-mgr', 'add.Password': password, 'add.Role': 'Viewer' }),
    // No field at all: refused like the empty form, or for a user 0, whom nobody has
    post('change-password-none', 'ChangePassword', {}, ['admin', 'manager', 'viewer']),
    post('add-user-none', 'AddUser', {}, ADMIN),
    post('edit-user-none', 'EditUser', {}, ADMIN),
    post('toggle-suspend-none', 'ToggleSuspend', {}, ADMIN),
    post('delete-user-none', 'DeleteUser', {}, ADMIN),
    // The server asks for a username of at least 3 characters and a password of at least 8, like Setup (#83).
    post('add-user-empty', 'AddUser', { 'add.Username': '', 'add.Password': '', 'add.Role': 'Viewer' }, ADMIN),
    post('add-user-short-name', 'AddUser', { 'add.Username': ' ab ', 'add.Password': password, 'add.Role': 'Viewer' }, ADMIN),
    post('add-user-short-password', 'AddUser', { 'add.Username': 'c-short', 'add.Password': 'a', 'add.Role': 'Viewer' }, ADMIN),
    post('edit-user-missing', 'EditUser', { 'edit.UserId': id, 'edit.FirstName': 'Nobody', 'edit.Role': 'Viewer', 'edit.IsActive': 'true' }),
    post('toggle-suspend-missing', 'ToggleSuspend', { userId: id, suspend: 'true' }),
    post('toggle-suspend-self', 'ToggleSuspend', { userId: String(F.adminId), suspend: 'true' }, ADMIN),
    post('delete-user-missing', 'DeleteUser', { userId: id }),
    post('delete-user-self', 'DeleteUser', { userId: String(F.adminId) }, ADMIN),

    post('create-location-empty', 'CreateLocation', { name: ' ' }),
    post('create-location-taken', 'CreateLocation', { name: F.location }, MANAGERS),
    post('rename-location-missing', 'RenameLocation', { id, name: 'Nowhere' }),
    post('rename-location-taken', 'RenameLocation', { id: String(F.locationId), name: 'Workbench' }, MANAGERS),
    post('delete-location-missing', 'DeleteLocation', { id, items: '0' }),
    // Shelf A holds one item, so a form that expects none is refused.
    post('delete-location-changed', 'DeleteLocation', { id: String(F.locationId), items: '0' }, MANAGERS),
    // Into another location (#23)
    post('put-location-missing', 'PutLocation', { id, parent: '' }),
    post('put-location-none', 'PutLocation', {}, MANAGERS),
    // The check place (#9): a location that does not exist, no field at all, and one whose items need another place first
    post('set-check-place-missing', 'SetCheckPlace', { id, on: 'true' }),
    post('set-check-place-none', 'SetCheckPlace', {}, MANAGERS),
    post('set-check-place-items', 'SetCheckPlace', { id: String(F.locationId), on: 'true' }, MANAGERS),
]);
