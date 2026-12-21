// Phase B, the failed sign-ins and reset requests that reach the brake of owner decision O1 (#65 step 8): 5 failures
// per address and account in 15 minutes, then 15 minutes of waiting; the account itself is never locked. All from the
// harness's one address, on the users of BRAKE (lib/page-fixtures.mjs), which no other case names; cases.test.mjs
// checks that no account outside this area gets 5 tries in one run. The sign-in brake is recorded since #65 step 8h;
// the reset requests have none yet, each answered as the first: changes.mjs (forgot-brake) holds the answers with it.
// Mail is made ready first, as writes/page-config.mjs save-email-settings-en does, so that the forgot page answers
// instead of redirecting (each mail dies at the dead proxy of app.sh); the pages that change with it are recorded
// while it is ready, and the last case puts the settings back. Each request comes with a new jar, so no browser is
// known to the server.
import { P, BRAKE } from '../lib/page-fixtures.mjs';
import { PASSWORD } from '../lib/fixtures.mjs';

const { secret } = P;
const settings = (name, form, more = {}) =>
    ({ name, path: '/Settings?handler=SaveEmailSettings', form, owner: '/Settings', identity: 'admin', ...more });
// The pages with mail ready, with their headers (only here does the forgot page show its form)
const page = (name, path, lang = 'en') =>
    ({ name, method: 'GET', path, identity: 'anonymous', lang, fingerprint: true, keepHeaders: true });
const login = (name, username, password, lang = 'en') => ({
    name, path: '/Auth/Login', identity: 'anonymous', owner: '/Auth/Login', lang, form: { username, password },
});
const forgot = (name, lang = 'en') => ({
    name, path: '/Auth/ForgotPassword', identity: 'anonymous', owner: '/Auth/ForgotPassword', lang,
    form: { 'Input.UsernameOrEmail': BRAKE.user.mail },
});
const tries = (prefix, make, n) => Array.from({ length: n }, (_, i) => make(`${prefix}-${i + 1}`));

export default [
    settings('brake-mail-ready', { apiKey: secret.mailKey, secretKey: secret.mailSecret, fromAddress: 'inventory@example.test',
        fromName: 'P Inventory' }, { secrets: { 'module.email.mailjetApiKey': secret.mailKey, 'module.email.mailjetSecretKey': secret.mailSecret } }),
    // The sign-in page links the forgot page now; the forgot page shows its form
    page('brake-login-page', '/Auth/Login'),
    page('brake-login-page-de', '/Auth/Login', 'de'),
    page('brake-forgot-page', '/Auth/ForgotPassword'),
    page('brake-forgot-page-de', '/Auth/ForgotPassword', 'de'),

    // 5 wrong passwords, then a 6th in each language, then the right one while the account waits
    ...tries('login-try', name => login(name, BRAKE.user.wrong, BRAKE.wrongPassword), 5),
    login('login-try-6', BRAKE.user.wrong, BRAKE.wrongPassword),
    login('login-try-6-de', BRAKE.user.wrong, BRAKE.wrongPassword, 'de'),
    login('login-right-while-waiting', BRAKE.user.wrong, PASSWORD),
    // Another account from the same address is not held back
    login('login-other-account', BRAKE.user.other, PASSWORD),

    // 5 reset requests for the user with the address, then a 6th in each language
    ...tries('forgot-try', name => forgot(name), 5),
    forgot('forgot-try-6'),
    forgot('forgot-try-6-de', 'de'),

    settings('brake-mail-back', { apiKey: '', secretKey: '', fromAddress: '', fromName: '' },
        { lang: 'de', after: 'brake-mail-ready', cleanup: true }),
];
