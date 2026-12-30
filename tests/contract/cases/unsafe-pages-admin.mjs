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

    refusalOnly('save-internet', 'SaveInternet', { maps: 'false' },
        'saves the switch on any form (C7)'),
    refusalOnly('save-notifications', 'SaveNotifications', { ntfyServer: '', ntfyTopic: '' }, 'saves the settings on any form (C7)'),
    refusalOnly('clear-ntfy-token', 'ClearNtfyToken', {}, 'clears the token on any request (C7)'),

    post('save-https', 'SaveHttps', { httpsEnabled: 'false', httpsPort: '443' }, { partial: proxyLock }),
    post('save-lets-encrypt-no-domain', 'SaveLetsEncrypt', { leEnabled: 'true', leDomain: '', leEmail: '' }, { partial: proxyLock }),
    post('clear-https-cert', 'ClearHttpsCert', {}, { partial: proxyLock }),

    post('toggle-module-unknown', 'ToggleModule', { key: 'nope', enabled: 'false' }),
    post('toggle-module-none', 'ToggleModule', {}, { identities: ADMIN }),
    // The settings of a module: a value outside the limits, an unknown module, one without a form
    post('save-module-forecast-wrong', 'SaveModule', { key: 'forecast', windowDays: '0' }),
    post('save-module-cost-long', 'SaveModule', { key: 'cost', currency: '<b>CHF</b>' }, { identities: ADMIN }),
    post('save-module-kits-wrong', 'SaveModule', { key: 'kits', reconcileEnabled: 'false', mode: 'other' }, { identities: ADMIN }),
    post('save-module-none', 'SaveModule', {}, { identities: ADMIN }),
    post('save-module-unknown', 'SaveModule', { key: 'nope' }, { identities: ADMIN }),
    post('save-module-no-form', 'SaveModule', { key: 'email', host: 'mail.example.test' }, { identities: ADMIN }),
    // While the module is off a form that is right is a 404 also for Admin, so nothing is saved
    post('save-module-cost-off', 'SaveModule', { key: 'cost', currency: 'X' }, { module: 'cost', offOnly: true, identities: ADMIN }),
    post('save-module-forecast-off', 'SaveModule', { key: 'forecast', windowDays: '45' }, { module: 'forecast', offOnly: true, identities: ADMIN }),
    post('save-module-kits-off', 'SaveModule', { key: 'kits', reconcileEnabled: 'true', mode: 'used' }, { module: 'kits', offOnly: true, identities: ADMIN }),
    post('save-module-services-off', 'SaveModule', { key: 'services', name: 'Sub Services' }, { module: 'services', offOnly: true, identities: ADMIN }),
    post('save-module-asset-number-off', 'SaveModule', { key: 'asset-number', name: 'Label' }, { module: 'asset-number', offOnly: true, identities: ADMIN }),
    post('save-module-machines-off', 'SaveModule', { key: 'machines', ask: 'true' }, { module: 'machines', offOnly: true, identities: ADMIN }),
    post('save-module-seals-off', 'SaveModule', { key: 'seals', note: 'Call the office' }, { module: 'seals', offOnly: true, identities: ADMIN }),
    post('save-module-scan-views-off', 'SaveModule', { key: 'scan-views', returns: 'check' }, { module: 'scan-views', offOnly: true, identities: ADMIN }),
    post('save-module-lookup-off', 'SaveModule', { key: 'lookup', openlibrary: 'true' }, { module: 'lookup', offOnly: true, identities: ADMIN }),
    post('save-module-search-off', 'SaveModule', { key: 'search', closed: 'true' }, { module: 'search', offOnly: true, identities: ADMIN }),
    post('save-module-sds-off', 'SaveModule', { key: 'sds', pubchem: 'true' }, { module: 'sds', offOnly: true, identities: ADMIN }),

    // No file: refused before the database is touched.
    post('restore-backup-empty', 'RestoreBackup', {}, { partial: 'a backup file replaces the whole database (C7)' }),

    refusalOnly('save-public-view', 'SavePublicViewSetting', { enabled: 'false' }, 'switches the public view on any form (C7)'),
]);
