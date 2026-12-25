// Phase B, maintenance (/api/inventory/maintenance: schedule, out, return), each on an item of its own
// (lib/write-fixtures.mjs). The refusals are in cases/unsafe-kits.mjs.
import { W } from '../lib/write-fixtures.mjs';

const { item, vendor } = W;
const post = (name, path, json, more = {}) => ({ name, path, json, ...more });
const MONTHS = 1;

export default [
    post('maintenance-schedule', '/api/inventory/maintenance/schedule',
        { itemId: item.generator, lastMaintainedDate: '2026-06-01', intervalValue: 6, intervalUnit: MONTHS, notes: ' Oil change ' },
        { identity: 'manager' }),
    post('maintenance-out', '/api/inventory/maintenance/out', { itemId: item.saw, quantity: 1, vendorId: vendor.service, notes: 'Blade' },
        { identity: 'manager' }),
    // Back from service: the schedule's last date becomes today
    post('maintenance-return', '/api/inventory/maintenance/return', { itemId: item.pump, notes: 'Seals replaced' }, { identity: 'manager' }),
];
