// The HTTP app. It answers /internal/health for the .NET app, the routes the .NET app forwards (routes/forwarded.ts:
// the translation files, the language switch and the two app manifests, #65 step 3c; POST /Auth/Logout, step 5c), and
// the test route the process tests reach through the .NET app (tests/node-host). The session service (#65 step 5,
// signin/) answers the internal session routes, which the .NET app's sign-in (Node/NodeSessionHandler.cs) calls. The
// notifications (#65 step 6, notify/routes.ts) answer the two Test buttons, notify/endpoints.ts the list, create and
// delete of the webhook endpoints (step 6d), notify/mail-routes.ts the mail settings and the test mail (#12), and
// notify/mail-notify-routes.ts who gets mails about what (#13); pages/account.ts is the page of the personal switches.
// The simple APIs of step 7 work on the database file (options.db): the vendors (modules/vendors), the costs and the valuation (modules/cost) and the
// forecast (modules/forecast), since 7e; the barcode lookup, the stored product data, the lookup switches and the
// saved lookups (modules/lookup), since 7f, and the safety data sheets (modules/sds), since 7g, with the online lookups
// of options.outbound; the API keys, the Public API (/api/v1) and its document (modules/public-api), since 7h, its two stock
// changes since 10a. The page kit of
// step 8 (pages/) answers /internal/layout, the frame of the .NET app's pages, and the error page of a failed page GET;
// since 8f the user guide page and the offline page, and the guide's files (modules/guide, options.guide); since 8g
// the dashboard (modules/dashboard) and the public stock page (modules/public-view), read only; since 8h the sign-in
// page with its brake on failed sign-ins (signin/pages/login.ts); since 8i the forgot page, which sends the reset mail
// itself, with its brake on reset requests, and the reset page (signin/pages/forgot.ts, reset.ts); since 8j the
// first-run setup page (signin/pages/setup.ts), its zones from options.zones. Since step 10a the bookings of one item
// (modules/stock/book-routes.ts), since 10c the lists of scanned items (modules/stock/scan-routes.ts), since 10i the items made,
// edited, deleted and converted (modules/stock/item-routes.ts) or imported (modules/inventory/import-route.ts), and POST /internal/pause, which holds the writes of DbAccess back during a restore (routes/pause.ts).
// Since 10b also the reads of the stock (modules/stock/read-routes.ts) and of the clients (modules/clients/read.ts);
// since step 9 the Reports page (modules/reports), which its module switches off, and what a client had
// (modules/clients/history.ts); since 10f the other routes and the page of the clients (modules/clients/routes.ts) and
// the Terminal (modules/terminal); since 10e the kits (modules/stock/kit-routes.ts) and the maintenance
// (modules/stock/maintenance-routes.ts); since 10h the Inventory page (modules/inventory).
// The Settings page of step 11 (modules/settings), the update check (lib/update-check.ts) and the reset of the admin
// password on the server (accounts/local-reset.ts) are served once routes/forwarded.ts has their entries; what a save changes that
// the .NET app keeps in memory goes back in a header of the answers (lib/reload.ts).

import { Hono } from 'hono';
import { registerLocalReset, RESET_ADMIN_PATH } from './accounts/local-reset.ts';
import { registerHealth } from './front/health.ts';
import { keyCheck } from './key.ts';
import { errorText, log as writeLog } from './log.ts';
import { registerManifestRoutes } from './modules/app-manifest/routes.ts';
import { registerClientHistoryRoutes } from './modules/clients/history.ts';
import { registerClientReadRoutes } from './modules/clients/read.ts';
import { registerClientRoutes } from './modules/clients/routes.ts';
import { registerCostRoutes } from './modules/cost/routes.ts';
import { registerDashboardPage } from './modules/dashboard/routes.ts';
import { registerForecastRoutes } from './modules/forecast/routes.ts';
import { registerItemImportRoute } from './modules/inventory/import-route.ts';
import { KeyCheck } from './modules/public-api/check.ts';
import { registerKeyRoutes } from './modules/public-api/keys.ts';
import { registerOpenApiRoute } from './modules/public-api/openapi.ts';
import { registerV1Routes } from './modules/public-api/v1.ts';
import { registerPublicViewPage } from './modules/public-view/routes.ts';
import { CacheLog } from './modules/lookup/cache.ts';
import { registerInventoryRoutes } from './modules/inventory/routes.ts';
import { registerLookupRoutes } from './modules/lookup/routes.ts';
import { registerReportsRoutes } from './modules/reports/routes.ts';
import { registerSdsRoutes } from './modules/sds/routes.ts';
import { SETTINGS_PATH } from './modules/settings/answer.ts';
import { NO_HOST, registerSettings } from './modules/settings/index.ts';
import { registerBookRoutes } from './modules/stock/book-routes.ts';
import { registerItemRoutes } from './modules/stock/item-routes.ts';
import { registerKitRoutes } from './modules/stock/kit-routes.ts';
import { registerMaintenanceRoutes } from './modules/stock/maintenance-routes.ts';
import { registerStockReadRoutes } from './modules/stock/read-routes.ts';
import { registerScanRoutes } from './modules/stock/scan-routes.ts';
import { registerTerminalPage } from './modules/terminal/routes.ts';
import { registerVendorRoutes } from './modules/vendors/routes.ts';
import { registerEndpointRoutes } from './notify/endpoints.ts';
import { registerMailNotifyRoutes } from './notify/mail-notify-routes.ts';
import { registerMailRoutes } from './notify/mail-routes.ts';
import { registerNotifyRoutes } from './notify/routes.ts';
import type { NotifyContext } from './notify/sender.ts';
import type { HostState } from './hosting/host-state.ts';
import { registerLocalStatus } from './hosting/local-status.ts';
import { registerRestart } from './hosting/restart.ts';
import type { DbAccess } from './lib/db-access.ts';
import type { Lookups } from './lib/outbound/get.ts';
import { registerReload } from './lib/reload.ts';
import { registerUpdateCheck, UPDATE_CHECK_PATH } from './lib/update-check.ts';
import type { Texts } from './modules/texts/catalog.ts';
import { registerTextRoutes } from './modules/texts/routes.ts';
import { FORWARDED } from './routes/forwarded.ts';
import { registerPauseRoute } from './routes/pause.ts';
import { registerSessionRoutes } from './signin/internal-routes.ts';
import { registerLogout } from './signin/logout.ts';
import { registerForgotPage } from './signin/pages/forgot.ts';
import { registerLoginPage, signInParts, type SignInParts } from './signin/pages/login.ts';
import { registerResetPage } from './signin/pages/reset.ts';
import { registerSetupPage } from './signin/pages/setup.ts';
import type { SessionStore } from './signin/store.ts';
import { CULTURE_HEADER } from './visitor.ts';
import type { Assets } from './pages/assets.ts';
import { registerAccountPage } from './pages/account.ts';
import { errorAnswer, registerErrorPage } from './pages/error-page.ts';
import { registerLayoutRoute } from './pages/layout-route.ts';
import { registerOfflinePage } from './pages/offline.ts';
import { registerUserGuidePage } from './pages/user-guide.ts';
import { NO_GUIDE, type Guide } from './modules/guide/files.ts';
import { NO_ZONES, type TimeZones } from './lib/time-zones.ts';
import { registerGuideRoutes } from './modules/guide/routes.ts';

export { CULTURE_HEADER, ROLES_HEADER } from './visitor.ts';
export const KEY_HEADER = 'X-Internal-Key';
// The .NET app forwards it only in Development (NodeHostRules.TestPath), so the process tests can see what arrives.
export const TEST_PATH = '/test/node-echo';

/**
 * What the routes work with: sessions and notify are null without a database (their routes answer 503); db is the
 * database file of the routes of #65 step 7 (lib/db-access.ts), outbound their online lookups (lib/outbound/get.ts).
 */
export interface AppOptions {
    readonly sessions?: SessionStore | null;
    readonly notify?: NotifyContext | null;
    readonly db?: DbAccess | null;
    readonly outbound?: Lookups | null;
    /** The clock of the step-7 routes (ms since 1970); the tests set it. */
    readonly now?: () => number;
    /** The versions of the pages' scripts and style sheets (pages/assets.ts); without them, links have none. */
    readonly assets?: Assets | null;
    /** The user guide's files (modules/guide/files.ts); without them, every /guide/ path answers 404. */
    readonly guide?: Guide | null;
    /** The time zones of the setup page (lib/time-zones.ts); without them, only the device time zone. */
    readonly zones?: TimeZones;
    /** The sign-in pages' brake, hash turns, address rules, hashes and times (signin/pages/login.ts); the tests set some. */
    readonly signin?: Partial<SignInParts>;
    /** What the server knows about itself and its tunnel (hosting/host-state.ts); without it, NO_HOST. */
    readonly host?: HostState | null;
    /** Only `start` sets it: the app also answers the routes of routes/hosting.ts. Under .NET they stay .NET's. */
    readonly hosting?: boolean;
}

const NO_VERSIONS: Assets = { folder: '', asset: (path) => path };

// log is replaceable for the in-process tests.
export function createApp(key: string, texts: Texts, log: typeof writeLog = writeLog, options: AppOptions = {}): Hono {
    const sessions = options.sessions ?? null;
    const notify = options.notify ?? null;
    const hasKey = keyCheck(key);
    const app = new Hono();

    // Every request needs the key, also one for an unknown path: other local programs learn nothing.
    app.use('*', async (c, next) => {
        if (!hasKey(c.req.header(KEY_HEADER))) {
            log('warn', 'request without the right internal key', { method: c.req.method, path: c.req.path });
            return c.body(null, 401);
        }
        await next();
    });
    registerReload(app, options.db ?? null);

    app.get('/internal/health', (c) => c.text('ok'));
    registerPauseRoute(app);
    registerTextRoutes(app, texts);
    registerManifestRoutes(app, texts);
    registerSessionRoutes(app, sessions, log);
    registerLogout(app, sessions, log);
    registerNotifyRoutes(app, notify, texts, log);
    registerEndpointRoutes(app, notify, texts, log);
    const db = options.db ?? null;
    const now = options.now ?? Date.now;
    const mail = { db, notify, sessions, texts, log, now };
    registerMailRoutes(app, mail);
    registerMailNotifyRoutes(app, mail);
    registerVendorRoutes(app, db, texts, now);
    registerCostRoutes(app, db, texts, now);
    registerForecastRoutes(app, db, now);
    registerBookRoutes(app, db, texts, now, log);
    registerItemRoutes(app, db, texts, now, log);
    registerItemImportRoute(app, db, texts, now, log);
    registerStockReadRoutes(app, db, texts);
    registerKitRoutes(app, db, texts, now, log);
    registerMaintenanceRoutes(app, db, texts, now, log);
    registerClientReadRoutes(app, db);
    registerClientHistoryRoutes(app, db, texts, now);
    registerScanRoutes(app, db, texts, now, log);
    // One cache log for both, so a broken LookupCache is one line, not one a module
    const lookupOptions = { db, lookups: options.outbound ?? null, texts, now, cacheLog: new CacheLog(log) };
    registerLookupRoutes(app, lookupOptions);
    registerSdsRoutes(app, lookupOptions);
    // One key check, so a key's rate counts its v1 reads and its stock POSTs together
    const keys = db === null ? null : new KeyCheck(db, now, log);
    registerKeyRoutes(app, db, texts, now);
    registerV1Routes(app, db, keys, log, now);
    registerOpenApiRoute(app);
    const pages = { texts, assets: options.assets ?? NO_VERSIONS, db };
    registerLayoutRoute(app, pages, log);
    registerUserGuidePage(app, pages);
    registerAccountPage(app, pages, sessions, now);
    registerDashboardPage(app, pages, now);
    registerPublicViewPage(app, pages, now);
    registerReportsRoutes(app, pages, now);
    registerClientRoutes(app, pages, texts, now, log);
    registerTerminalPage(app, pages);
    registerInventoryRoutes(app, pages, now);
    // One brake, one set of hash turns for the four pages
    const signin = signInParts(log, options.signin);
    registerLoginPage(app, pages, sessions, log, signin, now);
    registerForgotPage(app, pages, log, signin, notify, now);
    registerResetPage(app, pages, log, signin, now);
    registerSetupPage(app, pages, sessions, options.zones ?? NO_ZONES, log, signin, now);
    const host = options.host ?? NO_HOST;
    if (FORWARDED.some((r) => r.pattern === SETTINGS_PATH))
        registerSettings(app, { ...pages, sessions, signIn: signin, zones: options.zones ?? NO_ZONES, app: host.app, host, log, now });
    if (FORWARDED.some((r) => r.pattern === UPDATE_CHECK_PATH)) registerUpdateCheck(app, db, texts, host.app);
    if (FORWARDED.some((r) => r.pattern === RESET_ADMIN_PATH)) registerLocalReset(app, db, signin, log, now);
    registerOfflinePage(app, texts);
    registerGuideRoutes(app, options.guide ?? NO_GUIDE);
    if (options.hosting === true) {
        // The routes of routes/hosting.ts register here, one line each (#65 step 12)
        registerHealth(app, db);
        registerErrorPage(app, pages);
        registerRestart(app, host.app.supervised, log);
        registerLocalStatus(app, db, host);
    }

    // What reached Node: the language, the names (never the values) of the internal and proxy headers, and the options
    // Node was started with (the .NET app's argument line). Its X-Internal-Echo header must not reach the client.
    app.get(TEST_PATH, (c) => {
        const names = Object.keys(c.req.header()).sort();
        c.header('X-Internal-Echo', 'node');
        return c.json({
            server: 'node',
            culture: c.req.header(CULTURE_HEADER) ?? null,
            internal: names.filter((n) => n.startsWith('x-internal-')),
            proxy: names.filter((n) => /^(x-forwarded-|x-original-|forwarded$)/.test(n)),
            execArgv: process.execArgv,
        });
    });

    app.notFound((c) => c.body(null, 404));
    // A request the client cut off, as a body read it ends (the client hung up, or the .NET app ended the forward on a
    // body too large or badly framed), is the client's doing, not a failure of Node: debug, and 400, which nobody reads.
    app.onError((error, c) => {
        const fields = { method: c.req.method, path: c.req.path, error: errorText(error) };
        if (c.req.raw.signal.aborted || ((error as { code?: unknown }).code === 'ECONNRESET' && error.message === 'aborted')) {
            log('debug', 'request aborted', fields);
            return c.body(null, 400);
        }
        log('error', 'request failed', fields);
        // A page GET or HEAD gets the error page in the frame, as the .NET pages do in Production; other routes answer empty
        return errorAnswer(c) ?? c.body(null, 500);
    });
    return app;
}
