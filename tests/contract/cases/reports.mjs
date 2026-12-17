// The Reports page, each of its tabs, and its CSV downloads. The file names of the downloads hold the date, but only
// status, type and body are recorded.
import { FIXTURES as F } from '../lib/fixtures.mjs';

const TABS = ['checkout', 'lost', 'inventory', 'kits', 'reconcile', 'jobs', 'maintenance', 'expiry', 'barcodes',
    'activity', 'valuation', 'forecast'];

export default [
    { name: 'reports', path: '/Reports' },
    ...TABS.map(tab => ({ name: `reports-${tab}`, path: `/Reports?tab=${tab}` })),
    { name: 'reports-barcodes-locations', path: '/Reports?tab=barcodes&show=locations' },
    { name: 'reports-checkout-client', path: `/Reports?tab=checkout&client=${F.client}` },
    { name: 'export-csv', path: '/Reports?handler=ExportCsv' },
    { name: 'export-checkouts-csv', path: '/Reports?handler=ExportCheckoutsCsv' },
    // The lines of open checkouts count the minutes up to now (MinutesOut), so only returned ones are recorded.
    { name: 'export-jobs-csv', module: 'jobs', path: '/Reports?handler=ExportJobsCsv&show=Returned' },
    { name: 'export-lost-csv', path: '/Reports?handler=ExportLostCsv' },
];
