// GET /Reports (alias /Reports/Index, HEAD by Hono), the Reports page and its four files (#65 step 9; Index.cshtml.cs
// before): for Admin, Manager and Viewer, read only. ?handler= names a file (tabs.ts HANDLERS); with none, or with a
// name the page does not have, the page answers, showing the tab of ?tab=. While the Reports module is off, the page and
// its files are an empty 404 (lib/module-guard.ts).
//
// One request reads in one read transaction, only what its tab or file shows; the transaction ends before anything is
// rendered. The tables that grow with the stock and its use (items, tags, serial numbers, checkouts, movements,
// activity, the audit history) are read in pages of at most 1,000 rows, and the markup and the lines of a file are made in parts of at most
// 1,000: between two of them the event loop is free, and a request given up stops there. Sorting and grouping in memory
// leave the event loop free too, but go on to their end. Read in one go are the clients, one client's records, the kits' members, the
// locations, the maintenance schedules and the kits to reconcile.
//
// The page holds the sign-in's token (the layout), so tokenHeaders; a failure shows the error page in the frame. A file
// has none of these headers, and its failure is an empty 500. Before its first byte it is in the audit history (sendFile).
import type { Context, Hono } from 'hono';
import { exported, type AuditEvent } from '../../audit/events.ts';
import type { Db } from '../../db/sqlite.ts';
import { empty } from '../../lib/answers.ts';
import { csvDownload } from '../../lib/csv.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { refused } from '../../lib/guard.ts';
import { today, zoneOfPage } from '../../lib/zone.ts';
import { pageContext, requestShell, type PageContext, type PageDeps } from '../../pages/context.ts';
import { markPage } from '../../pages/error-page.ts';
import { pageHandler } from '../../pages/handlers.ts';
import { tokenHeaders } from '../../pages/headers.ts';
import { partsResponse, renderParts, type Html } from '../../pages/html.ts';
import { holderIn, inCheckByItem, type Holder } from '../../stock/check-places.ts';
import { itemTags, reportItems, stopWith } from '../../stock/items.ts';
import { pendingReconciliations } from '../../stock/kits.ts';
import { placesAbove } from '../../stock/place-tree.ts';
import { anyPiece, ownShelves, serialNumbers } from '../../stock/units.ts';
import { language, roles, user } from '../../visitor.ts';
import { historyReport } from '../audit/report.ts';
import { kits } from '../kits/module.ts';
import { read } from '../manifest.ts';
import { enabledMap, isOn } from '../registry.ts';
import { checkoutsCsv, fileName, inventoryCsv, jobsCsv, lostCsv } from './csv.ts';
import { activityReport } from './data/activity.ts';
import { checkoutList } from './data/checkout-list.ts';
import { jobReport } from './data/jobs.ts';
import { itemLabels, locationLabels, serialLabels, sheetSizes } from './data/labels.ts';
import { clientNames } from './data/lookups.ts';
import { lostReport, writtenOffReport } from './data/lost.ts';
import { maintenanceReport } from './data/maintenance.ts';
import { expiryReport, incompleteKits, stockReport, takeInventory } from './data/stock.ts';
import { reportQuery, type ReportQuery } from './query.ts';
import { HANDLERS, REPORT_READERS, type Gates, type Handler } from './tabs.ts';
import { activityTab } from './view/activity.ts';
import { auditTab } from './view/audit.ts';
import { barcodesTab } from './view/barcodes.ts';
import { checkoutsTab } from './view/checkouts.ts';
import { expiryTab } from './view/expiry.ts';
import { inventoryTab } from './view/inventory.ts';
import { jobsTab } from './view/jobs.ts';
import { kitsTab } from './view/kits.ts';
import { lostTab } from './view/lost.ts';
import { maintenanceTab } from './view/maintenance.ts';
import { forecastTab, valuationTab } from './view/money.ts';
import { reportsBody, reportsFrame } from './view/page.ts';
import { reconcileTab } from './view/reconcile.ts';
import { stockTab } from './view/stock.ts';

interface Moment {
    /** The clock, ms since 1970 */
    readonly now: number;
    /** The site's time zone and its day */
    readonly zone: string;
    readonly today: string;
    /** The account that asks */
    readonly viewer: number | null;
}

const lost = (db: Db, { lost: view }: ReportQuery, zone: string, texts: { readonly unknown: string; readonly holder: Holder }) =>
    (view.writtenOff ? writtenOffReport(db, view, zone, texts) : lostReport(db, texts));

/** Reads what the tab shows; its markup is made when it is asked for, after the read. */
async function content(db: Db, ctx: PageContext, query: ReportQuery, { now, zone, today: day, viewer }: Moment, signal: AbortSignal): Promise<Iterable<Html>> {
    const { lang, texts } = ctx;
    const unknown = texts.t('Unknown'), holder = holderIn(texts.t);
    switch (query.tab.name) {
        case 'stock': return stockTab(ctx, stockReport(await reportItems(db)), day, inCheckByItem(db));
        case 'checkout': {
            const rows = await checkoutList(db, query.checkouts, { zone, now, unknown, holder });
            return checkoutsTab(ctx, { filter: query.checkouts, rows, clients: clientNames(db) });
        }
        case 'lost': return lostTab(ctx, query.lost, await lost(db, query, zone, { unknown, holder }));
        case 'inventory': {
            const above = placesAbove(db);
            return inventoryTab(ctx, await takeInventory(await reportItems(db), lang, above), inCheckByItem(db), await ownShelves(db), above);
        }
        case 'kits': return kitsTab(ctx, incompleteKits(await reportItems(db), lang));
        case 'reconcile': return reconcileTab(ctx, pendingReconciliations(db));
        case 'expiry': return expiryTab(ctx, expiryReport(await reportItems(db), day));
        case 'barcodes': {
            const { show, pick } = query.labels;
            const shared = sheetSizes(db, lang, ctx.roles.some((r) => r === 'Admin' || r === 'Manager'));
            const sheet = { show, shared, hasSerials: anyPiece(db), withoutSku: 0 };
            if (show === 'locations') return barcodesTab(ctx, { ...sheet, labels: locationLabels(db, lang, pick, shared.sizes) });
            if (show === 'serials') return barcodesTab(ctx, { ...sheet, labels: await serialLabels(db, lang, pick, shared.sizes) });
            return barcodesTab(ctx, { ...sheet, ...itemLabels(stockReport(await reportItems(db)), shared.sizes) });
        }
        case 'activity': return activityTab(ctx, query.activity, await activityReport(db, query.activity, { zone, signal }));
        case 'audit': return auditTab(ctx, query.audit, await historyReport(db, query.audit, { texts, modules: ctx.modules, zone, ownZone: ctx.shell.tz === ctx.shell.zone, viewer, signal }));
        case 'valuation': return valuationTab(ctx);
        case 'forecast': return forecastTab(ctx);
        case 'maintenance': return maintenanceTab(ctx, await maintenanceReport(db, day));
        case 'jobs': return jobsTab(ctx, query.jobs, await jobReport(db, query.jobs, { lang, now, deleted: texts.t('Deleted item') }));
    }
}

const gatesOf = (db: Db, c: Context): Gates =>
    ({ roles: roles(c) ?? [], modules: enabledMap(db), reconcile: read(db, kits.form.reconcileEnabled) });

async function page(c: Context, deps: PageDeps, access: DbAccess, now: number): Promise<Response> {
    markPage(c, (failed) => pageContext(failed, deps));
    const ctx = pageContext(c, deps);
    const { signal } = c.req.raw;
    const zone = zoneOfPage(ctx.shell);
    const moment = { now, zone, today: today(zone, now), viewer: user(c)?.id ?? null };
    const { gates, query, tab } = await access.readPaged(async (db) => {
        stopWith(db, signal);
        const shown = gatesOf(db, c);
        const asked = reportQuery(c.req.url, shown, moment.today);
        return { gates: shown, query: asked, tab: await content(db, ctx, asked, moment, signal) };
    });
    const parts = await renderParts(reportsFrame(ctx, query), reportsBody(ctx, query, gates, now, tab), signal);
    tokenHeaders(c);
    return partsResponse(c, parts);
}

/** What a filter is in the audit history: only what is set, and of a text somebody searched for only that there was one, as it may be a client's name. */
function filtersOf(given: Readonly<Record<string, string | number | boolean | null>>, searched: Readonly<Record<string, string | null>> = {}): Pick<AuditEvent, 'values' | 'hidden'> {
    const set = Object.entries(given).filter((entry): entry is [string, string | number | true] => entry[1] !== null && entry[1] !== false);
    return {
        values: Object.fromEntries(set.map(([name, value]) => [name, value === true ? 'yes' : value])),
        hidden: Object.fromEntries(Object.entries(searched).filter(([, text]) => text !== null).map(([name]) => [name, 'set'])),
    };
}

async function download(c: Context, deps: PageDeps, access: DbAccess, handler: Handler, now: number): Promise<Response> {
    const { signal } = c.req.raw;
    const lang = language(c);
    const zone = zoneOfPage(requestShell(c));
    const day = today(zone, now);
    const t = deps.texts.translator(lang), unknown = t('Unknown'), holder = holderIn(t);
    const read = <T>(body: (db: Db, query: ReportQuery) => Promise<T>): Promise<T> => access.readPaged((db) => {
        stopWith(db, signal);
        return body(db, reportQuery(c.req.url, gatesOf(db, c), day));
    });
    /** Sends the file once its entry is in the audit history: which list, its filters and its rows; else 503 and no file. */
    const sendFile = async (kind: Parameters<typeof fileName>[0], parts: readonly string[], rows: number, { values, hidden }: ReturnType<typeof filtersOf> = {}): Promise<Response> =>
        await exported(c, access, { values: { list: kind, ...values, rows }, ...(hidden === undefined ? {} : { hidden }) }) ?? csvDownload(c, fileName(kind, day), parts);
    switch (handler) {
        case 'ExportCsv': {
            const { items, tags, serials } = await read(async (db) => ({ items: (await reportItems(db)).items, tags: await itemTags(db), serials: await serialNumbers(db) }));
            return sendFile('inventory', await inventoryCsv(items, tags, serials, signal), items.length);
        }
        case 'ExportCheckoutsCsv': {
            const { rows, filter } = await read(async (db, { checkouts: filter }) => ({ filter, rows: await checkoutList(db, filter, { zone, now, unknown, holder }) }));
            const { show, clientId, from, to, onlyOverdue, text } = filter;
            return sendFile('checkouts', await checkoutsCsv(rows, lang, signal), rows.length, filtersOf({ show, clientId, from, to, onlyOverdue }, { text }));
        }
        case 'ExportJobsCsv': {
            const found = await read(async (db, { jobs: filter }) => (isOn(db, 'jobs') ? { filter, jobs: await jobReport(db, filter, { lang, now, deleted: t('Deleted item') }) } : null));
            if (found === null) return empty(c, 404);
            const { jobs, filter: { show, jobNumber, item, client } } = found;
            const rows = jobs.reduce((sum, { consumables, reusables }) => sum + consumables.length + reusables.reduce((n, { checkouts }) => n + checkouts.length, 0), 0);
            return sendFile('jobs', await jobsCsv(jobs, lang, signal), rows, filtersOf({ show }, { jobNumber, item, client }));
        }
        case 'ExportLostCsv': {
            const { rows, filter: { writtenOff, from, to } } = await read(async (db, query) => ({ rows: (await lost(db, query, zone, { unknown, holder })).rows, filter: query.lost }));
            return sendFile(writtenOff ? 'written-off' : 'lost', await lostCsv(rows, lang, signal), rows.length, filtersOf({ from, to }));
        }
    }
}

export function registerReportsRoutes(app: Hono, deps: PageDeps, now: () => number): void {
    app.get('/Reports', (c: Context) => {
        const no = refused(c, deps.db, REPORT_READERS);
        if (no !== null) return no;
        const handler = pageHandler(c, HANDLERS);
        return handler === null ? page(c, deps, deps.db!, now()) : download(c, deps, deps.db!, handler, now());
    });
}
