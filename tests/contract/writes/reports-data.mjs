// Phase B, the Reports page over the rows of lib/report-fixtures.mjs (#65 step 9): page fingerprints of every tab for the
// three roles that open it, in both languages; what the filters show, as the admin (a role changes no filter); the page
// with a module off, for each role; and two tabs behind a module or a role, spelled in upper case. Every case only
// reads. The activity tab is asked for periods with rows of the fixtures only, as the log also holds the run's sign-ins.
import { REPORT_FINGERPRINT } from '../cases/fingerprints.mjs';
import { HOSTILE } from '../lib/data-fixtures.mjs';
import { JOB, R, URL_SIGNS, setUpReports } from '../lib/report-fixtures.mjs';

const READERS = ['admin', 'manager', 'viewer'], ADMIN = ['admin'], LANGS = ['de', 'en'];
const q = encodeURIComponent;
// A text the page writes back into a field and into the address of the download
const ODD_TEXT = `${HOSTILE.attribute} ${URL_SIGNS}`;
const get = (name, query, identities = ADMIN, more = {}) => identities.flatMap(identity => LANGS.map(lang => ({
    name: `rd-${name}-${identity}-${lang}`, method: 'GET', path: `/Reports${query && `?${query}`}`, identity, lang,
    fingerprint: REPORT_FINGERPRINT, ...more,
})));
// One tab, with the filter ask under a name of its own
const tab = (name, filter = {}, identities, more) =>
    get([name, filter.name].filter(Boolean).join('-'), [`tab=${name}`, filter.ask].filter(Boolean).join('&'), identities, more);
const filters = (name, asks) => Object.entries(asks).flatMap(([key, ask]) => tab(name, { name: key, ask }));

export const setUp = setUpReports;

export default [
    // Every tab
    ...get('page', '', READERS),
    ...['checkout', 'lost', 'inventory', 'kits', 'reconcile', 'jobs', 'maintenance', 'expiry', 'barcodes', 'valuation', 'forecast']
        .flatMap(name => tab(name, {}, READERS)),
    ...tab('activity', { name: 'actions', ask: 'from=2026-06-15&to=2026-06-15' }, READERS),
    // The twelve months of 2025 as the page writes them, the one record that keeps their names
    ...tab('expiry', { name: 'months' }, ADMIN, { fingerprint: { ...REPORT_FINGERPRINT, keepYear: 2025 } }),

    ...filters('checkout', {
        all: 'show=All&from=', out: 'show=Out', returned: 'show=Returned', lost: 'show=Lost&from=', 'written-off': 'show=WrittenOff&from=',
        used: 'show=Used', people: 'show=People', 'in-check': 'show=InCheck', installed: 'show=Installed', client: `client=${R.client.zoe}`, 'client-returned': `show=Returned&client=${R.client.history}&from=`,
        text: 'q=drill', 'text-job': `q=${q(JOB.out)}`, 'text-signs': `q=${q(ODD_TEXT)}`, 'text-nothing': 'q=nothing+at+all',
        'from-to': 'show=Returned&from=2026-05-03&to=2026-05-08', from: 'show=Returned&from=2026-05-18', to: 'show=Returned&to=2026-05-02&from=',
        overdue: 'overdue=true',
    }),
    ...filters('jobs', {
        reusable: 'show=Reusable', consumed: 'show=Used', out: 'show=Out', returned: 'show=Returned', lost: 'show=Lost', 'written-off': 'show=WrittenOff',
        client: 'client=zoe', 'client-number': 'client=Q-C-1', job: `job=${JOB.spreadsheetLower}`, unused: `job=${JOB.unused}`, gone: `job=${JOB.gone}`,
        hostile: `job=${q(JOB.hostile)}&client=${q(ODD_TEXT)}&item=${q(ODD_TEXT)}`, item: 'item=drill', 'item-gone': 'item=deleted',
    }),
    ...filters('lost', {
        'written-off': 'show=writtenoff', 'written-off-march': 'show=writtenoff&from=2026-03-29&to=2026-03-29',
        'written-off-october': 'show=writtenoff&from=2026-10-25&to=2026-10-25', 'written-off-from': 'show=writtenoff&from=2026-10-26',
        'written-off-to': 'show=writtenoff&to=2026-03-28', 'written-off-none': 'show=writtenoff&from=2026-05-01&to=2026-05-02',
    }),
    // No piece has a serial number yet: without the button for their labels, and what their address says then (writes/units.mjs has some)
    ...filters('barcodes', { serials: 'show=serials', locations: 'show=locations', 'location-picked': `show=locations&pick=${R.location.apple}` }),
    ...filters('activity', {
        march: 'from=2026-03-29&to=2026-03-29', june: 'from=2026-06-10&to=2026-06-10', october: 'from=2026-10-25&to=2026-10-25',
        none: 'from=2026-06-12&to=2026-06-12', one: 'from=2026-03-28&to=2026-03-28',
        from: 'from=2099-06-01', 'from-one': 'from=2099-06-02', to: 'to=2026-03-29', 'to-one': 'to=2026-03-28',
    }),

    // A module off: its tab falls back to the stock report, its entry leaves the menu
    ...[['kits', 'kits'], ['kits', 'reconcile'], ['jobs', 'jobs'], ['maintenance', 'maintenance'], ['cost', 'valuation'], ['forecast', 'forecast']]
        .flatMap(([moduleOff, name]) => tab(name, { name: 'off' }, READERS, { moduleOff })),
    // In upper case the tab is none of today's tabs, whatever the module and the role
    ...get('jobs-upper-off', 'tab=JOBS', READERS, { moduleOff: 'jobs' }),
    ...get('valuation-upper', 'tab=VALUATION', READERS),
];
