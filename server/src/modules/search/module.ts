import { N, type Module } from '../manifest.ts';
import de from './de.json' with { type: 'json' };

const covers = <K extends string>(key: K, on: boolean, label: string, hint: string) =>
    ({ type: 'switch', key, label, hint, default: on, off: 'false' }) as const;

export const search = {
    key: 'search', name: N('Full-text search'), icon: 'bi-search-heart', enabledByDefault: true,
    description: N('Find items by several words in any order, by parts of words and without umlauts and accents, the best match first. Name, SKU, location, description, category and tags are always searched.'),
    // What else is searched. A switch that needs a module is not shown and does nothing while that one is off
    form: {
        product: { ...covers('module.search.product', true, N('Product data'), N('Manufacturer, name and description from the online product lookup.')), needs: 'lookup' },
        hazard: { ...covers('module.search.hazard', true, N('Hazardous materials'), N('Chemical name and CAS number.')), needs: 'sds' },
        serials: covers('module.search.serials', true, N('Serial numbers'), N('The serial numbers of single pieces.')),
        checkouts: covers('module.search.checkouts', true, N('Current checkouts'), N('Who has the item now, the job number and the note.')),
        closed: covers('module.search.closed', false, N('Closed checkouts'), N('The same of returned and written-off checkouts, in a group of its own below the items.')),
        log: covers('module.search.log', false, N('Activity log'), N('Entries of the activity log, in a group of its own, for everyone who may open the activity report.')),
        similar: covers('module.search.similar', true, N('Similar words when nothing is found'), N('Finds an item in spite of a typing mistake.')),
    },
    tables: ['SearchItems', 'SearchCheckouts', 'SearchLog', 'SearchState', 'SearchQueue'],
    texts: { de },
} as const satisfies Module;
