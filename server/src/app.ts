// The app behind the front (front/start.ts): every route of routes/table.ts, called in this process with the internal key,
// the sign-in and the frame of a page in X-Internal-* headers (front/steps.ts). It opens no port of its own. Each module
// registers its routes here; where a route is described: the file it is imported from.
import { Hono } from 'hono';
import { registerLocalReset } from './accounts/local-reset.ts';
import { registerHealth } from './front/health.ts';
import { keyCheck } from './key.ts';
import { errorText, log as writeLog } from './log.ts';
import { registerManifestRoutes } from './modules/app-manifest/routes.ts';
import { registerAuditRoutes } from './modules/audit/routes.ts';
import { registerClientHistoryRoutes } from './modules/clients/history.ts';
import { registerClientReadRoutes } from './modules/clients/read.ts';
import { registerClientRoutes } from './modules/clients/routes.ts';
import { registerCostRoutes } from './modules/cost/routes.ts';
import { registerDashboardPage } from './modules/dashboard/routes.ts';
import { registerForecastRoutes } from './modules/forecast/routes.ts';
import { registerItemImportRoute } from './modules/inventory/import-route.ts';
import { registerLabelRoutes } from './modules/labels/routes.ts';
import { KeyCheck } from './modules/public-api/check.ts';
import { registerKeyRoutes } from './modules/public-api/keys.ts';
import { registerOpenApiRoute } from './modules/public-api/openapi.ts';
import { registerV1Routes } from './modules/public-api/v1.ts';
import { registerPublicViewPage } from './modules/public-view/routes.ts';
import { CacheLog } from './modules/lookup/cache.ts';
import { registerInventoryRoutes } from './modules/inventory/routes.ts';
import { registerLookupRoutes } from './modules/lookup/routes.ts';
import { registerOrderRoutes } from './modules/orders/routes.ts';
import { registerServiceRoutes } from './modules/services/routes.ts';
import { registerSoftwareRoutes } from './modules/software/routes.ts';
import { registerReportsRoutes } from './modules/reports/routes.ts';
import { registerSdsRoutes } from './modules/sds/routes.ts';
import { NO_HOST, registerSettings } from './modules/settings/index.ts';
import { registerBookRoutes } from './modules/stock/book-routes.ts';
import { registerUnitRoutes } from './modules/stock/unit-routes.ts';
import { registerItemRoutes } from './modules/stock/item-routes.ts';
import { registerKitRoutes } from './modules/kits/kit-routes.ts';
import { registerMachineRoutes } from './modules/machines/routes.ts';
import { registerMaintenanceRoutes } from './modules/maintenance/maintenance-routes.ts';
import { registerSealRoutes } from './modules/seals/routes.ts';
import { registerSearchRoutes } from './modules/search/routes.ts';
import { registerStockReadRoutes } from './modules/stock/read-routes.ts';
import { registerScanRoutes } from './modules/stock/scan-routes.ts';
import { registerScanViewRoutes } from './modules/scan-views/routes.ts';
import { registerTerminalPage } from './modules/terminal/routes.ts';
import { registerVendorRoutes } from './modules/maintenance/vendors/routes.ts';
import { registerEndpointRoutes } from './modules/webhooks/endpoints.ts';
import { registerMailNotifyRoutes } from './modules/email/mail-notify-routes.ts';
import { registerMailRoutes } from './modules/email/mail-routes.ts';
import { registerNotifyRoutes } from './notify/routes.ts';
import type { NotifyContext } from './notify/sender.ts';
import { registerCaFiles } from './hosting/ca-routes.ts';
import type { HostState } from './hosting/host-state.ts';
import { registerLocalStatus } from './hosting/local-status.ts';
import { registerRestart } from './hosting/restart.ts';
import { jsonError } from './lib/answers.ts';
import { notNow, type DbAccess } from './lib/db-access.ts';
import { moduleGuard } from './lib/module-guard.ts';
import type { Lookups } from './lib/outbound/get.ts';
import { registerUpdateRoutes } from './modules/updates/routes.ts';
import type { Texts } from './modules/texts/catalog.ts';
import { registerTextRoutes } from './modules/texts/routes.ts';
import { registerLogout } from './signin/logout.ts';
import { registerForgotPage } from './signin/pages/forgot.ts';
import { registerLoginPage, signInParts, type SignInParts } from './signin/pages/login.ts';
import { registerResetPage } from './signin/pages/reset.ts';
import { registerSetupPage } from './signin/pages/setup.ts';
import type { SessionStore } from './signin/store.ts';
import type { Assets } from './pages/assets.ts';
import { registerAccountPage } from './pages/account.ts';
import { errorAnswer, registerErrorPage } from './pages/error-page.ts';
import { registerNotFoundPage } from './pages/not-found.ts';
import { registerOfflinePage } from './pages/offline.ts';
import { registerUserGuidePage } from './modules/guide/page.ts';
import { NO_ZONES, type TimeZones } from './lib/time-zones.ts';
import { language } from './visitor.ts';

export { CULTURE_HEADER, ROLES_HEADER } from './visitor.ts';
export const KEY_HEADER = 'X-Internal-Key';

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
    /** The time zones of the setup page (lib/time-zones.ts); without them, only the device time zone. */
    readonly zones?: TimeZones;
    /** The sign-in pages' brake, hash turns, address rules, hashes and times (signin/pages/login.ts); the tests set some. */
    readonly signin?: Partial<SignInParts>;
    /** What the server knows about itself (hosting/host-state.ts); without it, NO_HOST. */
    readonly host?: HostState | null;
}

const NO_VERSIONS: Assets = { folder: '', asset: (path) => path };

// log is replaceable for the in-process tests.
export function createApp(key: string, texts: Texts, log: typeof writeLog = writeLog, options: AppOptions = {}): Hono {
    const sessions = options.sessions ?? null;
    const notify = options.notify ?? null;
    const hasKey = keyCheck(key);
    const app = new Hono();

    // Every request needs the key, also one for an unknown path: only the front calls it.
    app.use('*', async (c, next) => {
        if (!hasKey(c.req.header(KEY_HEADER))) {
            log('warn', 'request without the right internal key', { method: c.req.method, path: c.req.path });
            return c.body(null, 401);
        }
        await next();
    });
    const db = options.db ?? null;
    // Every route of a module, before it runs
    app.use('*', moduleGuard(db));

    registerTextRoutes(app, texts);
    const assets = options.assets ?? NO_VERSIONS;
    registerManifestRoutes(app, texts, assets);
    registerLogout(app, sessions, db, log);
    registerNotifyRoutes(app, notify, texts, log);
    registerEndpointRoutes(app, notify, texts, log);
    const now = options.now ?? Date.now;
    const mail = { db, notify, sessions, texts, log, now };
    registerMailRoutes(app, mail);
    registerMailNotifyRoutes(app, mail);
    registerVendorRoutes(app, db, texts, now);
    registerCostRoutes(app, db, texts, now);
    registerForecastRoutes(app, db, now);
    registerLabelRoutes(app, db, texts, now);
    registerBookRoutes(app, db, texts, now, log);
    registerUnitRoutes(app, db, texts, now, log);
    registerMachineRoutes(app, db, texts, now, log);
    registerItemRoutes(app, db, texts, now, log);
    registerItemImportRoute(app, db, texts, now, log);
    registerStockReadRoutes(app, db, texts, now);
    registerAuditRoutes(app, db, texts, log);
    registerSearchRoutes(app, db, texts);
    registerKitRoutes(app, db, texts, now, log);
    registerMaintenanceRoutes(app, db, texts, now, log);
    registerClientReadRoutes(app, db);
    registerClientHistoryRoutes(app, db, texts, now);
    registerScanRoutes(app, db, texts, now, log);
    registerScanViewRoutes(app, db, texts, now, log);
    registerSealRoutes(app, db, texts, now, log);
    // One cache log for both, so a broken LookupCache is one line, not one a module
    const lookupOptions = { db, lookups: options.outbound ?? null, texts, now, cacheLog: new CacheLog(log) };
    registerLookupRoutes(app, lookupOptions);
    registerSdsRoutes(app, lookupOptions);
    // One key check, so a key's rate counts its v1 reads and its stock POSTs together
    const keys = db === null ? null : new KeyCheck(db, now, log);
    registerKeyRoutes(app, db, texts, now);
    registerV1Routes(app, db, keys, log, now);
    registerOpenApiRoute(app);
    const pages = { texts, assets, db };
    const host = options.host ?? NO_HOST;
    registerUserGuidePage(app, { ...pages, version: host.app.version });
    registerDashboardPage(app, { ...pages, host }, now);
    registerPublicViewPage(app, pages, now);
    registerReportsRoutes(app, pages, now);
    registerClientRoutes(app, pages, texts, now, log);
    registerOrderRoutes(app, pages, texts, now, log);
    registerServiceRoutes(app, pages, texts, now, log);
    registerSoftwareRoutes(app, pages, texts, now, log);
    registerTerminalPage(app, pages);
    registerInventoryRoutes(app, pages, now);
    // One brake, one set of hash turns for the four pages
    const signin = signInParts(log, options.signin);
    registerLoginPage(app, pages, sessions, log, signin, now);
    registerForgotPage(app, pages, log, signin, notify, now);
    registerResetPage(app, pages, log, signin, now);
    registerSetupPage(app, pages, sessions, options.zones ?? NO_ZONES, log, signin, now);
    const settings = { ...pages, sessions, signIn: signin, zones: options.zones ?? NO_ZONES, app: host.app, host, log, now };
    registerSettings(app, settings);
    registerAccountPage(app, settings);
    registerUpdateRoutes(app, { db, sessions, texts, host, log, now });
    registerLocalReset(app, db, signin, log, now);
    registerOfflinePage(app, texts);
    registerHealth(app, db);
    registerErrorPage(app, pages);
    registerNotFoundPage(app, pages);
    registerRestart(app, db, host.app.supervised, log);
    registerLocalStatus(app, db, host);
    registerCaFiles(app, host);

    app.notFound((c) => c.body(null, 404));
    // A request the client cut off, as a body read it ends (the client hung up, or the front ended a
    // body too large or badly framed), is the client's doing, not a failure of Node: debug, and 400, which nobody reads.
    app.onError((error, c) => {
        const fields = { method: c.req.method, path: c.req.path, error: errorText(error) };
        if (c.req.raw.signal.aborted || ((error as { code?: unknown }).code === 'ECONNRESET' && error.message === 'aborted')) {
            log('debug', 'request aborted', fields);
            return c.body(null, 400);
        }
        // A page GET or HEAD gets the error page in the frame, and the line has the request id which that page shows;
        // other routes answer empty
        const away = notNow(error), failed = errorAnswer(c, away === null ? 500 : 503, pages);
        log('error', 'request failed', failed === null ? fields : { ...fields, requestId: failed.requestId });
        return failed?.page ?? (away === null ? c.body(null, 500) : jsonError(c, 503, texts.translator(language(c))(away)));
    });
    return app;
}
