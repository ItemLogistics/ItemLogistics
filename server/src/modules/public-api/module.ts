import { N, type Module } from '../manifest.ts';

export const api = {
    key: 'api', name: N('Public API'), icon: 'bi-key', enabledByDefault: false,
    description: N('Let other systems read consumable stock and record usage over a keyed REST API.'),
    panel: true, // the keys
    scripts: ['/js/settings-apikeys.js'],
    tables: ['ApiKeys'],
} as const satisfies Module;
