import { N, type Module } from '../manifest.ts';
import de from './de.json' with { type: 'json' };

export const sds = {
    key: 'sds', name: N('Safety Data Sheets'), icon: 'bi-eyedropper', enabledByDefault: false,
    description: N('Look up chemical hazard data (GHS) for items from PubChem and keep it on file.'),
    // The service, with the host it is asked at and the domain a redirect may lead to (../lookup/switches.ts)
    form: {
        pubchem: {
            type: 'switch', key: 'privacy.lookup.pubchem', label: 'PubChem', hint: 'pubchem.ncbi.nlm.nih.gov, *.ncbi.nlm.nih.gov', default: true, off: 'false',
        },
    },
    panel: true, // what PubChem gets, the sheets, the saved lookups
    scripts: ['/js/settings-lookups.js', '/js/settings-sds.js'],
    connections: [{ name: N('Safety Data Sheets'), servers: 'PubChem', hosts: ['pubchem.ncbi.nlm.nih.gov'], switch: 'pubchem' }],
    tables: ['SafetyDataSheets'],
    texts: { de },
} as const satisfies Module;
