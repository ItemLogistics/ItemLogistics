import { N, type Module } from '../manifest.ts';

export const reports = {
    key: 'reports', name: N('Reports'), icon: 'bi-bar-chart', enabledByDefault: true,
    description: N('Reports on stock, checkouts, lost and written-off items, jobs, expiry, maintenance and the activity log, with printing and CSV export. The barcode label sheet and the list of kits waiting to be reconciled are part of it.'),
} as const satisfies Module;
