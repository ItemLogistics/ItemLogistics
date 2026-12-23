import { N, type Module } from '../manifest.ts';
import de from './de.json' with { type: 'json' };

// The templates are rows, on a tab of their own that managers have too
export const numbers = {
    key: 'numbers', name: N('Number Templates'), icon: 'bi-123', enabledByDefault: false,
    description: N('Give new clients and items the next number of a template, such as K-0100.'),
    links: [{ label: N('Manage Number Templates'), href: '/Settings?tab=numbers', icon: 'bi-123' }],
    tables: ['NumberTemplates'],
    texts: { de },
} as const satisfies Module;
