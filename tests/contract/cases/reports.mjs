// The Reports page, each of its tabs, and its CSV downloads, recorded byte for byte with their file names (bytes,
// lib/csv-records.mjs).
import { FIXTURES as F } from '../lib/fixtures.mjs';

const TABS = ['checkout', 'lost', 'inventory', 'kits', 'reconcile', 'jobs', 'maintenance', 'expiry', 'barcodes',
    'activity', 'valuation', 'forecast'];

export default [
    { name: 'reports', path: '/Reports' },
    ...TABS.map(tab => ({ name: `reports-${tab}`, path: `/Reports?tab=${tab}` })),
    { name: 'reports-barcodes-locations', path: '/Reports?tab=barcodes&show=locations' },
    { name: 'reports-checkout-client', path: `/Reports?tab=checkout&client=${F.client}` },
    { name: 'export-csv', path: '/Reports?handler=ExportCsv', bytes: true },
    { name: 'export-checkouts-csv', path: '/Reports?handler=ExportCheckoutsCsv', bytes: true },
    // Only returned checkouts; the lines of open ones count the minutes up to now (MinutesOut), which maskColumns masks
    {
        name: 'export-jobs-csv', module: 'jobs', path: '/Reports?handler=ExportJobsCsv&show=Returned', bytes: true,
        maskColumns: ['MinutesOut'],
    },
    // Only while the audit history is off, as with it on the export is an entry: 404, and 403 for whoever is no admin
    { name: 'export-audit-csv', module: 'audit', offOnly: true, path: '/Reports?handler=ExportAuditCsv' },
    { name: 'export-lost-csv', path: '/Reports?handler=ExportLostCsv', bytes: true },
];
