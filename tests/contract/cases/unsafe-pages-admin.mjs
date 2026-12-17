// The Admin-only page handlers of the Settings page that change the configuration: the general tab, connections,
// notifications, HTTPS and tunnels, modules, email, the database restore and the public view. Where a form can be
// refused before anything is saved, Admin gets such a form (a time zone or address that is none, an unknown module,
// no file, no address); a contract run has a reverse proxy in front (app.sh), so the HTTPS and tunnel forms stop at
// its lock. The others save whatever they get, so they are sent only to the identities they refuse; the antiforgery
// check still runs first for every signed-in role, Admin included (noCsrfAs). withoutCsrf adds each request once
// more without the token.
import { SIGNED_IN } from '../lib/identities.mjs';
import { refusedBy, withoutCsrf } from '../lib/cases.mjs';

const ADMIN = ['admin'];
const post = (name, handler, form, more = {}) =>
    ({ name, method: 'POST', path: `/Settings?handler=${handler}`, form, owner: '/Settings', ...more });
// Admin would save the form: refused identities only, and every signed-in role without the token.
const refusalOnly = (name, handler, form, why) =>
    post(name, handler, form, { identities: refusedBy(ADMIN), noCsrfAs: SIGNED_IN, partial: why });
const proxyLock = 'only the lock of the reverse proxy is recorded; without one the form is saved (C7)';

export default withoutCsrf([
    post('save-general-bad-zone', 'SaveGeneral', { timeZoneId: 'Mars/Olympus_Mons' }),
    post('save-public-base-url-bad', 'SavePublicBaseUrl', { publicBaseUrl: 'ftp://inventory.example.test' }),

    refusalOnly('save-internet', 'SaveInternet', { maps: 'false', updates: 'false', tunnels: 'false' },
        'saves the switches on any form and stops a running tunnel (C7)'),
    refusalOnly('save-notifications', 'SaveNotifications', { ntfyServer: '', ntfyTopic: '' }, 'saves the settings on any form (C7)'),
    refusalOnly('clear-ntfy-token', 'ClearNtfyToken', {}, 'clears the token on any request (C7)'),

    post('save-https', 'SaveHttps', { httpsEnabled: 'false', httpsPort: '443' }, { partial: proxyLock }),
    post('save-lets-encrypt-no-domain', 'SaveLetsEncrypt', { leEnabled: 'true', leDomain: '', leEmail: '' }, { partial: proxyLock }),
    post('clear-https-cert', 'ClearHttpsCert', {}, { partial: proxyLock }),
    post('save-tunnel-config', 'SaveTunnelConfig', { tunnelToken: '' }, { partial: proxyLock }),

    post('toggle-module-unknown', 'ToggleModule', { key: 'nope', enabled: 'false' }),
    refusalOnly('save-cost-settings', 'SaveCostSettings', { currency: '' }, 'saves the currency on any form (C7)'),
    refusalOnly('save-forecast-settings', 'SaveForecastSettings', { windowDays: '0' }, 'saves the window on any form (C7)'),
    refusalOnly('save-kits-settings', 'SaveKitsSettings', { reconcileEnabled: 'false' }, 'saves the settings on any form (C7)'),
    refusalOnly('save-ai-settings', 'SaveAiSettings', { apiKey: '', model: '' }, 'saves the model on any form (C7)'),
    refusalOnly('save-email-settings', 'SaveEmailSettings', { apiKey: '', fromAddress: '' }, 'saves the sender on any form (C7)'),
    post('send-test-email-empty', 'SendTestEmail', { testAddress: ' ' }, { partial: 'an address sends a mail through Mailjet' }),

    // No file: refused before the database is touched.
    post('restore-backup-empty', 'RestoreBackup', {}, { partial: 'a backup file replaces the whole database (C7)' }),

    refusalOnly('save-public-view', 'SavePublicViewSetting', { enabled: 'false' }, 'switches the public view on any form (C7)'),
]);
