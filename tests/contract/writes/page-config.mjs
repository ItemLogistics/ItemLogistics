// Phase B, the Admin forms of the Settings page that save the app's configuration (general, connections,
// notifications, modules and their settings, the public view). Each saves fixed values in English, then the same form
// in German puts back the values of the seed (or the defaults), so that the message is recorded in both languages and
// the cases after run with the configuration they expect. The German case works on the row the English one wrote, so
// it names it in after; it is marked cleanup, so it is sent also when the English one failed. Secrets (the ntfy
// token, the AI and Mailjet keys) are recorded as <secret>; whether each was stored as sent is checked before
// (secrets). Nothing here reaches outside: no tunnel runs, ntfy and the AI provider are only asked by other routes,
// and the one mail (the forgotten password, while email delivery is set up) dies at the dead proxy of app.sh. The forms
// with an effect outside the database have a reason in NO_WRITE_CASE (lib/writes.mjs); the refusals are in
// cases/unsafe-pages-admin.mjs.
import { P } from '../lib/page-fixtures.mjs';

const post = (name, handler, form, more = {}) =>
    ({ name, path: `/Settings?handler=${handler}`, form, owner: '/Settings', identity: 'admin', ...more });
// The English case and the German one that puts the values back
const pair = (name, handler, form, back, more = {}) => [
    post(`${name}-en`, handler, form, more),
    post(`${name}-de`, handler, back, { lang: 'de', after: `${name}-en`, cleanup: true }),
];
const { secret } = P;
const [saveEmailEn, saveEmailDe] = pair('save-email-settings', 'SaveEmailSettings',
    { apiKey: secret.mailKey, secretKey: secret.mailSecret, fromAddress: ' inventory@example.test ', fromName: 'P Inventory' },
    { apiKey: '', secretKey: '', fromAddress: '', fromName: '' },
    { secrets: { 'module.email.mailjetApiKey': secret.mailKey, 'module.email.mailjetSecretKey': secret.mailSecret } });

export default [
    // Another zone for one request: the app keeps it in memory too, so the German case puts the seed's zone back at once
    ...pair('save-general', 'SaveGeneral', { timeZoneId: 'Asia/Tokyo' }, { timeZoneId: 'Europe/Berlin' }),
    // A trailing slash is dropped; empty clears it
    ...pair('save-public-base-url', 'SavePublicBaseUrl', { publicBaseUrl: ' https://inventory.example.test/ ' }, { publicBaseUrl: '' }),
    ...pair('save-internet', 'SaveInternet', { maps: 'false', updates: 'false', tunnels: 'false' },
        { maps: 'true', updates: 'true', tunnels: 'true' }),
    // A token and two of the five switches; then the token is cleared, then everything goes back to the defaults
    post('save-notifications-en', 'SaveNotifications', {
        ntfyServer: ' https://ntfy.example.test ', ntfyTopic: ' p-topic ', ntfyToken: secret.ntfy, ntfyOnCheckout: 'false',
        ntfyOnCheckin: 'true', ntfyOnLost: 'false', ntfyOnLowStock: 'true', ntfyOnLogin: 'false',
    }, { secrets: { 'ntfy.token': secret.ntfy } }),
    post('clear-ntfy-token', 'ClearNtfyToken', {}, { after: 'save-notifications-en' }),
    post('save-notifications-de', 'SaveNotifications', { ntfyServer: '', ntfyTopic: '' },
        { lang: 'de', after: 'save-notifications-en', cleanup: true }),
    ...pair('toggle-module', 'ToggleModule', { key: 'forecast', enabled: 'false' }, { key: 'forecast', enabled: 'true' }),
    ...pair('save-cost-settings', 'SaveCostSettings', { currency: ' € ' }, { currency: '$' }),
    ...pair('save-forecast-settings', 'SaveForecastSettings', { windowDays: '45' }, { windowDays: '30' }),
    ...pair('save-kits-settings', 'SaveKitsSettings', { reconcileEnabled: 'false', mode: 'remain' }, { reconcileEnabled: 'true', mode: 'used' }),
    // A blank key keeps the saved one: the German case cannot remove it, only the model
    ...pair('save-ai-settings', 'SaveAiSettings', { apiKey: ` ${secret.ai} `, model: 'contract-model' }, { apiKey: '', model: '' },
        { secrets: { 'module.ai.apiKey': secret.ai } }),
    saveEmailEn,
    // While email delivery is set up, the forgotten password of a user with an address: the user's unused code is
    // marked used and a new one saved (its hash and times masked); the mail to Mailjet then dies at the dead proxy of
    // app.sh, so no PasswordResetRequested row is written and the page answers as for any name. A mail that goes out
    // stays uncovered (partial in cases/unsafe-pages-auth.mjs).
    {
        name: 'forgot-password', path: '/Auth/ForgotPassword', identity: 'anonymous', owner: '/Auth/ForgotPassword',
        form: { 'Input.UsernameOrEmail': ` ${P.email.forgot} ` }, after: 'save-email-settings-en',
    },
    saveEmailDe,
    ...pair('save-public-view', 'SavePublicViewSetting', { enabled: 'false' }, { enabled: 'true' }),
];
