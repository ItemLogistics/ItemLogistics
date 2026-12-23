// The Admin-only page handlers of the Settings page that change the configuration: the general tab, connections,
// notifications, HTTPS, modules, the database restore and the public view. Where a form can be
// refused before anything is saved, Admin gets such a form (a time zone or address that is none, an unknown module,
// no file); a contract run has a reverse proxy in front (app.sh), so the HTTPS forms stop at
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
const proxyLock = 'the lock of the reverse proxy; what the form does without one is in writes/settings-network.mjs';

export default withoutCsrf([
    post('save-general-bad-zone', 'SaveGeneral', { timeZoneId: 'Mars/Olympus_Mons' }),
    post('save-public-base-url-bad', 'SavePublicBaseUrl', { publicBaseUrl: 'ftp://inventory.example.test' }),

    refusalOnly('save-internet', 'SaveInternet', { maps: 'false', updates: 'false' },
        'saves the switches on any form (C7)'),
    refusalOnly('save-notifications', 'SaveNotifications', { ntfyServer: '', ntfyTopic: '' }, 'saves the settings on any form (C7)'),
    refusalOnly('clear-ntfy-token', 'ClearNtfyToken', {}, 'clears the token on any request (C7)'),

    post('save-https', 'SaveHttps', { httpsEnabled: 'false', httpsPort: '443' }, { partial: proxyLock }),
    post('save-lets-encrypt-no-domain', 'SaveLetsEncrypt', { leEnabled: 'true', leDomain: '', leEmail: '' }, { partial: proxyLock }),
    post('clear-https-cert', 'ClearHttpsCert', {}, { partial: proxyLock }),

    post('toggle-module-unknown', 'ToggleModule', { key: 'nope', enabled: 'false' }),
    post('toggle-module-none', 'ToggleModule', {}, { identities: ADMIN }),
    refusalOnly('save-cost-settings', 'SaveCostSettings', { currency: '' }, 'saves the currency on any form (C7)'),
    refusalOnly('save-forecast-settings', 'SaveForecastSettings', { windowDays: '0' }, 'saves the window on any form (C7)'),
    refusalOnly('save-kits-settings', 'SaveKitsSettings', { reconcileEnabled: 'false' }, 'saves the settings on any form (C7)'),
    // While its module is off each is a 404 also for Admin, so nothing is saved
    post('save-cost-settings-off', 'SaveCostSettings', { currency: 'X' }, { module: 'cost', offOnly: true, identities: ADMIN }),
    post('save-forecast-settings-off', 'SaveForecastSettings', { windowDays: '45' }, { module: 'forecast', offOnly: true, identities: ADMIN }),
    post('save-kits-settings-off', 'SaveKitsSettings', { reconcileEnabled: 'true' }, { module: 'kits', offOnly: true, identities: ADMIN }),

    // No file: refused before the database is touched.
    post('restore-backup-empty', 'RestoreBackup', {}, { partial: 'a backup file replaces the whole database (C7)' }),

    refusalOnly('save-public-view', 'SavePublicViewSetting', { enabled: 'false' }, 'switches the public view on any form (C7)'),
]);
