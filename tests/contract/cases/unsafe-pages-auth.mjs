// The posts of the sign-in pages (/Auth/*), sent so that no shared sign-in is touched and nothing is written. The ones
// that sign in or out go only to the identities without a cookie (anonymous, apikey, tray: a new empty jar for every
// request), and only with what the page refuses: a failed sign-in for a user that does not exist or with a wrong
// password (no lockout, no row written), a reset with a token that does not exist, a sign-out with no sign-in. The
// signed-in identities send them only without the antiforgery token, which the page refuses before the handler runs;
// so does anonymous (noCsrfAs). /Auth/Setup and /Auth/ForgotPassword only redirect in a contract run (the first admin
// exists, email delivery is not set up), so they go to all seven identities.
// A failed sign-in counts toward the brake of #65 step 8 (5 per address and account in 15 minutes, owner decision O1),
// so each failing account is tried 3 times per run at most (one per identity without a cookie): one account per
// language, c-wrong-en and c-wrong-de (seeded, nobody signs in with them) and c-nobody-en and c-nobody-de (no such
// user). cases.test.mjs counts the tries of every account; the brake itself is in writes/signin-brake.mjs.
import { SIGNED_IN } from '../lib/identities.mjs';
import { withoutCsrf } from '../lib/cases.mjs';

const COOKIELESS = ['anonymous', 'apikey', 'tray'];
const NO_CSRF = ['anonymous', ...SIGNED_IN];
// Login and Logout without the token go out as anonymous only: a server that skipped the token check there could sign
// out the shared signed-in identities, and every later area would fail for them, hiding the one real difference.
const NO_CSRF_ANON = ['anonymous'];
// A page every identity can open, with a form and so a token, also when signed in (/Auth/Login redirects then).
const OWNER = '/Auth/ResetPassword?token=contract';

const login = (name, form) => ({
    name, method: 'POST', path: '/Auth/Login', form, owner: '/Auth/Login', identities: COOKIELESS, noCsrfAs: NO_CSRF_ANON,
    partial: 'a right password signs in (C7)',
});
const reset = (name, form) => ({
    name, method: 'POST', path: '/Auth/ResetPassword', form, owner: OWNER, identities: COOKIELESS, noCsrfAs: NO_CSRF,
    partial: 'a valid token sets the password (C7)',
});
const logout = (name, form) => ({
    name, method: 'POST', path: '/Auth/Logout', form, owner: OWNER, identities: COOKIELESS, noCsrfAs: NO_CSRF_ANON,
    partial: 'never sent with a sign-in, which it would end',
});
const password = 'Local-Test-Only-43!';

export default withoutCsrf([
    login('login-empty', { username: '', password: '' }),
    login('login-unknown-user', ({ lang }) => ({ username: `c-nobody-${lang}`, password })),
    login('login-wrong-password', ({ lang }) => ({ username: `c-wrong-${lang}`, password })),

    // Answers 200 with the page and its validation messages, or with the page "link invalid".
    reset('reset-empty', { 'Input.Token': '', 'Input.NewPassword': '', 'Input.ConfirmPassword': '' }),
    reset('reset-short', { 'Input.Token': 'not-a-real-token', 'Input.NewPassword': 'short', 'Input.ConfirmPassword': 'short' }),
    reset('reset-mismatch', { 'Input.Token': 'not-a-real-token', 'Input.NewPassword': password, 'Input.ConfirmPassword': `${password}x` }),
    reset('reset-unknown-token', { 'Input.Token': 'not-a-real-token', 'Input.NewPassword': password, 'Input.ConfirmPassword': password }),

    // A local return address is passed on to the sign-in page, any other one is dropped.
    logout('logout', {}),
    logout('logout-return', { returnUrl: '/Terminal' }),
    logout('logout-foreign-return', { returnUrl: '//example.test/' }),

    {
        name: 'setup-done', method: 'POST', path: '/Auth/Setup', owner: OWNER, noCsrfAs: NO_CSRF,
        form: {
            'Input.Username': 'c-second', 'Input.Password': password, 'Input.ConfirmPassword': password,
            'Input.FirstName': 'Second', 'Input.LastName': 'Admin',
        },
        partial: 'makes the first admin only on a database without users (first-admin.mjs)',
    },
    {
        name: 'forgot-password-off', module: 'email', method: 'POST', path: '/Auth/ForgotPassword', owner: OWNER, noCsrfAs: NO_CSRF,
        form: { 'Input.UsernameOrEmail': 'c-view' },
        partial: 'with email delivery set up, a known user with an address gets a new reset code and a mail; phase B covers it only with the network blocked (writes-page-config: the code is saved, the mail fails)',
    },
]);
