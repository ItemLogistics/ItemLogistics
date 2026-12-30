// The page fingerprints of phase A (#65 step 8, lib/fingerprint.mjs): the whole page, scripts and attributes included,
// split into the frame (expected/shells/) and what a page puts into it (expected/fragments/), recorded from .NET so that
// the pages Node writes later can be compared token by token.
//   - /Error as every identity in both languages: the frame of every role, signed in and not (also with the modules
//     jobs, lookup and numbers off, modules.json)
//   - the pages that move to Node in step 8, as far as a contract run shows them (the forgot page needs mail, it is in
//     writes/signin-brake.mjs; the first-run page is recorded by first-admin.mjs before the first admin exists)
//   - Reports and its tabs, the page of step 9, with the reports' masks (REPORT_FINGERPRINT); what more rows and the
//     filters show is in the write areas reports-*, what odd queries show in reports-odd.mjs
//   - Clients and the Terminal, the pages of step 10f
//   - Settings, each tab as every role that opens it and each module section, the page of step 11, on the rows and
//     settings of the base seed. In the write areas: the network tab as installed, without a proxy, and its saved values
//     (settings-network), the users tab with suspended users and the categories tab with a category whose items need a
//     location (pages-data)
//   - every other page with the frame, its body as a hash only (bodyHashOnly): it shows that the frame leaves the body
//     alone; the later steps read the body when they move the page
// Pages without the frame are fingerprinted whole: a template that never calls layout()
// (server/src/pages/; cases.test.mjs checks the list).
import { SIGNED_IN } from '../lib/identities.mjs';

const ANON = ['anonymous'];
const fp = (name, path, more = {}) => ({ name, path, fingerprint: true, ...more });
const hashOnly = (name, path, identities = SIGNED_IN, more = {}) =>
    ({ name, path, identities, fingerprint: { bodyHashOnly: true, ...more } });

const REPORT_TABS = ['checkout', 'lost', 'inventory', 'kits', 'reconcile', 'jobs', 'maintenance', 'expiry', 'barcodes',
    'activity', 'valuation', 'forecast'];
const SETTINGS_TABS = ['general', 'users', 'network', 'certificates', 'publicview', 'database', 'notifications', 'modules', 'categories',
    'tags', 'conditions', 'locations', 'numbers', 'vendors', 'info'];
const SECTIONS = ['sds', 'cost', 'maintenance', 'forecast', 'kits', 'email', 'webhooks', 'api', 'numbers', 'services', 'asset-number', 'machines', 'seals', 'scan-views', 'lookup', 'search', 'audit'];
// The reports count from the day of the run: the times, the dates of rows set relative to it and what is still out
// (lib/report-masks.mjs)
export const REPORT_FINGERPRINT = { maskTimes: true, maskDays: true, relative: ['jobs-duration', 'jobs-total', 'days-out'] };
// How long the history of the run is, how large, and its last entry
const AUDIT_FACTS = ['audit-entries', 'audit-size', 'audit-last'];
// The time zones of the general tab come from the machine, labelled and ordered by the offset of the day; the users tab
// shows the last sign-ins of the run, the network tab the port the app listens on
const SETTINGS_FINGERPRINT = { general: { dropOptions: 'timeZoneId' }, users: { maskTimes: true }, network: { maskPort: true } };
// The roles that open Reports and Settings; staff is sent to the Terminal
const READERS = ['admin', 'manager', 'viewer'];

export default [
    fp('error', '/Error'),
    // The seed's checkout grows a day older every day and the activity rows of the run's sign-ins carry its date
    // without a year, so the times are masked (maskTimes, lib/fingerprint.mjs)
    fp('dashboard', '/', { identities: ['anonymous', ...SIGNED_IN], fingerprint: { maskTimes: true } }),
    fp('public', '/Public', { identities: ['anonymous', 'admin'], fingerprint: { whole: true } }),
    fp('user-guide', '/UserGuide', { identities: ['anonymous', 'admin', 'staff'] }),
    // My Account (#13): what staff may see of it; mail is not set up, so it lists no switches (those: writes/page-config.mjs)
    fp('account', '/Account'),
    fp('offline', '/Offline', { identities: ['anonymous', 'admin'], fingerprint: { whole: true } }),
    fp('login', '/Auth/Login', { identities: ['anonymous', 'admin'] }),
    // The sign-in page as a signed-in user is sent on; the return address decides where to (local only)
    fp('login-return', '/Auth/Login?returnUrl=/Reports', { identities: ['admin'] }),
    fp('login-return-foreign', '/Auth/Login?returnUrl=https://example.org/', { identities: ['admin'] }),
    fp('login-return-upper', '/Auth/Login?ReturnUrl=/Reports', { identities: ['admin'] }),
    fp('login-return-tilde', '/Auth/Login?returnUrl=~/Reports', { identities: ['admin'] }),
    // The message the sign-in page shows after a reset, written into the page as text
    fp('login-success', `/Auth/Login?success=${encodeURIComponent('<b>Passwort geändert</b> & fertig')}`, { identities: ANON }),
    fp('reset-password', '/Auth/ResetPassword', { identities: ANON }),
    fp('reset-password-token', '/Auth/ResetPassword?token=not-a-real-token', { identities: ANON }),
    // Has no frame; staff is the role it is made for
    fp('terminal', '/Terminal', { identities: ['admin', 'manager', 'staff'], fingerprint: { whole: true } }),
    // More of it: cases/inventory-page.mjs and writes/inventory-data.mjs
    fp('inventory', '/Inventory', { identities: SIGNED_IN }),
    // The Clients page (step 10f): the list as every role sees it, a search that finds one and one that finds nobody, a
    // text the page writes back, and a client whose window opens with the page. Hostile texts: writes/pages-data.mjs
    fp('clients', '/Clients'),
    fp('clients-alias', '/Clients/Index', { identities: ['viewer'] }),
    fp('clients-search', '/Clients?q=aDA', { identities: READERS }),
    fp('clients-search-number', '/Clients?q=c-0001&open=1', { identities: ['staff'] }),
    fp('clients-search-none', `/Clients?q=${encodeURIComponent('"><b>niemand</b>')}`, { identities: ['admin'] }),
    fp('clients-search-blank', '/Clients?q=%20%20', { identities: ['admin'] }),
    fp('clients-open-text', '/Clients?open=abc&q=', { identities: ['admin'] }),
    // The prepared orders (#454): their module is off in the seed, which has none. More: writes/orders.mjs
    fp('orders', '/Orders'),
    // The same for the contracts of the clients (#461): writes/services.mjs
    fp('services', '/Services'), fp('services-alias', '/Services/Index', { identities: ['viewer'] }),
    // The same for the software and the licences (#459): writes/software.mjs
    fp('software', '/Software'), fp('software-alias', '/Software/Index', { identities: ['viewer'] }),
    fp('reports', '/Reports', { identities: READERS, fingerprint: REPORT_FINGERPRINT }),
    ...REPORT_TABS.map(tab => fp(`reports-${tab}`, `/Reports?tab=${tab}`, { identities: READERS, fingerprint: REPORT_FINGERPRINT })),
    fp('settings', '/Settings', { identities: READERS }),
    ...SETTINGS_TABS.map(tab => fp(`settings-${tab}`, `/Settings?tab=${tab}`, { identities: READERS, fingerprint: SETTINGS_FINGERPRINT[tab] ?? true })),
    ...SECTIONS.map(s => fp(`settings-modules-${s}`, `/Settings?tab=modules&section=${s}`, { identities: ['admin'], fingerprint: s === 'audit' ? { maskIds: AUDIT_FACTS } : true })),
];
