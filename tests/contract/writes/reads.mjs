// Phase B, second area (#65 step 7c), right after pages-data (#65 step 8), whose rows are gone again when it ends: the
// GET cases that read every row of a table, so that they see the seed and the write fixtures only, before any later
// area changes a row: the valuation and the forecast (with the window set per case), the Public API's list, search and
// by-SKU, and the vendor list and search. The rows are those of lib/api-fixtures.mjs (names in every case and script,
// costs and movements relative to the run's clock) beside all others. The valuation and forecast records keep the
// numbers as the server wrote them (exactNumbers: "240.00" against "240", the digits of a double). A v1 GET touches
// ApiKeys.LastUsedAt only, which no record holds.
import { SORT_BIN, VENDOR_DOMAIN } from '../lib/api-fixtures.mjs';

const get = (name, path, more = {}) => ({ name, method: 'GET', path, identity: 'manager', ...more });
const v1 = (name, query) => get(name, `/api/v1/consumables${query}`, { route: '/api/v1/consumables', identity: 'apikey' });
const sku = (name, value) => get(name, `/api/v1/consumables/by-sku/${encodeURIComponent(value)}`,
    { route: '/api/v1/consumables/by-sku/{sku}', identity: 'apikey' });
const q = text => `?q=${encodeURIComponent(text)}`;
const WINDOW = 'module.forecast.windowdays';

export default [
    get('valuation', '/api/cost/valuation', { exactNumbers: true }),
    // The German name of the items without a category, which joins the category named Uncategorized only in English
    get('valuation-de', '/api/cost/valuation', { lang: 'de', exactNumbers: true }),

    // No window set: 30 days
    get('forecast', '/api/forecast', { exactNumbers: true }),
    get('forecast-window-30', '/api/forecast', { setting: { [WINDOW]: '30' }, exactNumbers: true }),
    get('forecast-window-7', '/api/forecast', { setting: { [WINDOW]: '7' }, exactNumbers: true }),
    get('forecast-window-spaces', '/api/forecast', { setting: { [WINDOW]: ' 14 ' }, exactNumbers: true }),
    get('forecast-window-text', '/api/forecast', { setting: { [WINDOW]: 'abc' }, exactNumbers: true }),

    // The names in the order of the server's culture (none in CI: invariant), and what q matches with OrdinalIgnoreCase
    v1('v1-list-names', q(SORT_BIN)),
    v1('v1-list-q-spaces', q(`  ${SORT_BIN.toLowerCase()}  `)),
    v1('v1-list-q-case', q('APPLE')),
    v1('v1-list-q-sharp-s', q('strasse')),
    v1('v1-list-q-dotless-i', q('ILIK')),
    v1('v1-list-q-dotted-i', q('izmir')),
    v1('v1-list-q-kelvin', q('kelvin')),
    v1('v1-list-q-digits', q('bolts')),
    v1('v1-list-low', `${q(SORT_BIN)}&lowStock=true`),
    v1('v1-list-not-low', `${q(SORT_BIN)}&lowStock=false`),
    v1('v1-list-low-all', '?lowStock=true'),
    v1('v1-list-all', ''),
    // The first item by name with that SKU decides: a reusable, so not found
    sku('v1-by-sku-shared', 'A-SHARED'),
    sku('v1-by-sku-umlaut', 'A-Ä-1'),
    sku('v1-by-sku-umlaut-case', 'a-ä-1'),

    get('vendor-list', '/api/vendors'),
    get('vendor-search-names', `/api/vendors/search${q(VENDOR_DOMAIN)}`, { route: '/api/vendors/search' }),
    get('vendor-search-case', `/api/vendors/search${q('APPLE')}`, { route: '/api/vendors/search' }),
    get('vendor-search-umlaut', `/api/vendors/search${q('äpfel')}`, { route: '/api/vendors/search' }),
    get('vendor-search-phone', `/api/vendors/search${q('7654')}`, { route: '/api/vendors/search' }),
    get('vendor-search-email', `/api/vendors/search${q('MIXED.case@')}`, { route: '/api/vendors/search' }),
    get('vendor-search-blank', `/api/vendors/search${q('  ')}`, { route: '/api/vendors/search' }),
];
