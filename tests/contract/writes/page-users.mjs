// Phase B, the users and passwords (Settings: AddUser, EditUser, ChangePassword, ToggleSuspend, DeleteUser; the reset
// link of /Auth/ResetPassword). Every case is about a user of its own (lib/page-fixtures.mjs), never a shared
// identity: a write that ends a sign-in ends only that user's. Where it may, a second jar of the user is signed in
// before (watch), and the checks record whether that sign-in ended or stayed, and whether the old and the new password
// sign in. The messages are in the query of Location and the rows do not depend on the language, so each write is sent
// in English and in German, on a user each. A name change ends no sign-in; the cases after it do, in this fixed order,
// after every other area but the local API's reset of the admin password and the restore (WRITE_AREAS). The refusals are in
// cases/unsafe-pages-users.mjs and cases/unsafe-pages-auth.mjs.
import { PASSWORD } from '../lib/fixtures.mjs';
import { P } from '../lib/page-fixtures.mjs';

const { user, username, password } = P;
const settings = (name, handler, form, more = {}) =>
    ({ name, path: `/Settings?handler=${handler}`, form, owner: '/Settings', identity: 'admin', ...more });
const de = { lang: 'de' };
const edit = (who, fields) => ({
    'edit.UserId': String(user[who]), 'edit.FirstName': 'Page', 'edit.LastName': who, 'edit.Email': '', 'edit.Role': 'Viewer',
    'edit.IsActive': 'true', ...fields,
});
const about = (who, more = {}) => ({ user: username[who], watch: true, ...more });
const reset = (name, who, lang) => ({
    name, path: '/Auth/ResetPassword', identity: 'anonymous', owner: '/Auth/ResetPassword?token=contract', lang,
    form: { 'Input.Token': P.tokenOf(who), 'Input.NewPassword': password[who], 'Input.ConfirmPassword': password[who] },
    ...about(who, { password: password[who], verify: 'password-set' }),
});

// The user of the cases of the active box, added by the first of them
const BOX = 'p-box';
const box = (more = {}) => ({ user: BOX, password: password.added, verify: 'user-added', ...more });
const boxEdit = fields => ({
    'edit.UserId': '<add-user-box:Users:1>', 'edit.FirstName': '', 'edit.LastName': 'Box', 'edit.Email': '', 'edit.Role': 'Viewer', ...fields,
});

export default [
    settings('add-user-en', 'AddUser', {
        'add.Username': ' p-added-en ', 'add.FirstName': 'Added', 'add.LastName': 'English', 'add.Email': 'added@example.test',
        'add.Password': password.added, 'add.Role': 'Manager',
    }, { user: 'p-added-en', password: password.added, verify: 'user-added' }),
    settings('add-user-de', 'AddUser', { 'add.Username': 'p-added-de', 'add.Password': password.added, 'add.Role': 'Staff' },
        { ...de, user: 'p-added-de', password: password.added, verify: 'user-added' }),
    // Name and email only: the sign-in stays
    settings('edit-user-name-en', 'EditUser', edit('nameEn', { 'edit.FirstName': 'Nina', 'edit.Email': 'nina@example.test' }),
        about('nameEn', { verify: 'session-kept' })),
    settings('edit-user-name-de', 'EditUser', edit('nameDe', { 'edit.FirstName': 'Nora' }), { ...de, ...about('nameDe', { verify: 'session-kept' }) }),

    // The right current password and no other field
    {
        name: 'change-password-only-current', path: '/Settings?handler=ChangePassword', owner: '/Settings', identity: username.nameEn,
        form: { currentPassword: PASSWORD },
    },
    // The active box of the form, on a user of its own
    settings('add-user-box', 'AddUser', { 'add.Username': BOX, 'add.Password': password.added, 'add.Role': 'Viewer' }, box()),
    settings('edit-user-box-1', 'EditUser', boxEdit({ 'edit.FirstName': 'One' }), box({ after: 'add-user-box' })),
    settings('edit-user-box-2', 'EditUser', boxEdit({ 'edit.FirstName': 'One', 'edit.IsActive': 'false' }), box({ after: 'edit-user-box-1' })),
    settings('edit-user-box-3', 'EditUser', boxEdit({ 'edit.FirstName': 'Two', 'edit.IsActive': 'false' }), box({ after: 'edit-user-box-2' })),
    settings('edit-user-box-4', 'EditUser', boxEdit({ 'edit.FirstName': 'Three' }), box({ after: 'edit-user-box-3' })),
    // A new password that is too short, with another change in the same form
    settings('edit-user-short-password-en', 'EditUser', boxEdit({ 'edit.FirstName': 'Four', 'edit.NewPassword': 'short' }),
        box({ after: 'edit-user-box-4' })),
    settings('edit-user-short-password-de', 'EditUser', boxEdit({ 'edit.FirstName': 'Five', 'edit.NewPassword': 'short' }),
        { ...de, ...box({ after: 'edit-user-short-password-en' }) }),

    // From here on each case ends a sign-in of its user
    settings('edit-user-role-en', 'EditUser', edit('roleEn', { 'edit.Role': 'Manager' }), about('roleEn', { verify: 'role-changed' })),
    settings('edit-user-role-de', 'EditUser', edit('roleDe', { 'edit.Role': 'Admin' }), { ...de, ...about('roleDe', { verify: 'role-changed' }) }),
    // A new password set by the admin; the message is the one of the cases above, recorded there in both languages
    settings('edit-user-password', 'EditUser', edit('setPass', { 'edit.NewPassword': password.setPass }),
        about('setPass', { password: password.setPass, verify: 'password-set' })),
    // The user's own new password, on the user's own jar: this device stays signed in, the other one (watch) does not
    {
        name: 'change-password-en', path: '/Settings?handler=ChangePassword', owner: '/Settings', identity: username.selfEn,
        form: { currentPassword: PASSWORD, newPassword: password.selfEn, confirmPassword: password.selfEn },
        ...about('selfEn', { password: password.selfEn, verify: 'own-password' }),
    },
    {
        name: 'change-password-de', path: '/Settings?handler=ChangePassword', owner: '/Settings', identity: username.selfDe, lang: 'de',
        form: { currentPassword: PASSWORD, newPassword: password.selfDe, confirmPassword: password.selfDe },
        ...about('selfDe', { password: password.selfDe, verify: 'own-password' }),
    },
    // The same on My Account, for Staff. Its address has a word and no message, so once is enough
    {
        name: 'change-password-staff', path: '/Account?handler=ChangePassword', owner: '/Account', identity: username.selfStaff,
        form: { CurrentPassword: PASSWORD, NewPassword: password.selfStaff, ConfirmPassword: password.selfStaff },
        ...about('selfStaff', { password: password.selfStaff, verify: 'own-password' }),
    },
    settings('toggle-suspend-en', 'ToggleSuspend', { userId: String(user.suspendEn), suspend: 'true' }, about('suspendEn', { verify: 'locked-out' })),
    settings('toggle-suspend-de', 'ToggleSuspend', { userId: String(user.suspendDe), suspend: 'true' },
        { ...de, ...about('suspendDe', { verify: 'locked-out' }) }),
    // Suspended in the seed, so there is no sign-in to watch
    settings('toggle-reactivate-en', 'ToggleSuspend', { userId: String(user.reactivateEn), suspend: 'false' },
        { user: username.reactivateEn, verify: 'reactivated' }),
    settings('toggle-reactivate-de', 'ToggleSuspend', { userId: String(user.reactivateDe), suspend: 'false' },
        { ...de, user: username.reactivateDe, verify: 'reactivated' }),
    // A user who is active already: whether the sign-in stays. English only, the message is the one above.
    settings('toggle-reactivate-active', 'ToggleSuspend', { userId: String(user.reactivateActive), suspend: 'false' },
        about('reactivateActive', { verify: 'session-kept' })),
    settings('delete-user-en', 'DeleteUser', { userId: String(user.deleteEn) }, about('deleteEn', { verify: 'locked-out' })),
    settings('delete-user-de', 'DeleteUser', { userId: String(user.deleteDe) }, { ...de, ...about('deleteDe', { verify: 'locked-out' }) }),
    // A user with an open reset link (#65 step 8): the link goes with the user
    settings('delete-user-with-token', 'DeleteUser', { userId: String(user.deleteWithToken) }, about('deleteWithToken', { verify: 'locked-out' })),
    // The reset link of a seeded code, sent with a new jar
    reset('reset-password-en', 'resetEn', 'en'),
    reset('reset-password-de', 'resetDe', 'de'),
];
