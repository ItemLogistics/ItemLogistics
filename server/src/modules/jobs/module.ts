import { N, type Module } from '../manifest.ts';

export const jobs = {
    key: 'jobs', name: N('Job Numbers'), icon: 'bi-hash', enabledByDefault: false,
    description: N('Record a job number when stock goes out, and see every job an item has been used on.'),
} as const satisfies Module;
