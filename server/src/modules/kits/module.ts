import { N, type Module } from '../manifest.ts';
import de from './de.json' with { type: 'json' };

export const kits = {
    key: 'kits', name: N('Kits & Bundles'), icon: 'bi-box-seam', enabledByDefault: false,
    description: N('Group items into kits that can be checked out, used, or restocked all at once.'),
    form: {
        reconcileEnabled: {
            type: 'switch', key: 'module.kits.reconcile', label: N('Reconcile consumables at check-in'), default: false, off: null,
            hint: N('When a kit is checked in, ask how many consumables were used and return the unused remainder to stock. A kit can be checked in without counting; it is then listed in the reports under Reconciliation, to be counted later.'),
        },
        mode: {
            type: 'choice', key: 'module.kits.reconcile.mode', label: N('At check-in, count items that were…'), default: 'used',
            options: [
                { value: 'used', label: N('Used: count up what got used') },
                { value: 'remain', label: N('Remaining: count up what came back unused') },
            ],
            hint: N('Reconciling a skipped kit later always counts what remains.'),
        },
    },
    tables: ['KitComponents', 'KitCheckouts', 'KitConsumableAllocations'],
    texts: { de },
} as const satisfies Module;
