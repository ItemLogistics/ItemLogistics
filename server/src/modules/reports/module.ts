import { N, type Module } from '../manifest.ts';

export const reports = {
    key: 'reports', name: N('Reports'), icon: 'bi-bar-chart', enabledByDefault: true,
    description: N('Reports on stock, checkouts, lost and written-off items, jobs, expiry, maintenance and the activity log, with printing and CSV export. The list of kits waiting to be reconciled is part of it.'),
} as const satisfies Module;
