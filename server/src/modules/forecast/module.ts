import { N, type Module } from '../manifest.ts';

export const forecast = {
    key: 'forecast', name: N('Consumption Forecasting'), icon: 'bi-graph-down-arrow', enabledByDefault: false,
    description: N('Project run-out dates for consumables from their real usage history.'),
    form: {
        windowDays: {
            type: 'number', key: 'module.forecast.windowdays', label: N('Usage window (days)'), default: 30, min: 1, max: 2_147_483_647,
            hint: N('Run-out dates are projected from average daily use over this many recent days.'),
        },
    },
    panel: true, // the forecast
    scripts: ['/js/settings-forecast.js'],
} as const satisfies Module;
