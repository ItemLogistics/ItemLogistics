import { N, type Module } from '../manifest.ts';

export const kits = {
    key: 'kits', name: N('Kits & Bundles'), icon: 'bi-box-seam', enabledByDefault: false,
    description: N('Group items into kits that can be checked out, used, or restocked all at once.'),
    form: {
        reconcileEnabled: {
            type: 'switch', key: 'module.kits.reconcile', label: N('Reconcile consumables at check-in'), default: false, off: null,
            hint: N('When a kit is checked in, ask how many consumables were used and return the unused remainder to stock.'),
        },
        mode: {
            type: 'choice', key: 'module.kits.reconcile.mode', label: N('At check-in, count items that were…'), default: 'used',
            options: [
                { value: 'used', label: N('<strong>Used</strong> &mdash; count up what got used') },
                { value: 'remain', label: N('<strong>Remaining</strong> &mdash; count up what came back unused') },
            ],
            hint: N('Reconciling a skipped kit later always counts what remains.'),
        },
    },
    tables: ['KitComponents', 'KitCheckouts', 'KitConsumableAllocations'],
} as const satisfies Module;
