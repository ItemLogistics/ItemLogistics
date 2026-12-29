// The tabs of the Reports page (#65 step 9), in the order of its navigation: the name in ?tab=, the title of the page,
// the entry of the navigation with its icon, who sees it, and what its export writes.
import type { ModuleMap } from '../registry.ts';
import type { PageTexts } from '../../pages/texts.ts';
import type { Condition } from '../../stock/units.ts';

export type TabName = 'stock' | 'checkout' | 'lost' | 'inventory' | 'pieces' | 'software' | 'kits' | 'reconcile' | 'expiry' | 'barcodes' | 'activity' | 'audit'
    | 'valuation' | 'forecast' | 'maintenance' | 'jobs';

/** The roles that may open the page. */
export const REPORT_READERS = ['Admin', 'Manager', 'Viewer'] as const;

/** The names of ?handler= on the page (routes/table.ts). */
export const HANDLERS = ['ExportAuditCsv', 'ExportCheckoutsCsv', 'ExportCsv', 'ExportJobsCsv', 'ExportLostCsv', 'ExportPiecesCsv', 'ExportSoftwareCsv'] as const;
export type Handler = (typeof HANDLERS)[number];
/** Who gets a file: who changed what is for an admin alone (#236). */
export const readersOf = (handler: Handler | null): readonly string[] => (handler === 'ExportAuditCsv' ? ['Admin'] : REPORT_READERS);

/** What decides which tabs a visitor has. */
export interface Gates {
    readonly roles: readonly string[];
    readonly modules: ModuleMap;
    /** module.kits.reconcile is "true" */
    readonly reconcile: boolean;
    /** The conditions a piece can have (#455) */
    readonly conditions: readonly Condition[];
    /** Something is agreed with a client (#461), and that module is on */
    readonly services: boolean;
    /** There is software or a licence (#459), and that module is on */
    readonly software: boolean;
}

/** What a title depends on besides the tab. */
export interface TitleState {
    /** Checked Out shows only what is out, with somebody or in check */
    readonly onlyOut: boolean;
    /** Checked Out shows what is installed in machines */
    readonly installed: boolean;
    /** Lost Items shows what was written off */
    readonly writtenOff: boolean;
}

export interface Tab {
    readonly name: TabName;
    title(texts: PageTexts, state: TitleState): string;
    label(texts: PageTexts): string;
    readonly icon: string;
    shown(gates: Gates): boolean;
    /** Of the rows the tab shows, or of the whole inventory */
    readonly export: Handler;
}

const always = (): boolean => true;
const withModule = (key: string) => (g: Gates): boolean => g.modules[key] === true;
// The server gives the data of these only to Admin and Manager
const managed = (key: string) => (g: Gates): boolean => g.modules[key] === true && g.roles.some((r) => r === 'Admin' || r === 'Manager');

export const TABS: readonly Tab[] = [
    { name: 'stock', title: ({ t }) => t('Stock Levels Report'), label: ({ t }) => t('Stock Levels'), icon: 'bi-bar-chart', shown: always, export: 'ExportCsv' },
    {
        name: 'checkout', title: ({ t }, state) => (state.installed ? t('Installed Parts') : state.onlyOut ? t('Checked Out Items') : t('Checkouts')), label: ({ t }) => t('Checked Out'),
        icon: 'bi-box-arrow-up-right', shown: always, export: 'ExportCheckoutsCsv',
    },
    {
        name: 'lost', title: ({ t }, state) => (state.writtenOff ? t('Written-Off Items') : t('Lost Items Report')), label: ({ t }) => t('Lost Items'),
        icon: 'bi-x-circle', shown: always, export: 'ExportLostCsv',
    },
    { name: 'inventory', title: ({ t }) => t('Take Inventory'), label: ({ t }) => t('Take Inventory'), icon: 'bi-clipboard-check', shown: always, export: 'ExportCsv' },
    {
        // One row for each piece with a serial number (#457): what the bookkeeping compares with its own list, and which pieces have a condition (#455)
        name: 'pieces', title: ({ t }) => t('Serial numbers'), label: ({ t }) => t('Serial numbers'), icon: 'bi-tag',
        shown: (g) => g.modules['asset-number'] === true || g.conditions.length > 0, export: 'ExportPiecesCsv',
    },
    { name: 'software', title: ({ t }) => t('Software and licences'), label: ({ t }) => t('Software'), icon: 'bi-pc-display', shown: (g) => g.software, export: 'ExportSoftwareCsv' },
    { name: 'kits', title: ({ t }) => t('Incomplete Kits'), label: ({ t }) => t('Incomplete Kits'), icon: 'bi-box-seam', shown: withModule('kits'), export: 'ExportCsv' },
    {
        name: 'reconcile', title: ({ t }) => t('Kit Reconciliation'), label: ({ t }) => t('Reconciliation'), icon: 'bi-clipboard-check',
        shown: (g) => g.modules['kits'] === true && g.reconcile, export: 'ExportCsv',
    },
    { name: 'expiry', title: ({ t }) => t('Expiry Report'), label: ({ t }) => t('Expiry'), icon: 'bi-calendar-x', shown: always, export: 'ExportCsv' },
    { name: 'barcodes', title: ({ t }) => t('Barcode Sheet'), label: ({ t }) => t('Barcode Sheet'), icon: 'bi-upc', shown: withModule('labels'), export: 'ExportCsv' },
    { name: 'activity', title: ({ t }) => t('Activity Log'), label: ({ t }) => t('Activity Log'), icon: 'bi-clock-history', shown: always, export: 'ExportCsv' },
    {
        // Who changed what is for an admin alone (#236)
        name: 'audit', title: ({ t }) => t('Audit history'), label: ({ t }) => t('Audit history'), icon: 'bi-shield-check',
        shown: (g) => g.modules['audit'] === true && g.roles.includes('Admin'), export: 'ExportAuditCsv',
    },
    { name: 'valuation', title: ({ t }) => t('Inventory Valuation'), label: ({ t }) => t('Valuation'), icon: 'bi-cash-coin', shown: managed('cost'), export: 'ExportCsv' },
    { name: 'forecast', title: ({ t }) => t('Consumption Forecast'), label: ({ t }) => t('Forecast'), icon: 'bi-graph-down-arrow', shown: managed('forecast'), export: 'ExportCsv' },
    {
        name: 'maintenance', title: ({ t }) => t('Maintenance Due Report'), label: ({ t }) => t('Maintenance Due'), icon: 'bi-tools',
        shown: withModule('maintenance'), export: 'ExportCsv',
    },
    { name: 'jobs', title: ({ t }) => t('Jobs Report'), label: ({ t }) => t('Jobs'), icon: 'bi-hash', shown: withModule('jobs'), export: 'ExportJobsCsv' },
];

/** The tab of ?tab=: its name in any case (A to Z); one the visitor does not have, or no tab at all, gives stock. */
export function tabOf(name: string | null, gates: Gates): Tab {
    const wanted = (name ?? '').replace(/[A-Z]/g, (c) => c.toLowerCase());
    return TABS.find((tab) => tab.name === wanted && tab.shown(gates)) ?? TABS[0]!;
}
