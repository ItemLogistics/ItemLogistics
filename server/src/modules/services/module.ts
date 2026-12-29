import { N, type Module } from '../manifest.ts';
import de from './de.json' with { type: 'json' };

// "service" is the word of the code: a "contract" is what the tests in tests/contract hold. The rules are in stock/services.ts
export const services = {
    key: 'services', name: N('Contracts'), icon: 'bi-file-earmark-text', enabledByDefault: false,
    description: N('Keep what is agreed with a client, such as maintenance, software updates or response times. The matching entry can be chosen at a checkout.'),
    tables: ['ClientServices'],
    form: {
        name: {
            type: 'text', key: 'module.services.name', label: N('Name of the module in the menu'), default: '', max: 40,
            hint: N('It is shown under this name in every language. If the field is empty, it is called "Contracts".'),
        },
    },
    texts: { de },
} as const satisfies Module;
