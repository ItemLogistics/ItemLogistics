import { N, type Module } from '../manifest.ts';
import de from './de.json' with { type: 'json' };

// The number itself is a column of the pieces (stock/asset-number.ts); it stays while the module is off, and nothing shows it
export const assetNumber = {
    key: 'asset-number', name: N('Additional Number'), icon: 'bi-tag', enabledByDefault: false,
    description: N('Give pieces with a serial number one more number, such as the inventory number of your bookkeeping. A scan and the search find the piece by it.'),
    form: {
        name: {
            type: 'text', key: 'module.asset-number.name', label: N('Name of the number'), default: '', max: 40,
            hint: N('It is shown under this name in every language. If the field is empty, it is called "Inventory number".'),
        },
    },
    texts: { de },
} as const satisfies Module;
