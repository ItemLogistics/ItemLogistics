import { N, type Module } from '../manifest.ts';

export const sds = {
    key: 'sds', name: N('Safety Data Sheets'), icon: 'bi-eyedropper', enabledByDefault: false,
    description: N('Look up chemical hazard data (GHS) for items from PubChem and keep it on file.'),
    // On the card "Connections to the internet" (../lookup/switches.ts)
    own: {
        pubchem: { type: 'switch', key: 'privacy.lookup.pubchem', label: 'PubChem', hint: 'pubchem.ncbi.nlm.nih.gov, *.ncbi.nlm.nih.gov', default: true, off: 'false' },
    },
    panel: true, // the sheets
    scripts: ['/js/settings-modules.js'],
    connections: [{ name: N('Safety Data Sheets'), servers: 'PubChem', hosts: ['pubchem.ncbi.nlm.nih.gov'], switch: 'pubchem' }],
    tables: ['SafetyDataSheets'],
} as const satisfies Module;
