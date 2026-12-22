// The modules of the app (#65 step 8), as ModuleRegistry.cs lists them: key, order, whether a module is on before
// anybody switched it (the online lookup and the reports), and what the list of the Settings page shows of it (step 11).
// The frame of every page tells its scripts which are on (window.modules) and shows a few fields only when one is.
// test/module-registry.test.ts reads ModuleRegistry.cs and fails on any difference.
import type { Db } from '../db/sqlite.ts';
import { moduleOn } from '../lib/settings.ts';

export interface Module {
    readonly key: string;
    /** In English; the page shows it through t() */
    readonly name: string;
    readonly description: string;
    /** Its class of the Bootstrap icons */
    readonly icon: string;
    /** Whether the list has a button to the module's own settings (?tab=modules&section=<key>) */
    readonly configure: boolean;
    readonly enabledByDefault: boolean;
}

// A text kept in English, to be translated when it is shown (pages/texts.ts N)
const N = (text: string): string => text;

export const MODULES: readonly Module[] = [
    {
        key: 'sds', name: N('Safety Data Sheets'), icon: 'bi-eyedropper', configure: true, enabledByDefault: false,
        description: N('Look up chemical hazard data (GHS) for items from PubChem and keep it on file.'),
    },
    {
        key: 'cost', name: N('Cost & Valuation'), icon: 'bi-cash-coin', configure: true, enabledByDefault: false,
        description: N('Record a unit cost per item and see total inventory value and depreciation.'),
    },
    {
        key: 'forecast', name: N('Consumption Forecasting'), icon: 'bi-graph-down-arrow', configure: true, enabledByDefault: false,
        description: N('Project run-out dates for consumables from their real usage history.'),
    },
    {
        key: 'webhooks', name: N('Webhooks & Integrations'), icon: 'bi-broadcast', configure: true, enabledByDefault: false,
        description: N('Send signed JSON to external URLs when inventory events happen.'),
    },
    {
        key: 'api', name: N('Public API'), icon: 'bi-key', configure: true, enabledByDefault: false,
        description: N('Let other systems read consumable stock and record usage over a keyed REST API.'),
    },
    {
        key: 'kits', name: N('Kits & Bundles'), icon: 'bi-box-seam', configure: true, enabledByDefault: false,
        description: N('Group items into kits that can be checked out, used, or restocked all at once.'),
    },
    {
        key: 'jobs', name: N('Job Numbers'), icon: 'bi-hash', configure: false, enabledByDefault: false,
        description: N('Record a job number when stock goes out, and see every job an item has been used on.'),
    },
    {
        key: 'numbers', name: N('Number Templates'), icon: 'bi-123', configure: false, enabledByDefault: false,
        description: N('Give new clients and items the next number of a template, such as K-0100.'),
    },
    {
        key: 'maintenance', name: N('Maintenance'), icon: 'bi-tools', configure: true, enabledByDefault: false,
        description: N('Track service schedules, send items out to vendors, and get due / overdue alerts.'),
    },
    {
        key: 'email', name: N('Email Delivery'), icon: 'bi-envelope', configure: true, enabledByDefault: false,
        description: N('Sends emails through your own mail server or your provider\'s: password reset links, notifications and the summary.'),
    },
    {
        key: 'lookup', name: N('Online Product Lookup'), icon: 'bi-search', configure: false, enabledByDefault: true,
        description: N('Look up barcodes in public product databases and show product pictures from them.'),
    },
    {
        key: 'reports', name: N('Reports'), icon: 'bi-bar-chart', configure: false, enabledByDefault: true,
        description: N('Reports on stock, checkouts, lost and written-off items, jobs, expiry, maintenance and the activity log, with printing and CSV export. The barcode label sheet and the list of kits waiting to be reconciled are part of it.'),
    },
];

/** Every module and whether it is on, in the registry's order (GetEnabledMapAsync): one read of AppSettings each. */
export type ModuleMap = Readonly<Record<string, boolean>>;

export function enabledMap(db: Db): ModuleMap {
    return Object.fromEntries(MODULES.map((m) => [m.key, moduleOn(db, m.key, m.enabledByDefault)]));
}

/** IsEnabledAsync: an unknown key is off. Keys are compared ignoring case, as the registry does. */
export function isOn(db: Db, key: string): boolean {
    const module = MODULES.find((m) => m.key === key.toLowerCase());
    return module !== undefined && moduleOn(db, module.key, module.enabledByDefault);
}
