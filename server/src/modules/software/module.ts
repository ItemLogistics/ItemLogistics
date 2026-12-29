import { N, type Module } from '../manifest.ts';
import de from './de.json' with { type: 'json' };

/** Software and licences on devices (#459). The rules are in stock/software.ts */
export const software = {
    key: 'software', name: N('Software'), icon: 'bi-pc-display', enabledByDefault: false,
    description: N('Keep which software and licences are on which device, and be reminded before they end. Settings > Categories says which devices can have software.'),
    tables: ['SoftwareEntries', 'DeviceSoftware'],
    texts: { de },
} as const satisfies Module;
