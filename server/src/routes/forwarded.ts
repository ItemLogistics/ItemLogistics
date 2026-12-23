// The routes the .NET app forwards to Node (#65 step 8c): one table, written here. `npm run routes` (dump.ts) writes it
// to server/forwarded-routes.json, which is committed and embedded into the .NET assembly
// (InventoryStore.Application.csproj); NodeHostRules.Routes reads it there, maps a stand-in for each entry
// (NodeForwarding.MapRoutes) and forwards what matches. So a route Node answers is added here, once, and the .NET app
// needs no line of its own for it. test/routes-table.test.ts checks that the file equals this table, that every entry
// has a route in the app and that every route of the app outside /internal/ is here.
//
// A pattern is written as ASP.NET writes it: literals, parameters {name} or {name:int}, and the one catch-all
// /guide/{**path} (step 8f); NodeHostRules.CanonicalPath rebuilds only these. Roles are what the .NET app requires
// before it forwards, as [Authorize(Roles = ...)]: null for everybody, '*' for any signed-in visitor, else role names
// separated by commas. Node checks the role again (lib/guard.ts).

export type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

export interface Forwarded {
    readonly method: Method;
    /** ASP.NET's form: /api/vendors/{id:int} */
    readonly pattern: string;
    /** null anonymous, '*' any signed-in role, else "Admin,Manager" */
    readonly roles: null | '*' | string;
    /** A page: the .NET app sends the shell context (any method); a GET page also answers HEAD (#65 step 8d). */
    readonly page?: true;
    /** Other patterns .NET maps to the same route, as /Index (#65 step 8d). */
    readonly aliases?: readonly string[];
    /** The names Node reads from ?handler= on this page (pages/handlers.ts); the .NET app does not read them. */
    readonly handlers?: readonly string[];
    /**
     * The handler that takes a large file, for these roles ("Admin,Manager"): the .NET app lets its body be up to maxBody
     * bytes and waits 20 minutes for the answer instead of 15 s. For every other request the usual limits stay (#65 step 11).
     * On a GET it is there for the time: the handler makes a large file, and maxBody is the usual limit.
     */
    readonly upload?: { readonly handler: string; readonly roles: string; readonly maxBody: number };
    /** The module that switches the route off (lib/guard.ts moduleRefused); the .NET app does not read it. */
    readonly module?: string;
}

const ADMIN = 'Admin';
const WRITERS = 'Admin,Manager';
const SIGNED_IN = '*';

export const FORWARDED: readonly Forwarded[] = [
    // The translation files, the language switch and the app manifests (#65 step 3c), open to everyone
    { method: 'GET', pattern: '/i18n/{code}.js', roles: null },
    { method: 'GET', pattern: '/language/{code}', roles: null },
    { method: 'GET', pattern: '/manifest.webmanifest', roles: null },
    { method: 'GET', pattern: '/terminal.webmanifest', roles: null },
    // Sign-out (step 5)
    { method: 'POST', pattern: '/Auth/Logout', roles: null },
    // The Test buttons of the notifications and the webhook endpoints (step 6)
    { method: 'POST', pattern: '/api/ntfy/test', roles: ADMIN },
    { method: 'POST', pattern: '/api/webhooks/{id:int}/test', roles: ADMIN },
    { method: 'GET', pattern: '/api/webhooks', roles: ADMIN },
    { method: 'POST', pattern: '/api/webhooks', roles: ADMIN },
    { method: 'POST', pattern: '/api/webhooks/{id:int}/delete', roles: ADMIN },
    // Vendors, costs, valuation and forecast (step 7e)
    { method: 'GET', pattern: '/api/vendors', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/vendors/search', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/vendors/{id:int}', roles: SIGNED_IN },
    { method: 'POST', pattern: '/api/vendors', roles: WRITERS },
    { method: 'PUT', pattern: '/api/vendors/{id:int}', roles: WRITERS },
    { method: 'DELETE', pattern: '/api/vendors/{id:int}', roles: WRITERS },
    { method: 'POST', pattern: '/api/vendors/quick-create', roles: 'Admin,Manager,Staff' },
    { method: 'GET', pattern: '/api/cost/item/{itemId:int}', roles: SIGNED_IN },
    { method: 'POST', pattern: '/api/cost/item/{itemId:int}', roles: WRITERS },
    { method: 'GET', pattern: '/api/cost/valuation', roles: WRITERS },
    { method: 'GET', pattern: '/api/forecast', roles: WRITERS },
    // The barcode lookup, the product data and the lookup switches (step 7f)
    { method: 'POST', pattern: '/api/barcode-lookup', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/metadata', roles: SIGNED_IN },
    { method: 'POST', pattern: '/api/metadata/{id:int}/refresh', roles: WRITERS },
    { method: 'POST', pattern: '/api/metadata/{id:int}/delete', roles: WRITERS },
    { method: 'GET', pattern: '/api/lookup/sources', roles: ADMIN },
    { method: 'POST', pattern: '/api/lookup/sources', roles: ADMIN },
    { method: 'POST', pattern: '/api/lookup/cache/clear', roles: ADMIN },
    // The safety data sheets (step 7g)
    { method: 'GET', pattern: '/api/sds/item/{itemId:int}', roles: SIGNED_IN },
    { method: 'POST', pattern: '/api/sds/lookup', roles: WRITERS },
    { method: 'GET', pattern: '/api/sds', roles: WRITERS },
    { method: 'POST', pattern: '/api/sds/{id:int}/delete', roles: WRITERS },
    // The API keys, the Public API's reads and its document (step 7h); /api/v1 checks its key itself
    { method: 'GET', pattern: '/api/apikeys', roles: ADMIN },
    { method: 'POST', pattern: '/api/apikeys', roles: ADMIN },
    { method: 'POST', pattern: '/api/apikeys/{id:int}/rotate', roles: ADMIN },
    { method: 'POST', pattern: '/api/apikeys/{id:int}/enabled', roles: ADMIN },
    { method: 'POST', pattern: '/api/apikeys/{id:int}/delete', roles: ADMIN },
    { method: 'GET', pattern: '/api/v1/consumables', roles: null },
    { method: 'GET', pattern: '/api/v1/consumables/{id:int}', roles: null },
    { method: 'GET', pattern: '/api/v1/consumables/by-sku/{sku}', roles: null },
    { method: 'GET', pattern: '/api/docs/v1/openapi.json', roles: null },
    // Its two stock changes and the bookings of one item (step 10a)
    { method: 'POST', pattern: '/api/v1/consumables/{id:int}/consume', roles: null },
    { method: 'POST', pattern: '/api/v1/consumables/{id:int}/restock', roles: null },
    { method: 'POST', pattern: '/api/inventory/checkout', roles: 'Admin,Manager,Staff' },
    { method: 'POST', pattern: '/api/inventory/checkin', roles: 'Admin,Manager,Staff' },
    { method: 'POST', pattern: '/api/inventory/lost', roles: WRITERS },
    { method: 'POST', pattern: '/api/inventory/found', roles: WRITERS },
    { method: 'POST', pattern: '/api/inventory/writeoff', roles: WRITERS },
    { method: 'POST', pattern: '/api/inventory/consume', roles: 'Admin,Manager,Staff' },
    { method: 'POST', pattern: '/api/inventory/restock', roles: WRITERS },
    // Scan lists and moves (step 10c). Every role: Node first answers a page of another account (409), then the role (403)
    { method: 'POST', pattern: '/api/inventory/move', roles: 'Admin,Manager,Staff' },
    { method: 'POST', pattern: '/api/scan/move', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/scan/move/{requestId}', roles: SIGNED_IN },
    // The user guide page, its files and the offline page (step 8f). /guide/{**path} is the one catch-all
    // (NodeHostRules.GuidePattern): Node looks its value up in a fixed list (modules/guide)
    { method: 'GET', pattern: '/UserGuide', roles: SIGNED_IN, page: true, aliases: ['/UserGuide/Index'] },
    { method: 'GET', pattern: '/Offline', roles: null, page: true },
    { method: 'GET', pattern: '/guide/index.html', roles: SIGNED_IN },
    { method: 'GET', pattern: '/guide/{**path}', roles: SIGNED_IN },
    // The dashboard and the public stock page, read only (step 8g)
    { method: 'GET', pattern: '/', roles: SIGNED_IN, page: true, aliases: ['/Index'] },
    { method: 'GET', pattern: '/Public', roles: null, page: true, aliases: ['/Public/Index'] },
    // The Reports page and its files (step 9)
    {
        method: 'GET', pattern: '/Reports', roles: 'Admin,Manager,Viewer', page: true, module: 'reports', aliases: ['/Reports/Index'],
        handlers: ['ExportCheckoutsCsv', 'ExportCsv', 'ExportJobsCsv', 'ExportLostCsv'],
    },
    // The shared label sizes of its Barcode Sheet (#14)
    { method: 'POST', pattern: '/api/label-sizes', roles: WRITERS, module: 'reports' },
    // The sign-in page with its brake (step 8h); the .NET app checks the POST's token first (SessionCsrf.CheckApi)
    { method: 'GET', pattern: '/Auth/Login', roles: null, page: true },
    { method: 'POST', pattern: '/Auth/Login', roles: null, page: true },
    // The forgot page with its brake, which sends the reset mail itself, and the reset page (step 8i)
    { method: 'GET', pattern: '/Auth/ForgotPassword', roles: null, page: true },
    { method: 'POST', pattern: '/Auth/ForgotPassword', roles: null, page: true },
    { method: 'GET', pattern: '/Auth/ResetPassword', roles: null, page: true },
    { method: 'POST', pattern: '/Auth/ResetPassword', roles: null, page: true },
    // The first-run setup page (step 8j); FirstRunMiddleware sends every page here while there is no account
    { method: 'GET', pattern: '/Auth/Setup', roles: null, page: true },
    { method: 'POST', pattern: '/Auth/Setup', roles: null, page: true },
    // The mail settings and the test mail (#12); on a provider-hosted site Node lets only the first admin in
    { method: 'GET', pattern: '/api/mail/settings', roles: ADMIN },
    { method: 'POST', pattern: '/api/mail/settings', roles: ADMIN },
    { method: 'POST', pattern: '/api/mail/test', roles: ADMIN },
    // Who gets mails about what, the summary now, and everybody's own switches (#13)
    { method: 'GET', pattern: '/api/mail/notify', roles: ADMIN },
    { method: 'POST', pattern: '/api/mail/notify', roles: ADMIN },
    { method: 'POST', pattern: '/api/mail/summary', roles: ADMIN },
    { method: 'GET', pattern: '/Account', roles: SIGNED_IN, page: true },
    { method: 'POST', pattern: '/Account', roles: SIGNED_IN, page: true },
    // The reads of the stock, the number templates and the clients (step 10b)
    { method: 'GET', pattern: '/api/inventory/status', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/inventory/status/{id:int}', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/inventory/item/{id:int}', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/inventory/kit/status/{id:int}', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/inventory/search', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/inventory/available', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/scan', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/jobs/item/{id:int}', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/number-templates', roles: WRITERS },
    { method: 'GET', pattern: '/api/clients/search', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/clients/{id:int}', roles: SIGNED_IN },
    // What a client had, and its file (step 9)
    { method: 'GET', pattern: '/api/clients/{id:int}/history', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/clients/{id:int}/history.csv', roles: SIGNED_IN },
    // The clients: their changes, the page with its CSV import, and the Terminal (step 10f). The import is for Admin and
    // Manager; Node refuses the others, as the page did
    { method: 'POST', pattern: '/api/clients', roles: WRITERS },
    { method: 'PUT', pattern: '/api/clients/{id:int}', roles: WRITERS },
    { method: 'DELETE', pattern: '/api/clients/{id:int}', roles: WRITERS },
    { method: 'POST', pattern: '/api/clients/quick-create', roles: 'Admin,Manager,Staff' },
    { method: 'GET', pattern: '/Clients', roles: SIGNED_IN, page: true, aliases: ['/Clients/Index'] },
    { method: 'POST', pattern: '/Clients', roles: SIGNED_IN, page: true, aliases: ['/Clients/Index'], handlers: ['ImportCsv'] },
    { method: 'GET', pattern: '/Terminal', roles: 'Admin,Manager,Staff', page: true, aliases: ['/Terminal/Index'] },
    // Kits and maintenance (step 10e)
    { method: 'GET', pattern: '/api/inventory/kit/{id:int}/components', roles: SIGNED_IN },
    { method: 'POST', pattern: '/api/inventory/kit/link', roles: WRITERS },
    { method: 'POST', pattern: '/api/inventory/kit/unlink', roles: WRITERS },
    { method: 'POST', pattern: '/api/inventory/kit/quantity', roles: WRITERS },
    { method: 'POST', pattern: '/api/inventory/kit/checkout', roles: 'Admin,Manager,Staff' },
    { method: 'POST', pattern: '/api/inventory/kit/checkin', roles: 'Admin,Manager,Staff' },
    { method: 'POST', pattern: '/api/inventory/kit/lost', roles: WRITERS },
    { method: 'GET', pattern: '/api/inventory/kit/reconcile/meta/{kitCheckoutId:int}', roles: 'Admin,Manager,Staff' },
    { method: 'GET', pattern: '/api/inventory/kit/reconcile/pending', roles: WRITERS },
    { method: 'POST', pattern: '/api/inventory/kit/reconcile', roles: WRITERS },
    { method: 'GET', pattern: '/api/inventory/maintenance/status/{id:int}', roles: SIGNED_IN },
    { method: 'POST', pattern: '/api/inventory/maintenance/schedule', roles: WRITERS },
    { method: 'POST', pattern: '/api/inventory/maintenance/out', roles: 'Admin,Manager,Staff' },
    { method: 'POST', pattern: '/api/inventory/maintenance/return', roles: 'Admin,Manager,Staff' },
    // Items made, edited, deleted and converted, the category made in their windows, and quick-add (step 10i)
    { method: 'POST', pattern: '/api/inventory/create', roles: WRITERS },
    { method: 'POST', pattern: '/api/inventory/edit', roles: WRITERS },
    { method: 'POST', pattern: '/api/inventory/delete', roles: WRITERS },
    { method: 'POST', pattern: '/api/inventory/convert', roles: WRITERS },
    { method: 'POST', pattern: '/api/inventory/categories', roles: WRITERS },
    { method: 'POST', pattern: '/api/inventory/quick-add', roles: WRITERS },
    // The Inventory page, what its windows ask for, and the address the scan window links to (step 10h)
    { method: 'GET', pattern: '/api/inventory/form-data', roles: SIGNED_IN },
    { method: 'GET', pattern: '/Inventory', roles: SIGNED_IN, page: true, aliases: ['/Inventory/Index'] },
    { method: 'GET', pattern: '/Inventory/Edit', roles: WRITERS, page: true },
    // The import of items from a CSV file (step 10i)
    { method: 'POST', pattern: '/api/inventory/import', roles: WRITERS },
    // The Settings page (step 11). Node checks the role of each handler (modules/settings/handlers.ts). A restore uploads the whole
    // database, and the copy for a download can take longer than 15 s; a certificate, the largest of the other forms, stays far
    // below the usual limit of 30 MB
    {
        method: 'GET', pattern: '/Settings', roles: 'Admin,Manager,Viewer', page: true, aliases: ['/Settings/Index'],
        handlers: ['CategoryItemsJson', 'DownloadBackup', 'LocationItemsJson', 'LocationsJson', 'TagItemsJson'],
        upload: { handler: 'DownloadBackup', roles: ADMIN, maxBody: 30_000_000 },
    },
    {
        method: 'POST', pattern: '/Settings', roles: 'Admin,Manager,Viewer', page: true, aliases: ['/Settings/Index'],
        handlers: [
            'AddCategory', 'AddNumberTemplate', 'AddTag', 'AddUser', 'ChangePassword', 'ClearHttpsCert', 'ClearNtfyToken', 'CreateLocation',
            'DeleteCategory', 'DeleteLocation', 'DeleteNumberTemplate', 'DeleteTag', 'DeleteUser', 'EditCategory', 'EditNumberTemplate',
            'EditTag', 'EditUser', 'RenameLocation', 'RestoreBackup', 'SaveCostSettings', 'SaveForecastSettings', 'SaveGeneral', 'SaveHttps',
            'SaveInternet', 'SaveKitsSettings', 'SaveLetsEncrypt', 'SaveNotifications', 'SavePublicBaseUrl', 'SavePublicViewSetting',
            'SaveTunnelConfig', 'SetCheckPlace', 'SetItemCategory', 'SetItemLocation', 'SetItemTag', 'ToggleModule', 'TogglePublicItem',
            'ToggleSuspend',
        ],
        upload: { handler: 'RestoreBackup', roles: ADMIN, maxBody: 1_073_741_824 },
    },
    { method: 'POST', pattern: '/api/updates/check', roles: SIGNED_IN },
    // The reset of the admin password on the server itself: open, as the key file of the data folder decides (accounts/local-key.ts)
    { method: 'POST', pattern: '/api/local/reset-admin', roles: null, page: true },
];

const ordinal = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The text of server/forwarded-routes.json: a JSON array, one entry per line, sorted by pattern, then method (ordinal),
 * each with its fields in the order of Forwarded; page, aliases, handlers, upload and module only where set.
 */
export function routesJson(table: readonly Forwarded[] = FORWARDED): string {
    const lines = [...table]
        .sort((a, b) => ordinal(a.pattern, b.pattern) || ordinal(a.method, b.method))
        .map((r) => JSON.stringify({
            method: r.method, pattern: r.pattern, roles: r.roles,
            ...(r.page === true ? { page: true } : {}),
            ...(r.aliases !== undefined ? { aliases: r.aliases } : {}),
            ...(r.handlers !== undefined ? { handlers: r.handlers } : {}),
            ...(r.upload !== undefined ? { upload: { handler: r.upload.handler, roles: r.upload.roles, maxBody: r.upload.maxBody } } : {}),
            ...(r.module !== undefined ? { module: r.module } : {}),
        }));
    return `[\n${lines.join(',\n')}\n]\n`;
}
