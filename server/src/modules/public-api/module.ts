import { N, type Module } from '../manifest.ts';
import de from './de.json' with { type: 'json' };

export const api = {
    key: 'api', name: N('Public API'), icon: 'bi-key', enabledByDefault: false,
    description: N('Let other systems read consumable stock and record usage over a keyed REST API.'),
    panel: true, // the keys
    scripts: ['/js/settings-apikeys.js'],
    tables: ['ApiKeys'],
    texts: { de },
} as const satisfies Module;
