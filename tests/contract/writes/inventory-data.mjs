// Phase B, the Inventory page over the rows of lib/inventory-fixtures.mjs (#65 step 10h): page fingerprints of the list, its
// search and filter, the message in the address and an opened item, for every role in both languages, and with each
// module off that the page asks about; and each state, kind and order the address can ask for (#199). Every case only reads. The list of all items is long, so the other cases ask for
// the category of the rows. What odd addresses give is in cases/inventory-page.mjs.
import { HOSTILE } from '../lib/data-fixtures.mjs';
import { INVENTORY as I, setUpInventory } from '../lib/inventory-fixtures.mjs';

const ROLES = ['admin', 'manager', 'viewer', 'staff'], LANGS = ['de', 'en'];
const q = encodeURIComponent;
const SHELF = `category=${I.category.shelf}`;
const get = (name, query, identities = ROLES, more = {}) => identities.flatMap(identity => LANGS.map(lang => ({
    name: `id-${name}-${identity}-${lang}`, method: 'GET', path: `/Inventory${query && `?${query}`}`, identity, lang,
    fingerprint: { keepYear: 2099 }, ...more,
})));

export const setUp = setUpInventory;

export default [
    ...get('all', ''),
    ...get('category', SHELF),
    ...get('category-hostile', `category=${I.category.hostile}`),
    // An unreadable category is none
    ...get('category-text', 'category=abc'),

    // The search: in the name, SKU, place, description, category and tags
    ...get('search', 'q=cable'),
    ...get('search-and-category', `q=RACK&${SHELF}`),
    ...get('search-umlaut-upper', `q=${q('ÖL')}`),
    ...get('search-umlaut-lower', `q=${q('öl')}`, ['admin']),
    ...get('search-description', 'q=quokka', ['admin']),
    ...get('search-tag', 'q=i-alpha', ['admin']),
    ...get('search-category-name', `q=${q('shelf goods')}&${SHELF}`, ['admin']),
    ...get('search-other-category', `q=${q('i tagged')}&category=${I.category.hostile}`, ['admin']),
    ...get('search-wildcards', `q=${q('%')}`, ['admin']),
    ...get('search-blank', `q=${q('  ')}&${SHELF}`, ['admin']),
    ...get('search-hostile', `q=${q(HOSTILE.attribute)}`, ['admin']),
    ...get('search-nothing', 'q=nothing+at+all'),

    // The state, the kind and the order; what nobody knows is none
    ...['low', 'exp', 'lost', 'check', 'out', 'free', 'late', 'maint'].flatMap(state => get(`state-${state}`, `${SHELF}&state=${state}`, ['admin'])),
    ...['reusable', 'consumable', 'kit'].flatMap(type => get(`type-${type}`, `${SHELF}&type=${type}`, ['admin'])),
    ...['name', 'type', 'cat', 'sku', 'loc', 'qty', 'av', 'min', 'exp', 'st'].flatMap(key =>
        ['', '-'].flatMap(down => get(`sort-${key}${down && '-down'}`, `${SHELF}&sort=${down}${key}`, ['admin']))),
    ...get('all-filters', `q=RACK&${SHELF}&state=out&type=reusable&sort=-qty`),
    ...get('state-nothing', `${SHELF}&state=lost&type=kit`, ['admin', 'viewer']),
    ...get('state-unknown', `${SHELF}&state=Low&type=kits&sort=price`, ['admin']),
    ...get('state-off-maintenance', `${SHELF}&state=maint`, ['admin'], { moduleOff: 'maintenance' }),

    ...get('open', `open=${I.open}&${SHELF}`),

    // The message of an import or a refused delete
    ...get('result-ok', `q=nothing+at+all&importResult=${q('ok:3 items: imported')}`),
    ...get('result-warn', `q=nothing+at+all&importResult=${q('warn:2 imported, 1 failed. Row 4: too few columns.')}`),
    ...get('result-error', `q=nothing+at+all&importResult=${q('error:Item not found.')}`),
    ...get('result-no-colon', `q=nothing+at+all&importResult=${q('just a text')}`, ['admin']),
    ...get('result-html', `q=nothing+at+all&importResult=${q('ok:<b>bold</b>')}`, ['admin', 'viewer']),
    ...get('result-empty', 'q=nothing+at+all&importResult=', ['admin']),

    // A module off
    ...['kits', 'sds', 'lookup', 'numbers'].flatMap(moduleOff => get(`off-${moduleOff}`, SHELF, ROLES, { moduleOff })),
];
