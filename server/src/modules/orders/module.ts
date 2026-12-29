import { N, type Module } from '../manifest.ts';
import de from './de.json' with { type: 'json' };

// Off hides only the ways in: a new order, and setting something aside. An order that is there can always be seen, handed over and cancelled
export const orders = {
    key: 'orders', name: N('Prepared Orders'), icon: 'bi-bag-check', enabledByDefault: false,
    description: N('Set items aside for a client some days before they are handed over, with a day on which the prepared order is looked at again. Handing over makes normal checkouts of it.'),
    tables: ['PreparedOrders', 'PreparedRecords', 'PreparedConsumables'],
    texts: { de },
} as const satisfies Module;
