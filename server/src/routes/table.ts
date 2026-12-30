// The routes of the server: one table, written here. The front matches every request against it (front/match.ts) and checks
// the sign-in, the role and the token of a route before it calls the app. `npm run routes` (dump.ts) writes the list to
// tests/contract/routes.json, which is committed; test/routes-table.test.ts and the CI compare the two, and check that every
// entry has a route in the app and that every route of the app is here. The static files are not in it.
//
// A pattern is written with literals, parameters {name} or {name:int}, and one catch-all, /api/docs/{**file}, which the front
// answers itself. Roles: null for everybody, '*' for any signed-in visitor, else role names separated by commas. The routes
// check the role again (lib/guard.ts). `module` is the one place that says which module switches a route off: the app
// asks it before the route runs (lib/module-guard.ts), and the page "not found" names that module (front/not-found.ts).

export type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

export interface RouteEntry {
    readonly method: Method;
    /** /api/vendors/{id:int} */
    readonly pattern: string;
    /** null anonymous, '*' any signed-in role, else "Admin,Manager" */
    readonly roles: null | '*' | string;
    /** A page: the app gets the shell context (pages/context.ts), for any method; a GET page also answers HEAD. */
    readonly page?: true;
    /** Other patterns of the same route, as /Inventory/Index */
    readonly aliases?: readonly string[];
    /** The names Node reads from ?handler= on this page (pages/handlers.ts) */
    readonly handlers?: readonly string[];
    /**
     * The handler that takes a large file, without one the whole route, for these roles ("Admin,Manager"): the front lets its
     * body be up to maxBody bytes and sets it no clock (front/limits.ts bodyLimits). For every other request the usual limits
     * stay (#65 step 11).
     */
    readonly upload?: { readonly handler?: string; readonly roles: string; readonly maxBody: number };
    /**
     * The module the route belongs to: while it is off, the route is an empty 404 (lib/module-guard.ts). The routes about a
     * module that answer all the same have none; test/module-off.test.ts lists them with their reason.
     */
    readonly module?: string;
    /** The app gets the shell context as for a page, with the client's address; the route is none, so no HEAD. */
    readonly shell?: true;
    /**
     * No route of the app but a step of the front (front/steps.ts): not in tests/contract/routes.json but by hand in
     * routes-extra.json. test/routes-table.test.ts compares both.
     */
    readonly extra?: true;
}

const ADMIN = 'Admin';
const WRITERS = 'Admin,Manager';
const SIGNED_IN = '*';

export const ROUTES: readonly RouteEntry[] = [
    // The translation files, the language switch and the app manifests (#65 step 3c), open to everyone
    { method: 'GET', pattern: '/i18n/{code}.js', roles: null },
    { method: 'GET', pattern: '/language/{code}', roles: null },
    { method: 'GET', pattern: '/manifest.webmanifest', roles: null },
    { method: 'GET', pattern: '/terminal.webmanifest', roles: null },
    // Sign-out (step 5)
    { method: 'POST', pattern: '/Auth/Logout', roles: null },
    // The Test buttons of the notifications and the webhook endpoints (step 6)
    { method: 'POST', pattern: '/api/ntfy/test', roles: ADMIN },
    { method: 'POST', pattern: '/api/webhooks/{id:int}/test', roles: ADMIN, module: 'webhooks' },
    { method: 'GET', pattern: '/api/webhooks', roles: ADMIN, module: 'webhooks' },
    { method: 'POST', pattern: '/api/webhooks', roles: ADMIN, module: 'webhooks' },
    { method: 'POST', pattern: '/api/webhooks/{id:int}', roles: ADMIN, module: 'webhooks' },
    { method: 'POST', pattern: '/api/webhooks/{id:int}/delete', roles: ADMIN, module: 'webhooks' },
    // Vendors, costs, valuation and forecast (step 7e)
    { method: 'GET', pattern: '/api/vendors', roles: SIGNED_IN, module: 'maintenance' },
    { method: 'GET', pattern: '/api/vendors/search', roles: SIGNED_IN, module: 'maintenance' },
    { method: 'GET', pattern: '/api/vendors/{id:int}', roles: SIGNED_IN, module: 'maintenance' },
    { method: 'POST', pattern: '/api/vendors', roles: WRITERS, module: 'maintenance' },
    { method: 'PUT', pattern: '/api/vendors/{id:int}', roles: WRITERS, module: 'maintenance' },
    { method: 'DELETE', pattern: '/api/vendors/{id:int}', roles: WRITERS, module: 'maintenance' },
    { method: 'POST', pattern: '/api/vendors/quick-create', roles: 'Admin,Manager', module: 'maintenance' },
    { method: 'GET', pattern: '/api/cost/item/{itemId:int}', roles: SIGNED_IN, module: 'cost' },
    { method: 'POST', pattern: '/api/cost/item/{itemId:int}', roles: WRITERS, module: 'cost' },
    { method: 'GET', pattern: '/api/cost/valuation', roles: WRITERS, module: 'cost' },
    { method: 'GET', pattern: '/api/forecast', roles: WRITERS, module: 'forecast' },
    // The barcode lookup, the product data and the saved lookups (step 7f)
    { method: 'POST', pattern: '/api/barcode-lookup', roles: SIGNED_IN, module: 'lookup' },
    { method: 'GET', pattern: '/api/metadata', roles: SIGNED_IN, module: 'lookup' },
    { method: 'POST', pattern: '/api/metadata/{id:int}/refresh', roles: WRITERS, module: 'lookup' },
    { method: 'POST', pattern: '/api/metadata/{id:int}/delete', roles: WRITERS, module: 'lookup' },
    { method: 'POST', pattern: '/api/lookup/cache/clear', roles: ADMIN, module: 'lookup' },
    // The safety data sheets (step 7g)
    { method: 'GET', pattern: '/api/sds/item/{itemId:int}', roles: SIGNED_IN, module: 'sds' },
    { method: 'POST', pattern: '/api/sds/lookup', roles: WRITERS, module: 'sds' },
    { method: 'GET', pattern: '/api/sds', roles: WRITERS, module: 'sds' },
    { method: 'POST', pattern: '/api/sds/{id:int}/delete', roles: WRITERS, module: 'sds' },
    { method: 'POST', pattern: '/api/sds/cache/clear', roles: ADMIN, module: 'sds' },
    // The API keys, the Public API's reads and its document (step 7h); /api/v1 checks its key itself
    { method: 'GET', pattern: '/api/apikeys', roles: ADMIN, module: 'api' },
    { method: 'POST', pattern: '/api/apikeys', roles: ADMIN, module: 'api' },
    { method: 'POST', pattern: '/api/apikeys/{id:int}/rotate', roles: ADMIN, module: 'api' },
    { method: 'POST', pattern: '/api/apikeys/{id:int}/enabled', roles: ADMIN, module: 'api' },
    { method: 'POST', pattern: '/api/apikeys/{id:int}/delete', roles: ADMIN, module: 'api' },
    { method: 'GET', pattern: '/api/v1/consumables', roles: null },
    { method: 'GET', pattern: '/api/v1/consumables/{id:int}', roles: null },
    { method: 'GET', pattern: '/api/v1/consumables/by-sku/{sku}', roles: null },
    { method: 'GET', pattern: '/api/docs/v1/openapi.json', roles: null },
    // Its two stock changes and the bookings of one item (step 10a)
    { method: 'POST', pattern: '/api/v1/consumables/{id:int}/consume', roles: null },
    { method: 'POST', pattern: '/api/v1/consumables/{id:int}/restock', roles: null },
    { method: 'POST', pattern: '/api/inventory/checkout', roles: 'Admin,Manager,Staff' },
    { method: 'POST', pattern: '/api/inventory/checkin', roles: 'Admin,Manager,Staff' },
    // A return is taken back (#199)
    { method: 'POST', pattern: '/api/inventory/checkin/undo', roles: 'Admin,Manager,Staff' },
    { method: 'POST', pattern: '/api/inventory/lost', roles: WRITERS },
    { method: 'POST', pattern: '/api/inventory/found', roles: WRITERS },
    { method: 'POST', pattern: '/api/inventory/writeoff', roles: WRITERS },
    // The same for what was never lost (#455)
    { method: 'POST', pattern: '/api/inventory/writeoff/check', roles: WRITERS },
    { method: 'POST', pattern: '/api/inventory/writeoff/shelf', roles: WRITERS },
    { method: 'POST', pattern: '/api/inventory/consume', roles: 'Admin,Manager,Staff' },
    { method: 'POST', pattern: '/api/inventory/restock', roles: WRITERS },
    // Which piece with a serial number a checkout is about, and the serial numbers of an item (#10)
    { method: 'POST', pattern: '/api/inventory/units/link', roles: WRITERS },
    { method: 'POST', pattern: '/api/inventory/units/add', roles: WRITERS },
    { method: 'POST', pattern: '/api/inventory/units/rename', roles: WRITERS },
    { method: 'POST', pattern: '/api/inventory/units/remove', roles: WRITERS },
    // Its additional number (#457). It says itself that the module is off (stock/asset-number.ts)
    { method: 'POST', pattern: '/api/inventory/units/asset', roles: WRITERS },
    // Its condition (#455)
    { method: 'POST', pattern: '/api/inventory/units/condition', roles: 'Admin,Manager,Staff' },
    // The machines of clients, and the missing number of an own one (#11). What is there can be changed and deleted while the module is off
    { method: 'POST', pattern: '/api/machines/client/add', roles: 'Admin,Manager,Staff', module: 'machines' },
    { method: 'POST', pattern: '/api/machines/client/change', roles: WRITERS },
    { method: 'POST', pattern: '/api/machines/client/delete', roles: WRITERS },
    { method: 'POST', pattern: '/api/machines/number', roles: 'Admin,Manager,Staff', module: 'machines' },
    { method: 'GET', pattern: '/api/machines/client/{id:int}', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/clients/{id:int}/machines', roles: SIGNED_IN },
    // Scan lists and moves (step 10c). Every role: Node first answers a page of another account (409), then the role (403)
    { method: 'POST', pattern: '/api/inventory/move', roles: 'Admin,Manager,Staff' },
    // A location with what is in it into another one (#23)
    { method: 'POST', pattern: '/api/inventory/locations/move', roles: 'Admin,Manager,Staff' },
    { method: 'POST', pattern: '/api/scan/move', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/scan/move/{requestId}', roles: SIGNED_IN },
    // The user guide and the offline page (step 8f)
    { method: 'GET', pattern: '/UserGuide', roles: SIGNED_IN, page: true, aliases: ['/UserGuide/Index'] },
    { method: 'GET', pattern: '/Offline', roles: null, page: true },
    // The dashboard and the public stock page, read only (step 8g)
    { method: 'GET', pattern: '/', roles: SIGNED_IN, page: true },
    { method: 'GET', pattern: '/Public', roles: null, page: true, aliases: ['/Public/Index'] },
    // The Reports page and its files (step 9)
    {
        method: 'GET', pattern: '/Reports', roles: 'Admin,Manager,Viewer', page: true, module: 'reports', aliases: ['/Reports/Index'],
        handlers: ['ExportAuditCsv', 'ExportCheckoutsCsv', 'ExportCsv', 'ExportJobsCsv', 'ExportLostCsv', 'ExportPiecesCsv', 'ExportSoftwareCsv'],
    },
    // The shared label sizes of its Barcode Sheet (#14)
    { method: 'POST', pattern: '/api/label-sizes', roles: WRITERS, module: 'labels' },
    // The sign-in page with its brake (step 8h); the front checks the POST's token first
    { method: 'GET', pattern: '/Auth/Login', roles: null, page: true },
    { method: 'POST', pattern: '/Auth/Login', roles: null, page: true },
    // The forgot page with its brake, which sends the reset mail itself, and the reset page (step 8i)
    { method: 'GET', pattern: '/Auth/ForgotPassword', roles: null, page: true },
    { method: 'POST', pattern: '/Auth/ForgotPassword', roles: null, page: true },
    { method: 'GET', pattern: '/Auth/ResetPassword', roles: null, page: true },
    { method: 'POST', pattern: '/Auth/ResetPassword', roles: null, page: true },
    // The first-run setup page (step 8j); front/first-run.ts sends every page here while there is no account
    { method: 'GET', pattern: '/Auth/Setup', roles: null, page: true },
    { method: 'POST', pattern: '/Auth/Setup', roles: null, page: true },
    // The mail settings and the test mail (#12); on a provider-hosted site Node lets only the first admin in
    { method: 'GET', pattern: '/api/mail/settings', roles: ADMIN, module: 'email' },
    { method: 'POST', pattern: '/api/mail/settings', roles: ADMIN, module: 'email' },
    { method: 'POST', pattern: '/api/mail/test', roles: ADMIN, module: 'email' },
    // Who gets mails about what, the summary now, and everybody's own switches (#13)
    { method: 'GET', pattern: '/api/mail/notify', roles: ADMIN, module: 'email' },
    { method: 'POST', pattern: '/api/mail/notify', roles: ADMIN, module: 'email' },
    { method: 'POST', pattern: '/api/mail/summary', roles: ADMIN, module: 'email' },
    { method: 'GET', pattern: '/Account', roles: SIGNED_IN, page: true },
    { method: 'POST', pattern: '/Account', roles: SIGNED_IN, page: true, handlers: ['Accent', 'ChangePassword'] },
    // The reads of the stock, the number templates and the clients (step 10b)
    { method: 'GET', pattern: '/api/inventory/status', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/inventory/status/{id:int}', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/inventory/item/{id:int}', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/inventory/units/{id:int}', roles: SIGNED_IN },
    // What happened to one item, for its window (#236)
    { method: 'GET', pattern: '/api/inventory/item/{id:int}/audit', roles: WRITERS, module: 'audit' },
    // "Check now" on the screen of the audit history
    { method: 'POST', pattern: '/api/audit/check', roles: ADMIN, module: 'audit' },
    { method: 'GET', pattern: '/api/inventory/kit/status/{id:int}', roles: SIGNED_IN, module: 'kits' },
    { method: 'GET', pattern: '/api/inventory/search', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/search/items', roles: SIGNED_IN, module: 'search' },
    { method: 'GET', pattern: '/api/search/past', roles: SIGNED_IN, module: 'search' },
    { method: 'GET', pattern: '/api/inventory/available', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/scan', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/jobs/item/{id:int}', roles: SIGNED_IN, module: 'jobs' },
    { method: 'GET', pattern: '/api/number-templates', roles: WRITERS, module: 'numbers' },
    { method: 'GET', pattern: '/api/clients/search', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/clients/{id:int}', roles: SIGNED_IN },
    // What a client had, and its file (step 9)
    { method: 'GET', pattern: '/api/clients/{id:int}/history', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/clients/{id:int}/history.csv', roles: SIGNED_IN },
    // The clients: their changes, the page with its CSV import, and the Terminal (step 10f). The import is for Admin and
    // Manager; its handler refuses the others with 403 and the reason (#83)
    { method: 'POST', pattern: '/api/clients', roles: WRITERS },
    { method: 'PUT', pattern: '/api/clients/{id:int}', roles: WRITERS },
    { method: 'DELETE', pattern: '/api/clients/{id:int}', roles: WRITERS },
    { method: 'POST', pattern: '/api/clients/quick-create', roles: 'Admin,Manager,Staff' },
    { method: 'GET', pattern: '/Clients', roles: SIGNED_IN, page: true, aliases: ['/Clients/Index'] },
    { method: 'POST', pattern: '/Clients', roles: SIGNED_IN, page: true, aliases: ['/Clients/Index'], handlers: ['ImportCsv'] },
    // The prepared orders (#454). Only what begins something belongs to the module: an open order can be finished while it is off
    { method: 'GET', pattern: '/Orders', roles: SIGNED_IN, page: true, aliases: ['/Orders/Index'] },
    { method: 'GET', pattern: '/api/orders', roles: SIGNED_IN },
    { method: 'GET', pattern: '/api/orders/{id:int}', roles: SIGNED_IN },
    { method: 'POST', pattern: '/api/orders', roles: 'Admin,Manager,Staff', module: 'orders' },
    { method: 'POST', pattern: '/api/orders/{id:int}', roles: 'Admin,Manager,Staff' },
    { method: 'POST', pattern: '/api/orders/{id:int}/ready', roles: 'Admin,Manager,Staff' },
    { method: 'POST', pattern: '/api/orders/{id:int}/add', roles: 'Admin,Manager,Staff', module: 'orders' },
    { method: 'POST', pattern: '/api/orders/{id:int}/putback', roles: 'Admin,Manager,Staff' },
    { method: 'POST', pattern: '/api/orders/{id:int}/handover', roles: 'Admin,Manager,Staff' },
    { method: 'POST', pattern: '/api/orders/{id:int}/cancel', roles: 'Admin,Manager,Staff' },
    // What is agreed with the clients (#461)
    { method: 'GET', pattern: '/Services', roles: SIGNED_IN, page: true, aliases: ['/Services/Index'], module: 'services' },
    { method: 'GET', pattern: '/api/services/{id:int}', roles: SIGNED_IN, module: 'services' },
    { method: 'GET', pattern: '/api/clients/{id:int}/services', roles: SIGNED_IN, module: 'services' },
    { method: 'POST', pattern: '/api/services/add', roles: 'Admin,Manager', module: 'services' },
    { method: 'POST', pattern: '/api/services/change', roles: 'Admin,Manager', module: 'services' },
    { method: 'POST', pattern: '/api/services/delete', roles: 'Admin,Manager', module: 'services' },
    { method: 'POST', pattern: '/api/services/assign', roles: 'Admin,Manager,Staff', module: 'services' },
    // The software and the licences that can be on devices (#459)
    { method: 'GET', pattern: '/Software', roles: SIGNED_IN, page: true, aliases: ['/Software/Index'], module: 'software' },
    { method: 'GET', pattern: '/api/software/{id:int}', roles: SIGNED_IN, module: 'software' },
    { method: 'POST', pattern: '/api/software/add', roles: WRITERS, module: 'software' },
    { method: 'POST', pattern: '/api/software/change', roles: WRITERS, module: 'software' },
    { method: 'POST', pattern: '/api/software/delete', roles: WRITERS, module: 'software' },
    { method: 'POST', pattern: '/api/software/{id:int}/key', roles: WRITERS, module: 'software' },
    { method: 'GET', pattern: '/api/software/choices', roles: 'Admin,Manager,Staff', module: 'software' },
    { method: 'POST', pattern: '/api/software/find', roles: 'Admin,Manager,Staff', module: 'software' },
    { method: 'POST', pattern: '/api/software/put', roles: 'Admin,Manager,Staff', module: 'software' },
    { method: 'POST', pattern: '/api/software/take', roles: 'Admin,Manager,Staff', module: 'software' },
    { method: 'POST', pattern: '/api/software/version', roles: 'Admin,Manager,Staff', module: 'software' },
    { method: 'POST', pattern: '/api/software/checked', roles: 'Admin,Manager,Staff', module: 'software' },
    { method: 'POST', pattern: '/api/software/renew', roles: WRITERS, module: 'software' },
    { method: 'POST', pattern: '/api/software/quiet', roles: WRITERS, module: 'software' },
    // The seals on cases and servers (#460)
    { method: 'GET', pattern: '/api/seals/{id:int}', roles: SIGNED_IN, module: 'seals' },
    { method: 'POST', pattern: '/api/seals/put', roles: 'Admin,Manager,Staff', module: 'seals' },
    { method: 'POST', pattern: '/api/seals/look', roles: 'Admin,Manager,Staff', module: 'seals' },
    { method: 'POST', pattern: '/api/seals/open', roles: 'Admin,Manager,Staff', module: 'seals' },
    { method: 'POST', pattern: '/api/seals/after-all', roles: 'Admin,Manager,Staff', module: 'seals' },
    { method: 'POST', pattern: '/api/seals/wrong-number', roles: 'Admin,Manager,Staff', module: 'seals' },
    // The scan views (#462)
    { method: 'GET', pattern: '/api/scan/views', roles: 'Admin,Manager,Staff', module: 'scan-views' },
    { method: 'GET', pattern: '/api/scan/waiting', roles: 'Admin,Manager,Staff', module: 'scan-views' },
    { method: 'POST', pattern: '/api/scan/review', roles: 'Admin,Manager,Staff', module: 'scan-views' },
    { method: 'GET', pattern: '/Terminal', roles: 'Admin,Manager,Staff', page: true, aliases: ['/Terminal/Index'] },
    // Kits and maintenance (step 10e)
    { method: 'GET', pattern: '/api/inventory/kit/{id:int}/components', roles: SIGNED_IN, module: 'kits' },
    { method: 'POST', pattern: '/api/inventory/kit/link', roles: WRITERS, module: 'kits' },
    { method: 'POST', pattern: '/api/inventory/kit/unlink', roles: WRITERS, module: 'kits' },
    { method: 'POST', pattern: '/api/inventory/kit/quantity', roles: WRITERS, module: 'kits' },
    { method: 'POST', pattern: '/api/inventory/kit/checkout', roles: 'Admin,Manager,Staff', module: 'kits' },
    { method: 'POST', pattern: '/api/inventory/kit/checkin', roles: 'Admin,Manager,Staff' },
    { method: 'POST', pattern: '/api/inventory/kit/lost', roles: WRITERS, module: 'kits' },
    { method: 'GET', pattern: '/api/inventory/kit/reconcile/meta/{kitCheckoutId:int}', roles: 'Admin,Manager,Staff' },
    { method: 'GET', pattern: '/api/inventory/kit/reconcile/pending', roles: WRITERS },
    { method: 'POST', pattern: '/api/inventory/kit/reconcile', roles: WRITERS, module: 'kits' },
    { method: 'GET', pattern: '/api/inventory/maintenance/status/{id:int}', roles: SIGNED_IN, module: 'maintenance' },
    { method: 'POST', pattern: '/api/inventory/maintenance/schedule', roles: WRITERS, module: 'maintenance' },
    { method: 'POST', pattern: '/api/inventory/maintenance/out', roles: WRITERS, module: 'maintenance' },
    { method: 'POST', pattern: '/api/inventory/maintenance/return', roles: WRITERS, module: 'maintenance' },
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
    // The import of items from a CSV file (step 10i)
    { method: 'POST', pattern: '/api/inventory/import', roles: WRITERS },
    // The Settings page (step 11). Node checks the role of each handler (modules/settings/handlers.ts). A restore uploads the whole
    // database; a certificate, the largest of the other forms, stays far below the usual limit of 30 MB
    {
        method: 'GET', pattern: '/Settings', roles: 'Admin,Manager,Viewer', page: true, aliases: ['/Settings/Index'],
        handlers: ['CategoryItemsJson', 'DownloadBackup', 'LocationItemsJson', 'LocationsJson', 'RestoreAnswer', 'TagItemsJson'],
    },
    {
        method: 'POST', pattern: '/Settings', roles: 'Admin,Manager,Viewer', page: true, aliases: ['/Settings/Index'],
        handlers: [
            'AddCategory', 'AddCondition', 'AddNumberTemplate', 'AddTag', 'AddUser', 'ChangePassword', 'ClearHttpsCert', 'ClearNtfyToken', 'CreateLocation',
            'DeleteCategory', 'DeleteCondition', 'DeleteLocation', 'DeleteNumberTemplate', 'DeleteTag', 'DeleteUser', 'EditCategory', 'EditCondition', 'EditNumberTemplate',
            'EditTag', 'EditUser', 'PutLocation', 'RenameLocation', 'RestoreBackup', 'SaveGeneral', 'SaveHttps', 'SaveInternet', 'SaveLetsEncrypt',
            'SaveModule', 'SaveNotifications', 'SavePublicBaseUrl', 'SavePublicViewSetting',
            'SetCheckPlace', 'SetItemCategory', 'SetItemLocation', 'SetItemTag', 'ToggleModule', 'TogglePublicItem',
            'ToggleSuspend',
        ],
        upload: { handler: 'RestoreBackup', roles: ADMIN, maxBody: 4_294_967_296 },
    },
    // An update from the browser (#103): its signature file, its package of at most 2 GiB, the wish to install it, and its state
    { method: 'POST', pattern: '/api/updates/signature', roles: ADMIN, shell: true },
    {
        method: 'POST', pattern: '/api/updates/package/{id}', roles: ADMIN, shell: true,
        upload: { roles: ADMIN, maxBody: 2_147_483_648 },
    },
    { method: 'POST', pattern: '/api/updates/{id}/install', roles: ADMIN, shell: true },
    { method: 'POST', pattern: '/api/updates/{id}/discard', roles: ADMIN, shell: true },
    { method: 'GET', pattern: '/api/updates/status', roles: ADMIN, shell: true },
    // A certificate with other names (#103); it takes the same way to the updater, and its state is that of the updates
    { method: 'POST', pattern: '/api/certificates/names', roles: ADMIN, shell: true },
    // The reset of the admin password on the server itself: open, as the key file of the data folder decides (accounts/local-key.ts)
    { method: 'POST', pattern: '/api/local/reset-admin', roles: null, page: true },
    // The hosting itself (step 12). /Error is in the frame of a page but has no page: true, as it takes every method anyway
    { method: 'GET', pattern: '/health', roles: null },
    { method: 'GET', pattern: '/Error', roles: null },
    // The certificate a device needs to trust this server (#103), for everybody and over plain HTTP, too
    { method: 'GET', pattern: '/ca.crt', roles: null },
    { method: 'GET', pattern: '/ca.pem', roles: null },
    { method: 'GET', pattern: '/ca-new.crt', roles: null },
    // For programs on this computer: the key of accounts/local-key.ts instead of a sign-in
    { method: 'GET', pattern: '/api/local/status', roles: null, shell: true },
    { method: 'POST', pattern: '/api/admin/restart', roles: ADMIN },
    // Answered before any match (hosting/acme/challenges.ts); here for the list and the tests
    { method: 'GET', pattern: '/.well-known/acme-challenge/{token}', roles: null, extra: true },
    { method: 'GET', pattern: '/api/docs', roles: null, extra: true },
    { method: 'GET', pattern: '/api/docs/{**file}', roles: null, extra: true },
];
