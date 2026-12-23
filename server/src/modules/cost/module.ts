import { N, type Module } from '../manifest.ts';
import de from './de.json' with { type: 'json' };

export const cost = {
    key: 'cost', name: N('Cost & Valuation'), icon: 'bi-cash-coin', enabledByDefault: false,
    description: N('Record a unit cost per item and see total inventory value and depreciation.'),
    form: { currency: { type: 'text', key: 'module.cost.currency', label: N('Currency symbol'), default: '$', max: 8 } },
    panel: true, // the valuation
    scripts: ['/js/settings-cost.js'],
    tables: ['ItemCosts'],
    texts: { de },
} as const satisfies Module;
