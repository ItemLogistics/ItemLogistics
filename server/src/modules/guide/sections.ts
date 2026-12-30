// The one list of the user guide (#200): its chapters in order, their sections with an icon, the modules a section belongs to
// and the parts inside it that an address points to. Both languages take it from here (text/<language>/<chapter>.ts), so
// their order, addresses and icons cannot differ. A new section is one line here and a text in each language.

interface Section {
    /** The address: /UserGuide#id. Mails, notes and labels hold such addresses, so an id stays as it is */
    readonly id: string;
    readonly icon: string;
    /** The keys of the modules it needs: the first one that is off is named above the text */
    readonly modules?: readonly string[];
    /** The ids of parts inside the section that have an address of their own, see part() in parts.ts */
    readonly parts?: readonly string[];
}
interface Chapter {
    readonly key: string;
    readonly sections: readonly Section[];
}

const LIST = [
    { key: 'start', sections: [
        { id: 'first-login', icon: 'bi-key' },
        { id: 'phone-app', icon: 'bi-phone' },
        { id: 'my-account', icon: 'bi-person-circle' },
        { id: 'dark-mode', icon: 'bi-moon' },
    ] },
    { key: 'overview', sections: [
        { id: 'dashboard', icon: 'bi-speedometer2' },
        { id: 'inventory-page', icon: 'bi-boxes' },
        { id: 'search', icon: 'bi-search-heart', modules: ['search'] },
        { id: 'status-badges', icon: 'bi-circle-half' },
    ] },
    { key: 'scan', sections: [
        { id: 'barcode-scanning', icon: 'bi-upc-scan' },
        { id: 'location-labels', icon: 'bi-qr-code' },
        { id: 'labels', icon: 'bi-upc', modules: ['labels', 'reports'] },
    ] },
    { key: 'booking', sections: [
        { id: 'checkout', icon: 'bi-box-arrow-up-right' },
        { id: 'consumables', icon: 'bi-droplet' },
        { id: 'clients', icon: 'bi-people', parts: ['pick-client'] },
        { id: 'prepared-orders', icon: 'bi-bag-check', modules: ['orders'] },
        { id: 'contracts', icon: 'bi-file-earmark-text', modules: ['services'] },
    ] },
    { key: 'terminal', sections: [
        { id: 'terminal', icon: 'bi-tablet-landscape' },
        { id: 'scan-several', icon: 'bi-ui-checks' },
        { id: 'scan-tasks', icon: 'bi-grid', modules: ['scan-views'] },
    ] },
    { key: 'items', sections: [
        { id: 'item-types', icon: 'bi-boxes', parts: ['changing-type'] },
        { id: 'adding-items', icon: 'bi-plus-lg' },
        { id: 'editing-items', icon: 'bi-pencil' },
        { id: 'expiry-dates', icon: 'bi-calendar-x' },
        { id: 'serial-numbers', icon: 'bi-upc' },
        { id: 'conditions', icon: 'bi-bandaid' },
        { id: 'broken-pieces', icon: 'bi-dash-circle' },
        { id: 'additional-number', icon: 'bi-tag', modules: ['asset-number'] },
        { id: 'installed-parts', icon: 'bi-pc-display', modules: ['machines'] },
        { id: 'software', icon: 'bi-window-stack', modules: ['software'] },
        { id: 'seals', icon: 'bi-shield-lock', modules: ['seals'] },
    ] },
    { key: 'places', sections: [
        { id: 'categories', icon: 'bi-tags' },
        { id: 'manage-categories', icon: 'bi-tags' },
        { id: 'tags', icon: 'bi-tag' },
        { id: 'locations', icon: 'bi-geo-alt' },
        { id: 'manage-locations', icon: 'bi-geo-alt', parts: ['nested-locations', 'check-places'] },
    ] },
    { key: 'kits', sections: [
        { id: 'kits', icon: 'bi-box-seam', modules: ['kits'] },
        { id: 'maintenance', icon: 'bi-tools', modules: ['maintenance'] },
    ] },
    { key: 'numbers', sections: [
        { id: 'job-numbers', icon: 'bi-hash', modules: ['jobs'] },
        { id: 'number-templates', icon: 'bi-123', modules: ['numbers'] },
        { id: 'cost-valuation', icon: 'bi-cash-coin', modules: ['cost'] },
        { id: 'forecasting', icon: 'bi-graph-down-arrow', modules: ['forecast'] },
    ] },
    { key: 'reports', sections: [
        { id: 'reports', icon: 'bi-bar-chart', modules: ['reports'] },
        { id: 'audit-history', icon: 'bi-shield-check', modules: ['audit'] },
        { id: 'csv', icon: 'bi-filetype-csv' },
    ] },
    { key: 'modules', sections: [
        { id: 'modules', icon: 'bi-puzzle' },
        { id: 'product-lookup', icon: 'bi-search', modules: ['lookup'], parts: ['product-lookup-off'] },
        { id: 'safety-data-sheets', icon: 'bi-eyedropper', modules: ['sds'] },
    ] },
    { key: 'people', sections: [
        { id: 'users', icon: 'bi-people' },
        { id: 'roles', icon: 'bi-shield-check' },
        { id: 'public-view', icon: 'bi-eye' },
    ] },
    { key: 'connect', sections: [
        { id: 'webhooks', icon: 'bi-broadcast', modules: ['webhooks'] },
        { id: 'public-api', icon: 'bi-key', modules: ['api'] },
    ] },
    { key: 'messages', sections: [
        { id: 'notifications', icon: 'bi-bell', parts: ['email-notifications'] },
        { id: 'password-reset', icon: 'bi-envelope', modules: ['email'] },
    ] },
    { key: 'network', sections: [
        { id: 'remote-access', icon: 'bi-globe' },
        { id: 'custom-https', icon: 'bi-lock' },
        { id: 'certificates', icon: 'bi-shield-lock' },
        { id: 'internet', icon: 'bi-globe' },
    ] },
    { key: 'server', sections: [
        { id: 'installation', icon: 'bi-download' },
        { id: 'updates', icon: 'bi-arrow-up-circle' },
        { id: 'database', icon: 'bi-database' },
        { id: 'admin-reset', icon: 'bi-key' },
    ] },
] as const satisfies readonly Chapter[];

type Listed = (typeof LIST)[number];
type ListedSection = Listed['sections'][number];

export type ChapterKey = Listed['key'];
/** The sections of a chapter. */
export type SectionOf<K extends ChapterKey> = Extract<Listed, { readonly key: K }>['sections'][number]['id'];
export type PartId = Extract<ListedSection, { readonly parts: readonly string[] }>['parts'][number];
/** Every address of the guide. */
export type Place = ListedSection['id'] | PartId;

export const CHAPTERS: readonly (Chapter & { readonly key: ChapterKey })[] = LIST;
