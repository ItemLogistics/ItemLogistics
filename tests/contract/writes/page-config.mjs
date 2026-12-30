// Phase B, the Admin forms of the Settings page that save the app's configuration (general, connections,
// notifications, modules and their settings, the public view). Each saves fixed values in English, then the same form
// in German puts back the values of the seed (or the defaults), so that the message is recorded in both languages and
// the cases after run with the configuration they expect. The German case works on the row the English one wrote, so
// it names it in after; it is marked cleanup, so it is sent also when the English one failed. Secrets (the ntfy
// token, the mail password) are recorded as <secret>; whether each was stored as sent is checked before
// (secrets). Nothing here reaches outside: ntfy is only asked by other routes,
// and the mails (two test mails and the forgotten password, while email delivery is set up, #12) go to port 9 of this
// computer, where nothing listens. The card's routes are here too: they save the same table; so are who gets mails
// about what and the switches of My Account (#13), which show while mail is set up, and its accent colour (#199). The forms
// with an effect outside the database have a reason in NO_WRITE_CASE (lib/writes.mjs); the refusals are in
// cases/unsafe-pages-admin.mjs.
import { P } from '../lib/page-fixtures.mjs';
import { noMail } from '../lib/modules.mjs';

const post = (name, handler, form, more = {}) =>
    ({ name, path: `/Settings?handler=${handler}`, form, owner: '/Settings', identity: 'admin', ...more });
// The English case and the German one that puts the values back
const pair = (name, handler, form, back, more = {}) => [
    post(`${name}-en`, handler, form, more),
    post(`${name}-de`, handler, back, { lang: 'de', after: `${name}-en`, cleanup: true }),
];
const { secret } = P;
const mail = (name, json, more = {}) => ({ name, path: '/api/mail/settings', json, ...more });
const server = {
    host: ' 127.0.0.1 ', port: 9, security: 'starttls', user: 'p-mail', password: secret.mail, fromAddress: ' inventory@example.test ',
    fromName: 'P Inventory',
};
const saved = { after: 'mail-settings-save' };

const notify = (name, json, more = {}) => ({ name, path: '/api/mail/notify', json, ...more });
const mails = { roles: 'Staff,Viewer', recipients: ' ops@example.test ,OPS@example.test', checkout: false, checkin: false, lost: true, lowstock: false,
    login: true, summary: 'weekly' };
// The viewer has an address in the seed and a ticked role
const account = (name, more = {}) => ({ name, path: '/Account', owner: '/Account', identity: 'viewer', after: 'mail-notify-save', ...more });

export const setUp = ({ dataDir }) => () => noMail(dataDir);

export default [
    // Another zone for one request: the app keeps it in memory too, so the German case puts the seed's zone back at once
    ...pair('save-general', 'SaveGeneral', { timeZoneId: 'Asia/Tokyo' }, { timeZoneId: 'Europe/Berlin' }),
    // A trailing slash is dropped; empty clears it
    ...pair('save-public-base-url', 'SavePublicBaseUrl', { publicBaseUrl: ' https://inventory.example.test/ ' }, { publicBaseUrl: '' }),
    ...pair('save-internet', 'SaveInternet', { maps: 'false' }, { maps: 'true' }),
    // A token and two of the five switches; then the token is cleared, then everything goes back to the defaults
    post('save-notifications-en', 'SaveNotifications', {
        ntfyServer: ' https://ntfy.example.test ', ntfyTopic: ' p-topic ', ntfyToken: secret.ntfy, ntfyOnCheckout: 'false',
        ntfyOnCheckin: 'true', ntfyOnLost: 'false', ntfyOnLowStock: 'true', ntfyOnLogin: 'false',
    }, { secrets: { 'ntfy.token': secret.ntfy } }),
    post('clear-ntfy-token', 'ClearNtfyToken', {}, { after: 'save-notifications-en' }),
    post('save-notifications-de', 'SaveNotifications', { ntfyServer: '', ntfyTopic: '' },
        { lang: 'de', after: 'save-notifications-en', cleanup: true }),
    ...pair('toggle-module', 'ToggleModule', { key: 'forecast', enabled: 'false' }, { key: 'forecast', enabled: 'true' }),
    // The form of each module that has one; what it refuses is in cases/unsafe-pages-admin.mjs
    ...pair('save-module-cost', 'SaveModule', { key: 'cost', currency: ' € ' }, { key: 'cost', currency: '$' }),
    ...pair('save-module-forecast', 'SaveModule', { key: 'forecast', windowDays: '45' }, { key: 'forecast', windowDays: '30' }),
    ...pair('save-module-kits', 'SaveModule', { key: 'kits', reconcileEnabled: 'false', mode: 'remain' }, { key: 'kits', reconcileEnabled: 'true', mode: 'used' }),
    ...pair('save-module-machines', 'SaveModule', { key: 'machines', ask: 'true' }, { key: 'machines' }),
    // Off in the seed; an empty name is that of the app
    post('save-module-services-en', 'SaveModule', { key: 'services', name: ' Sub Services <1> ' }, { setting: { 'module.services.enabled': 'true' } }),
    post('save-module-services-de', 'SaveModule', { key: 'services', name: '' }, { lang: 'de', setting: { 'module.services.enabled': 'true' }, after: 'save-module-services-en', cleanup: true }),
    post('save-module-asset-number-en', 'SaveModule', { key: 'asset-number', name: ' Bücher-Nr. <1> ' }, { setting: { 'module.asset-number.enabled': 'true' } }),
    post('save-module-asset-number-de', 'SaveModule', { key: 'asset-number', name: '' },
        { lang: 'de', setting: { 'module.asset-number.enabled': 'true' }, after: 'save-module-asset-number-en', cleanup: true }),
    post('save-module-seals-en', 'SaveModule', { key: 'seals', note: ' Büro anrufen <1> ' }, { setting: { 'module.seals.enabled': 'true' } }),
    post('save-module-seals-de', 'SaveModule', { key: 'seals', note: '' }, { lang: 'de', setting: { 'module.seals.enabled': 'true' }, after: 'save-module-seals-en', cleanup: true }),
    post('save-module-scan-views-en', 'SaveModule', { key: 'scan-views', returns: 'check' }, { setting: { 'module.scan-views.enabled': 'true' } }),
    post('save-module-scan-views-de', 'SaveModule', { key: 'scan-views', returns: 'ask' }, { lang: 'de', setting: { 'module.scan-views.enabled': 'true' }, after: 'save-module-scan-views-en', cleanup: true }),
    // The switches of the lookup services: one that is not sent is off; the German case switches all on, as they are without a row
    ...pair('save-module-lookup', 'SaveModule', { key: 'lookup', openlibrary: 'true' }, { key: 'lookup', openlibrary: 'true', upcitemdb: 'true', openfoodfacts: 'true' }),
    ...pair('save-module-sds', 'SaveModule', { key: 'sds' }, { key: 'sds', pubchem: 'true' }),
    // The German case is the form as it is without a row (#237)
    ...pair('save-module-search', 'SaveModule', { key: 'search', product: 'true', closed: 'true', log: 'true' },
        { key: 'search', product: 'true', hazard: 'true', serials: 'true', checkouts: 'true', similar: 'true' }),
    // No field at all: each saves all the same; the German case puts the values of the seed back where they changed
    ...pair('save-general-none', 'SaveGeneral', {}, { timeZoneId: 'Europe/Berlin' }),
    post('save-public-base-url-none', 'SavePublicBaseUrl', {}),
    ...pair('save-internet-none', 'SaveInternet', {}, { maps: 'true' }),
    post('save-notifications-none', 'SaveNotifications', {}),
    // Without its field the currency is the default
    post('save-module-cost-none', 'SaveModule', { key: 'cost' }),
    // Before the mail server is set up, so that no mail is on its way while they are read
    notify('mail-notify-save', mails),
    { name: 'mail-notify-saved', method: 'GET', path: '/api/mail/notify', after: 'mail-notify-save' },
    notify('mail-notify-wrong-address', { ...mails, recipients: 'ops@example.test, nobody' }, { after: 'mail-notify-save' }),
    notify('mail-notify-wrong-address-de', { ...mails, recipients: 'ops@example.test, nobody' }, { lang: 'de', after: 'mail-notify-save' }),
    mail('mail-settings-save', server, { secrets: { 'module.email.smtpPassword': secret.mail } }),
    { name: 'mail-settings-saved', method: 'GET', path: '/api/mail/settings', ...saved },
    // The test mail: nobody listens there. It writes nothing
    { name: 'mail-test', path: '/api/mail/test', json: { to: 'someone@example.test' }, ...saved },
    { name: 'mail-test-de', path: '/api/mail/test', json: { to: 'someone@example.test' }, lang: 'de', ...saved },
    // The person's own switches: the page, a save (what was not shown stays), and all on again, which keeps no row
    account('account-page', { method: 'GET', fingerprint: true }),
    account('account-page-de', { method: 'GET', fingerprint: true, lang: 'de' }),
    account('account-save', { form: { shown: 'lost,login', login: 'true' } }),
    account('account-page-saved', { method: 'GET', path: '/Account?success=saved', fingerprint: true, after: 'account-save' }),
    account('account-save-all-on', { form: { shown: 'lost,login,summary', lost: 'true', login: 'true', summary: 'true' }, after: 'account-save' }),
    // The accent colour (#199), and back to petrol, which keeps no value
    account('account-accent', { path: '/Account?handler=Accent', form: { accent: 'berry' }, after: undefined }),
    account('account-accent-petrol', { path: '/Account?handler=Accent', form: { accent: 'petrol' }, after: 'account-accent', cleanup: true }),
    // The summary now: queued once a minute
    { name: 'mail-summary-now', path: '/api/mail/summary', after: 'mail-notify-save' },
    { name: 'mail-summary-too-soon-de', path: '/api/mail/summary', lang: 'de', after: 'mail-summary-now' },
    // While email delivery is set up, the forgotten password of a user with an address: the user's unused code is
    // marked used and a new one saved (its hash and times masked); the mail then reaches no server,
    // so no PasswordResetRequested row is written and the page answers as for any name. A mail that goes out
    // stays uncovered (partial in cases/unsafe-pages-auth.mjs).
    {
        name: 'forgot-password', path: '/Auth/ForgotPassword', identity: 'anonymous', owner: '/Auth/ForgotPassword',
        form: { 'Input.UsernameOrEmail': ` ${P.email.forgot} ` }, adds: 'PasswordResetTokens', ...saved,
    },
    // The stored password goes to no other server; without a password field the same server keeps it; without a user
    // name it is deleted
    mail('mail-settings-other-server', { ...server, host: 'mail.example.test', password: '' }, saved),
    mail('mail-settings-other-server-de', { ...server, host: 'mail.example.test', password: '' }, { lang: 'de', ...saved }),
    mail('mail-settings-keep', { ...server, port: 465, security: 'tls', password: '' }, saved),
    mail('mail-settings-no-login', { ...server, port: 25, security: 'none', user: '', password: '', fromName: '' }, { after: 'mail-settings-keep' }),
    ...pair('save-public-view', 'SavePublicViewSetting', { enabled: 'false' }, { enabled: 'true' }),
    ...pair('save-public-view-none', 'SavePublicViewSetting', {}, { enabled: 'true' }),
];
