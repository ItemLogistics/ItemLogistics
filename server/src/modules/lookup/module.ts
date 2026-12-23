import { N, type Module } from '../manifest.ts';
import de from './de.json' with { type: 'json' };

const service = <K extends string>(key: K, label: string, hint: string) => ({ type: 'switch', key, label, hint, default: true, off: 'false' }) as const;

export const lookup = {
    key: 'lookup', name: N('Online Product Lookup'), icon: 'bi-search', enabledByDefault: true,
    description: N('Look up barcodes in public product databases and show product pictures from them.'),
    // The services, each with the host it is asked at and the domain a redirect may lead to; PubChem is in the manifest of sds
    form: {
        openlibrary: service('privacy.lookup.openlibrary', 'Open Library', 'openlibrary.org, *.openlibrary.org'),
        upcitemdb: service('privacy.lookup.upcitemdb', 'UPC Item DB', 'api.upcitemdb.com, *.upcitemdb.com'),
        openfoodfacts: service('privacy.lookup.openfoodfacts', 'Open Food Facts', 'world.openfoodfacts.org, *.openfoodfacts.org'),
    },
    panel: true, // what the services get, and the saved lookups
    scripts: ['/js/settings-lookups.js'],
    connections: [
        { name: N('Online Product Lookup'), servers: 'Open Library', hosts: ['openlibrary.org'], switch: 'openlibrary' },
        { name: N('Online Product Lookup'), servers: 'UPC Item DB', hosts: ['api.upcitemdb.com'], switch: 'upcitemdb' },
        { name: N('Online Product Lookup'), servers: 'Open Food Facts', hosts: ['world.openfoodfacts.org'], switch: 'openfoodfacts' },
        // Stored pictures load as long as the module is on
        { name: N('Product pictures'), servers: N('picture servers'), hosts: [] },
    ],
    tables: ['ProductMetadata', 'LookupCache'],
    texts: { de },
} as const satisfies Module;
