// The unsafe routes of the administration, the local API and the Public API. Many of them act outside the database
// on any request that gets through (restart the app, send a push, start or stop a tunnel, make an SSH key), so they
// are sent with the token only to the identities they refuse (refusedBy), and without it to every
// signed-in identity, the allowed ones too: since #65 step 5 the token is checked right after the role, so an allowed
// identity without it gets 400 and nothing runs. The others get a body the handler refuses before it acts. withoutCsrf
// adds each request once more without the antiforgery token.
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { refusedBy, withoutCsrf } from '../lib/cases.mjs';

const ADMIN = ['admin'];
const SIGNED_IN = ['admin', 'manager', 'viewer', 'staff'];
const en = ['en'];

// A route that is sent with the token only to the identities it refuses, with the reason why the allowed ones are left
// out, and without it to every signed-in identity (noCsrfAs).
const refusalOnly = (name, path, allowed, why) =>
    ({ name, method: 'POST', path, identities: refusedBy(allowed), noCsrfAs: SIGNED_IN, partial: why });

export default withoutCsrf([
    // Answers 409 without a service manager, but under one it stops the app: never sent to an admin with the token.
    refusalOnly('restart', '/api/admin/restart', ADMIN, 'an admin restarts the app'),
    refusalOnly('ntfy-test', '/api/ntfy/test', ADMIN, 'an admin sends a test push to the ntfy server'),
    // Node answers it and asks nobody (#65 step 11); with its switch off: phase B (writes/lookups.mjs)
    { name: 'updates-check', method: 'POST', path: '/api/updates/check' },

    // The lookup switches and the saved lookups (#65 step 7f); the writes are phase B cases (writes/lookups.mjs)
    refusalOnly('lookup-sources-save', '/api/lookup/sources', ADMIN, 'an admin switches the lookup services'),
    refusalOnly('lookup-cache-clear', '/api/lookup/cache/clear', ADMIN, 'an admin deletes the saved lookups'),

    // The mail server and the test mail (#12); the writes are phase B cases (writes/page-config.mjs)
    { name: 'mail-settings-save-empty', module: 'email', method: 'POST', path: '/api/mail/settings', json: {}, partial: 'a whole form saves the mail server' },
    { name: 'mail-test-empty', module: 'email', method: 'POST', path: '/api/mail/test', json: { to: ' ' }, partial: 'an address sends a mail' },
    // Who gets mails about what, and the summary now, which needs a mail server first (#13)
    { name: 'mail-notify-save-empty', module: 'email', method: 'POST', path: '/api/mail/notify', json: {}, partial: 'a whole form saves the settings' },
    { name: 'mail-summary-not-ready', module: 'email', method: 'POST', path: '/api/mail/summary', partial: 'with a mail server it queues the summary' },

    refusalOnly('tunnel-start-quick', '/api/tunnel/start-quick', ADMIN, 'an admin starts a tunnel'),
    refusalOnly('tunnel-stop', '/api/tunnel/stop', ADMIN, 'an admin stops the tunnel and changes its settings'),
    refusalOnly('tunnel-serveo-key', '/api/tunnel/generate-serveo-key', ADMIN, 'an admin makes an SSH key in the data folder'),
    refusalOnly('tunnel-serveo-key-new', '/api/tunnel/regenerate-serveo-key', ADMIN, 'an admin replaces the SSH key in the data folder'),
    // Without a token or subdomain the tunnel is not started (the Tunnels switch is on by default).
    { name: 'tunnel-start-named-empty', method: 'POST', path: '/api/tunnel/start-named', json: {}, partial: 'a token starts a tunnel' },
    {
        name: 'tunnel-start-localtunnel-empty', method: 'POST', path: '/api/tunnel/start-localtunnel', json: {},
        partial: 'a subdomain starts a tunnel',
    },
    { name: 'tunnel-start-serveo-empty', method: 'POST', path: '/api/tunnel/start-serveo', json: { subdomain: ' ' }, partial: 'a subdomain starts a tunnel' },

    // The reset of the admin password through the local API (reset-admin-password.sh): only with the secret, and only a password of 8 characters or
    // more is taken.
    { name: 'reset-admin-empty', method: 'POST', path: '/api/local/reset-admin', json: {} },
    { name: 'reset-admin-short', method: 'POST', path: '/api/local/reset-admin', json: { newPassword: 'short' }, identities: ['tray'] },

    // The Public API checks the key first, then the body, then the item; a refused one changes no stock.
    {
        name: 'v1-consume-zero', module: 'api', method: 'POST', path: `/api/v1/consumables/${F.item.ties}/consume`,
        route: '/api/v1/consumables/{id:int}/consume', json: { quantity: 0 }, langs: en,
    },
    {
        name: 'v1-consume-missing', module: 'api', method: 'POST', path: `/api/v1/consumables/${F.missing}/consume`,
        route: '/api/v1/consumables/{id:int}/consume', json: { quantity: 1 }, langs: en, identities: ['apikey'],
    },
    {
        name: 'v1-consume-reusable', module: 'api', method: 'POST', path: `/api/v1/consumables/${F.item.tester}/consume`,
        route: '/api/v1/consumables/{id:int}/consume', json: { quantity: 1 }, langs: en, identities: ['apikey'],
    },
    {
        name: 'v1-consume-form', module: 'api', method: 'POST', path: `/api/v1/consumables/${F.item.ties}/consume`,
        route: '/api/v1/consumables/{id:int}/consume', form: { quantity: '1' }, langs: en, identities: ['apikey'],
    },
    {
        name: 'v1-consume-long-notes', module: 'api', method: 'POST', path: `/api/v1/consumables/${F.item.ties}/consume`,
        route: '/api/v1/consumables/{id:int}/consume', json: { quantity: 1, notes: 'n'.repeat(501) }, langs: en, identities: ['apikey'],
    },
    {
        name: 'v1-restock-negative', module: 'api', method: 'POST', path: `/api/v1/consumables/${F.item.ties}/restock`,
        route: '/api/v1/consumables/{id:int}/restock', json: { quantity: -3 }, langs: en,
    },
    {
        name: 'v1-restock-missing', module: 'api', method: 'POST', path: `/api/v1/consumables/${F.missing}/restock`,
        route: '/api/v1/consumables/{id:int}/restock', json: { quantity: 1 }, langs: en, identities: ['apikey'],
    },
    {
        name: 'v1-restock-reusable', module: 'api', method: 'POST', path: `/api/v1/consumables/${F.item.tester}/restock`,
        route: '/api/v1/consumables/{id:int}/restock', json: { quantity: 1 }, langs: en, identities: ['apikey'],
    },
]);
