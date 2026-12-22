// The Reports page asked in odd ways (#65 step 9): tabs, handlers, filters and paths spelled in another case, unknown,
// empty, repeated or not a value at all. The records are those of the .NET page but for the tabs and the lists of show
// it read as no report or as another list, and for POST; these were recorded again when the page moved. Admin in both
// languages, and anonymous in English for the refusal; what a role may see is in cases/reports.mjs and in the write area
// reports-data. Every case names its route in the route's own spelling, as the path sent may not fit it (lenient, see
// matchCase in lib/cases.mjs).
//
// Also here: HEAD of the page, its alias and its exports (Razor Pages answers HEAD with the GET handler), the alias
// /Reports/Index, and POST /Reports, which no handler takes (status only).
import { withoutCsrf } from '../lib/cases.mjs';
import { FIXTURES as F } from '../lib/fixtures.mjs';
import { REPORT_FINGERPRINT } from './fingerprints.mjs';

const ADMIN = { identities: ['admin'] }, ANONYMOUS = { identities: ['anonymous'], langs: ['en'] };

// One odd request: as the admin the page's fingerprint, anonymous the refusal
const odd = (name, path, more = {}) => {
    const c = { name, path, route: '/Reports', lenient: true, fingerprint: REPORT_FINGERPRINT, ...more };
    return [{ ...c, ...ADMIN }, { ...c, name: `${name}-anonymous`, ...ANONYMOUS }];
};
const page = (name, query, more) => odd(name, `/Reports?${query}`, more);
const checkout = (name, query) => page(`checkout-${name}`, `tab=checkout&${query}`);
// A handler spelled in another case, or two of them: the file it answers with, byte for byte
const file = (name, query, handler) =>
    page(name, query, { route: `/Reports?handler=${handler}`, bytes: true, fingerprint: undefined });
// The file of a client's history, with a show the API reads in its own way
const history = (name, query) =>
    odd(`history-csv-${name}`, `/api/clients/${F.client}/history.csv?${query}`,
        { route: '/api/clients/{id:int}/history.csv', bytes: true, fingerprint: undefined });

const head = (name, path, route) =>
    ({ name: `head-${name}`, method: 'HEAD', path, route, lenient: true, identities: ['anonymous', 'admin'], statusOnly: true });

export default [
    { name: 'reports-index', path: '/Reports/Index', route: '/Reports/Index', fingerprint: REPORT_FINGERPRINT, ...ADMIN },
    { name: 'reports-index-anonymous', path: '/Reports/Index', route: '/Reports/Index', ...ANONYMOUS },
    // The path
    ...odd('path-lower', '/reports'),
    ...odd('path-slash', '/Reports/'),
    ...odd('path-index-upper', '/REPORTS/INDEX', { route: '/Reports/Index' }),
    // The tab
    ...page('tab-unknown', 'tab=foo'),
    ...page('tab-plural', 'tab=checkouts'),
    ...page('tab-title-case', 'tab=Stock'),
    ...page('tab-upper', 'tab=CHECKOUT'),
    ...page('tab-empty', 'tab='),
    ...page('tab-space', 'tab=%20'),
    ...page('tab-leading-space', 'tab=%20lost'),
    ...page('tab-key-upper', 'TAB=lost'),
    ...page('tab-twice', 'tab=lost&tab=stock'),
    ...page('tab-twice-empty', 'tab=&tab=lost'),
    // The handler
    ...file('handler-lower', 'handler=exportcsv', 'ExportCsv'),
    ...file('handler-upper', 'handler=EXPORTLOSTCSV', 'ExportLostCsv'),
    ...file('handler-twice', 'handler=ExportCsv&handler=ExportLostCsv', 'ExportCsv'),
    ...page('handler-unknown', 'handler=Nope'),
    // The filters of the checkout report
    ...checkout('show-lower', 'show=out'),
    ...checkout('show-number', 'show=2'),
    ...checkout('show-list', 'show=Out,Lost'),
    ...checkout('show-twice', 'show=Returned&show=Lost'),
    ...checkout('show-twice-empty', 'show=Out&show='),
    ...checkout('show-number-unknown', 'show=99'),
    ...checkout('show-space', 'show=%20Out'),
    ...checkout('client-text', 'client=abc'),
    ...checkout('client-missing', 'client=999999'),
    ...checkout('client-twice', 'client=1&client=2'),
    ...checkout('client-space', `client=%20${F.client}`),
    ...checkout('client-plus', `client=+${F.client}`),
    ...checkout('from-no-day', 'show=Returned&from=2026-99-99'),
    ...checkout('from-german', 'show=Returned&from=1.2.2026'),
    ...checkout('from-english-time', 'show=Returned&from=1/3/2026%2010:00'),
    ...checkout('to-only', 'show=Returned&to=2026-12-01'),
    ...checkout('overdue-upper', 'overdue=TRUE'),
    ...checkout('overdue-twice', 'overdue=true&overdue='),
    // The other reports
    ...page('jobs-show-list', 'tab=jobs&show=Reusable,Out'),
    ...page('lost-show-title-case', 'tab=lost&show=WrittenOff'),
    ...page('lost-show-twice', 'tab=lost&show=writtenoff&show='),
    ...page('barcodes-show-title-case', 'tab=barcodes&show=Locations'),
    ...page('barcodes-show-twice', 'tab=barcodes&show=locations&show='),
    ...page('barcodes-pick-text', 'tab=barcodes&show=locations&pick=abc'),
    // Two ids are read as one text, "1,2", which is no location (rd-barcodes-location-picked is one id)
    ...page('barcodes-pick-twice', `tab=barcodes&show=locations&pick=${F.locationId}&pick=${F.locationId + 1}`),
    // The client's history
    ...history('unknown', 'show=foo'),
    ...history('number-high', 'show=7'),
    ...history('number-negative', 'show=-1'),
    ...history('number', 'show=1'),
    ...history('lower', 'show=out'),
    ...history('list', 'show=Returned,Lost'),
    ...history('list-out', 'show=Out,Lost'),
    ...history('twice', 'show=Out&show=Lost'),
    ...history('empty', 'show='),
    head('reports', '/Reports', '/Reports'),
    head('reports-index', '/Reports/Index', '/Reports/Index'),
    ...['ExportCsv', 'ExportCheckoutsCsv', 'ExportJobsCsv', 'ExportLostCsv']
        .map(handler => head(handler.toLowerCase(), `/Reports?handler=${handler}`, '/Reports')),
    ...withoutCsrf([{ name: 'post', method: 'POST', path: '/Reports', form: {}, statusOnly: true, langs: ['en'] }]),
];
