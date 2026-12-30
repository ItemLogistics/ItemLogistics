// The Reports page, each of its tabs, and its CSV downloads, recorded byte for byte with their file names (bytes,
// lib/csv-records.mjs).
import { FIXTURES as F } from '../lib/fixtures.mjs';

const TABS = ['checkout', 'lost', 'inventory', 'kits', 'reconcile', 'jobs', 'maintenance', 'expiry', 'barcodes',
    'activity', 'valuation', 'forecast'];

export default [
    { name: 'reports', path: '/Reports' },
    ...TABS.map(tab => ({ name: `reports-${tab}`, path: `/Reports?tab=${tab}` })),
    { name: 'reports-barcodes-locations', path: '/Reports?tab=barcodes&show=locations' },
    // Their module is off in the seed: the address shows the items. The labels are in writes/seals.mjs
    { name: 'reports-barcodes-seals', path: '/Reports?tab=barcodes&show=seals' },
    { name: 'reports-checkout-client', path: `/Reports?tab=checkout&client=${F.client}` },
    { name: 'export-csv', path: '/Reports?handler=ExportCsv', bytes: true },
    { name: 'export-checkouts-csv', path: '/Reports?handler=ExportCheckoutsCsv', bytes: true },
    // Only returned checkouts; the lines of open ones count the minutes up to now (MinutesOut), which maskColumns masks
    {
        name: 'export-jobs-csv', module: 'jobs', path: '/Reports?handler=ExportJobsCsv&show=Returned', bytes: true,
        maskColumns: ['MinutesOut'],
    },
    // For an admin alone. Its lines are those of the run (server/test/reports-audit-files.test.ts has them)
    { name: 'export-audit-csv', module: 'audit', path: '/Reports?handler=ExportAuditCsv', statusOnly: true },
    { name: 'export-lost-csv', path: '/Reports?handler=ExportLostCsv', bytes: true },
    // Off in the seed; the file is in writes/asset-number.mjs
    { name: 'export-pieces-csv', module: 'asset-number', path: '/Reports?handler=ExportPiecesCsv', statusOnly: true },
    // Off in the seed too; the file is in writes/software.mjs
    { name: 'export-software-csv', module: 'software', path: '/Reports?handler=ExportSoftwareCsv', statusOnly: true },
];
