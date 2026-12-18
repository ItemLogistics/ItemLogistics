// Phase B, the sign-in pages that do not end a sign-in of someone else: a sign-in with a new jar, the sign-out of a
// user's own new jar, the first-run page once users exist, and a reset link that was used already. Each on a user of
// its own (lib/page-fixtures.mjs), never a shared identity. Their answers carry no message, so English only. The
// reset with a valid link ends the user's sign-ins and is in writes/page-users.mjs; the refusals are in
// cases/unsafe-pages-auth.mjs.
import { PASSWORD } from '../lib/fixtures.mjs';
import { P } from '../lib/page-fixtures.mjs';

const { username } = P;
const RESET_PAGE = '/Auth/ResetPassword?token=contract';

export default [
    // Answers with where to go, and records the sign-in: the user's LastLoginAt and a Login row of ActivityLogs
    {
        name: 'login', path: '/Auth/Login', identity: 'anonymous', owner: '/Auth/Login', verify: 'signed-in',
        form: { username: ` ${username.login} `, password: PASSWORD, returnUrl: '/Reports' },
    },
    // A local return address is passed on to the sign-in page. The server renews the sign-in first, so the checks also
    // send a copy of the cookie from before the renewal
    {
        name: 'logout', path: '/Auth/Logout', identity: username.logout, owner: '/Inventory', form: { returnUrl: '/Terminal' },
        renew: true, verify: 'signed-out',
    },
    // The first admin exists: nothing is made
    {
        name: 'setup-done', path: '/Auth/Setup', identity: 'anonymous', owner: RESET_PAGE,
        form: {
            'Input.Username': 'p-second-admin', 'Input.Password': P.password.added, 'Input.ConfirmPassword': P.password.added,
            'Input.FirstName': 'Second', 'Input.LastName': 'Admin', 'Input.TimeZoneId': 'Asia/Tokyo',
        },
    },
    // A used code changes nothing: the page says the link is invalid
    {
        name: 'reset-password-used', path: '/Auth/ResetPassword', identity: 'anonymous', owner: RESET_PAGE,
        form: { 'Input.Token': P.tokenOf('resetUsed'), 'Input.NewPassword': P.password.resetEn, 'Input.ConfirmPassword': P.password.resetEn },
    },
];
