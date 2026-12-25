// The unsafe routes of the administration, the local API and the Public API. Many of them act outside the database
// on any request that gets through (restart the app, send a push), so they
// are sent with the token only to the identities they refuse (refusedBy), and without it to every
// signed-in identity, the allowed ones too: since #65 step 5 the token is checked right after the role, so an allowed
// identity without it gets 400 and nothing runs. The others get a body the handler refuses before it acts. withoutCsrf
// adds each request once more without the antiforgery token.
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { refusedBy, withoutCsrf } from '../lib/cases.mjs';

const ADMIN = ['admin'];
const SIGNED_IN = ['admin', 'manager', 'viewer', 'staff'];
const en = ['en'];
/** An upload that nobody has begun */
const UPLOAD = '0123456789abcdef'.repeat(2);

// A route that is sent with the token only to the identities it refuses, with the reason why the allowed ones are left
// out, and without it to every signed-in identity (noCsrfAs).
const refusalOnly = (name, path, allowed, why, more = {}) =>
    ({ name, method: 'POST', path, identities: refusedBy(allowed), noCsrfAs: SIGNED_IN, partial: why, ...more });

export default withoutCsrf([
    // Answers 409 without a service manager, but under one it stops the app: never sent to an admin with the token.
    refusalOnly('restart', '/api/admin/restart', ADMIN, 'an admin restarts the app'),
    refusalOnly('ntfy-test', '/api/ntfy/test', ADMIN, 'an admin sends a test push to the ntfy server'),
    // Node answers it and asks nobody (#65 step 11); with its switch off: phase B (writes/lookups.mjs)
    { name: 'updates-check', method: 'POST', path: '/api/updates/check' },
    // An update from the browser (#103): behind the proxy of this run, over plain HTTP, an admin is told that this is not secure
    // enough. The direct run gets one step further (writes/settings-network.mjs), server/test/updates-routes.test.ts all the way
    ...[['signature', '/api/updates/signature'], ['package', `/api/updates/package/${UPLOAD}`, '/api/updates/package/{id}'],
        ['install', `/api/updates/${UPLOAD}/install`, '/api/updates/{id}/install'], ['discard', `/api/updates/${UPLOAD}/discard`, '/api/updates/{id}/discard'],
    ].map(([name, path, route]) => ({ name: `updates-${name}`, method: 'POST', path, ...(route && { route }), partial: 'only where the updater of a package is installed' })),
    // A certificate with other names goes the same way (#103): server/test/certificates-routes.test.ts
    { name: 'certificates-names', method: 'POST', path: '/api/certificates/names', partial: 'only where the updater of a package is installed' },

    // The saved lookups (#65 steps 7f and 15e), one route for each of the two modules; what they delete: phase B
    // (writes/lookups.mjs). While the module is off, a 404 also for Admin, so nothing is deleted
    ...['lookup', 'sds'].flatMap(module => [
        refusalOnly(`${module}-cache-clear`, `/api/${module}/cache/clear`, ADMIN, 'an admin deletes the saved lookups', { module }),
        { name: `${module}-cache-clear-off`, module, offOnly: true, method: 'POST', path: `/api/${module}/cache/clear`, identities: ADMIN },
    ]),

    // The check of the audit history by hand (#236); what an admin gets: phase B (writes/modules.mjs)
    refusalOnly('audit-check', '/api/audit/check', ADMIN, 'an admin adds an entry to the history', { module: 'audit' }),
    { name: 'audit-check-off', module: 'audit', offOnly: true, method: 'POST', path: '/api/audit/check', identities: ADMIN },

    // The mail server and the test mail (#12); the writes are phase B cases (writes/page-config.mjs)
    { name: 'mail-settings-save-empty', module: 'email', method: 'POST', path: '/api/mail/settings', json: {}, partial: 'a whole form saves the mail server' },
    { name: 'mail-test-empty', module: 'email', method: 'POST', path: '/api/mail/test', json: { to: ' ' }, partial: 'an address sends a mail' },
    // Who gets mails about what, and the summary now, which needs a mail server first (#13)
    { name: 'mail-notify-save-empty', module: 'email', method: 'POST', path: '/api/mail/notify', json: {}, partial: 'a whole form saves the settings' },
    { name: 'mail-summary-not-ready', module: 'email', method: 'POST', path: '/api/mail/summary', partial: 'with a mail server it queues the summary' },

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
