import { N, type Module } from '../manifest.ts';
import de from './de.json' with { type: 'json' };

// Off are only installing (stock/move.ts), a new machine of a client and the number a machine did not have (routes/table.ts). What is
// installed is shown everywhere and comes out again also while the module is off, like a kit that is still out
export const machines = {
    key: 'machines', name: N('Installed Parts'), icon: 'bi-pc-display', enabledByDefault: false,
    description: N('Put parts into a machine by scanning, and see what is inside and where it is.'),
    tables: ['ClientMachines'],
    texts: { de },
} as const satisfies Module;
