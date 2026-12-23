import { N, type Module } from '../manifest.ts';

export const cost = {
    key: 'cost', name: N('Cost & Valuation'), icon: 'bi-cash-coin', enabledByDefault: false,
    description: N('Record a unit cost per item and see total inventory value and depreciation.'),
    form: { currency: { type: 'text', key: 'module.cost.currency', label: N('Currency symbol'), default: '$', max: 8 } },
    panel: true, // the valuation
    scripts: ['/js/settings-modules.js'],
    tables: ['ItemCosts'],
} as const satisfies Module;
