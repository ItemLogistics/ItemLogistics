import { N, type Module } from '../manifest.ts';
import de from './de.json' with { type: 'json' };

export const jobs = {
    key: 'jobs', name: N('Job Numbers'), icon: 'bi-hash', enabledByDefault: false,
    description: N('Record a job number when stock goes out, and see every job an item has been used on.'),
    texts: { de },
} as const satisfies Module;
