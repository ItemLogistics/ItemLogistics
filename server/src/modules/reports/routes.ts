// GET /Reports (alias /Reports/Index, HEAD by Hono), the Reports page and its seven files (#65 step 9; Index.cshtml.cs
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
import type { Db } from '../../db/db.ts';
import { empty } from '../../lib/answers.ts';
import { csvDownload } from '../../lib/csv.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { refused } from '../../lib/guard.ts';
import { today, zoneOfPage } from '../../lib/zone.ts';
import { pageContext, requestShell, type PageContext, type PageDeps } from '../../pages/context.ts';
import { markPage } from '../../pages/error-page.ts';
import { pageHandler } from '../../pages/handlers.ts';
import { pageTexts } from '../../pages/texts.ts';
import { tokenHeaders } from '../../pages/headers.ts';
import { partsResponse, renderParts, type Html } from '../../pages/html.ts';
import { holderIn, inCheckByItem, type Holder } from '../../stock/check-places.ts';
import { anyCondition, conditions } from '../../stock/conditions.ts';
import { itemTags, reportItems, stopWith } from '../../stock/items.ts';
import { pendingReconciliations } from '../../stock/kits.ts';
import { installedByItem } from '../../stock/machines.ts';
import { asideByItem } from '../../stock/order-lines.ts';
import { placesAbove } from '../../stock/place-tree.ts';
import { listServices, reportedServices, showsServices } from '../../stock/service-read.ts';
import { showsSoftware } from '../../stock/software-read.ts';
import { anyPiece, ownShelves, serialNumbers } from '../../stock/units.ts';
import { language, roles, user } from '../../visitor.ts';
import { assetNumberName, shownAssetNumberName } from '../asset-number/name.ts';
import { historyExport, historyReport, type HistoryQuery, type Refusal } from '../audit/report.ts';
import { kits } from '../kits/module.ts';
import { read } from '../manifest.ts';
import { enabledMap, isOn } from '../registry.ts';
import { sealNote } from '../seals/note.ts';
import { serviceColumn, servicesName, shownServices } from '../services/name.ts';
import { auditCsv, AuditRoom, checkoutsCsv, fileName, inventoryCsv, jobsCsv, lostCsv, piecesCsv, softwareCsv, type AuditFile, type PieceColumns, type Place } from './csv.ts';
import { activityReport } from './data/activity.ts';
import { checkoutList, inMachines, installedPieces, offersExpected } from './data/checkout-list.ts';
import { jobReport } from './data/jobs.ts';
import { itemLabels, locationLabels, sealLabels, serialLabels, sheetSizes } from './data/labels.ts';
import { clientNames } from './data/lookups.ts';
import { lostReport, writtenOffReport } from './data/lost.ts';
import { maintenanceReport } from './data/maintenance.ts';
import { pieceList } from './data/pieces.ts';
import { softwareList } from './data/software.ts';
import { expiryReport, incompleteKits, stockReport, takeInventory } from './data/stock.ts';
import { auditAsk, reportQuery, type ReportQuery } from './query.ts';
import { HANDLERS, readersOf, type Gates, type Handler } from './tabs.ts';
import { activityTab } from './view/activity.ts';
import { auditTab } from './view/audit.ts';
import { barcodesTab } from './view/barcodes.ts';
import { checkoutsTab, type ServiceChoices } from './view/checkouts.ts';
import { expiryTab } from './view/expiry.ts';
import { inventoryTab } from './view/inventory.ts';
import { jobsTab } from './view/jobs.ts';
import { kitsTab } from './view/kits.ts';
import { lostTab } from './view/lost.ts';
import { maintenanceTab } from './view/maintenance.ts';
import { forecastTab, valuationTab } from './view/money.ts';
import { queryString, reportsBody, reportsFrame } from './view/page.ts';
import type { Held } from './view/pagers.ts';
import { piecesTab } from './view/pieces.ts';
import { reconcileTab } from './view/reconcile.ts';
import { softwareTab } from './view/software.ts';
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

const heldPieces = (db: Db): Held => ({ inCheck: inCheckByItem(db), installed: installedByItem(db), aside: asideByItem(db) });

/** What the list of the checkouts can be narrowed down to (#461): the entries with a checkout in it, and the one it is narrowed down to now. */
function serviceChoices(db: Db, { texts: { t } }: PageContext, { service }: ReportQuery['checkouts']): ServiceChoices | null {
    const names = showsServices(db) ? shownServices(t, servicesName(db)) : null;
    if (names === null) return null;
    const reported = reportedServices(db);
    return { name: names.one, entries: listServices(db).filter(({ id }) => id === service || reported.has(id)) };
}

/** Reads what the tab shows; its markup is made when it is asked for, after the read. */
async function content(db: Db, ctx: PageContext, query: ReportQuery, { now, zone, today: day, viewer }: Moment, signal: AbortSignal): Promise<Iterable<Html>> {
    const { lang, texts } = ctx;
    const unknown = texts.t('Unknown'), holder = holderIn(texts.t);
    // Read here with the rows, so that it is the name while they were read
    const assetName = (): string | null => shownAssetNumberName(texts.t, assetNumberName(db));
    switch (query.tab.name) {
        case 'stock': return stockTab(ctx, stockReport(await reportItems(db)), day, heldPieces(db));
        case 'checkout': {
            const machines = inMachines(db), rows = await checkoutList(db, query.checkouts, { zone, now, unknown, holder, machines });
            const installed = await installedPieces(db, query.checkouts, machines);
            return checkoutsTab(ctx, { filter: query.checkouts, rows, clients: clientNames(db), installed, expected: await offersExpected(db, installed.all, machines), prepared: asideByItem(db).pieces.size > 0, services: serviceChoices(db, ctx, query.checkouts) });
        }
        case 'lost': return lostTab(ctx, query.lost, await lost(db, query, zone, { unknown, holder }), assetName());
        case 'pieces': return piecesTab(ctx, { filter: query.pieces, rows: await pieceList(db, query.pieces, lang, holder), name: assetName(), conditions: conditions(db) });
        case 'software': return softwareTab(ctx, { filter: query.software, rows: await softwareList(db, query.software, day, texts), name: assetName(), today: day });
        case 'inventory': {
            const above = placesAbove(db);
            return inventoryTab(ctx, await takeInventory(await reportItems(db), lang, above), heldPieces(db), await ownShelves(db), above);
        }
        case 'kits': return kitsTab(ctx, incompleteKits(await reportItems(db), lang));
        case 'reconcile': return reconcileTab(ctx, pendingReconciliations(db));
        case 'expiry': return expiryTab(ctx, expiryReport(await reportItems(db), day), asideByItem(db));
        case 'barcodes': {
            const { show, pick } = query.labels;
            const shared = sheetSizes(db, lang, ctx.roles.some((r) => r === 'Admin' || r === 'Manager'));
            const sheet = { show, shared, hasSerials: anyPiece(db), hasSeals: ctx.modules['seals'] === true, withoutSku: 0 };
            if (show === 'locations') return barcodesTab(ctx, { ...sheet, labels: locationLabels(db, lang, pick, shared.sizes) });
            if (show === 'serials') return barcodesTab(ctx, { ...sheet, labels: await serialLabels(db, lang, pick, shared.sizes) });
            if (show === 'seals') return barcodesTab(ctx, { ...sheet, labels: await sealLabels(db, lang, pick, shared.sizes, sealNote(db, texts.t)) });
            return barcodesTab(ctx, { ...sheet, ...itemLabels(stockReport(await reportItems(db)), shared.sizes) });
        }
        case 'activity': return activityTab(ctx, query.activity, await activityReport(db, query.activity, { zone, signal }));
        case 'audit': return auditTab(ctx, query.audit, await historyReport(db, query.audit, { texts, modules: ctx.modules, zone, ownZone: ctx.shell.tz === ctx.shell.zone, viewer, signal }), now);
        case 'valuation': return valuationTab(ctx);
        case 'forecast': return forecastTab(ctx);
        case 'maintenance': return maintenanceTab(ctx, await maintenanceReport(db, day));
        case 'jobs': return jobsTab(ctx, query.jobs, await jobReport(db, query.jobs, { lang, now, deleted: texts.t('Deleted item') }));
    }
}

const gatesOf = (db: Db, c: Context): Gates =>
    ({ roles: roles(c) ?? [], modules: enabledMap(db), reconcile: read(db, kits.form.reconcileEnabled), conditions: conditions(db), services: showsServices(db), software: showsSoftware(db) });

const columnsOf = (db: Db): PieceColumns => ({ asset: assetNumberName(db), conditions: anyCondition(db) });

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

/** The file of the audit history with its place in memory, to be given back; else why there is none, or 'choose' (historyExport). */
async function auditFile(db: Db, query: HistoryQuery, lang: string, room: AuditRoom, options: Parameters<typeof historyExport>[2]): Promise<{ readonly file: AuditFile; readonly item: number | null; readonly place: Place } | Refusal | 'choose'> {
    const place = room.take();
    if (place === null) return 'busy';
    let size = 0;
    try {
        const whole = await historyExport(db, query, options);
        if (whole === null) return 'file';
        if (whole === 'choose') return whole;
        const file = await auditCsv(whole.entries, whole.end, lang, options.signal);
        if (file === null) return 'size';
        size = file.size;
        return { file, item: whole.item?.id ?? null, place };
    } finally {
        place.keep(size);
    }
}

async function download(c: Context, deps: PageDeps, access: DbAccess, handler: Handler, now: number, room: AuditRoom): Promise<Response> {
    const { signal } = c.req.raw;
    const lang = language(c);
    const zone = zoneOfPage(requestShell(c));
    const day = today(zone, now);
    const t = deps.texts.translator(lang), unknown = t('Unknown'), holder = holderIn(t);
    const read = <T>(body: (db: Db, query: ReportQuery) => Promise<T>): Promise<T> => access.readPaged((db) => {
        stopWith(db, signal);
        return body(db, reportQuery(c.req.url, gatesOf(db, c), day));
    });
    /** Sends the file once its entry is in the audit history: which list, its filters and its rows; else 503 and no file. done: the file is no longer needed. */
    const sendFile = async (kind: Parameters<typeof fileName>[0], parts: readonly (string | Uint8Array)[], rows: number, { values, hidden }: ReturnType<typeof filtersOf> = {}, done = (): void => {}): Promise<Response> => {
        let sent = false;
        try {
            const no = await exported(c, access, { values: { list: kind, ...values, rows }, ...(hidden === undefined ? {} : { hidden }) });
            // Nobody reads the body of the answer to a HEAD
            sent = no === null && c.req.method !== 'HEAD';
            return no ?? csvDownload(c, fileName(kind, day), parts, done);
        } finally {
            if (!sent) done();
        }
    };
    switch (handler) {
        case 'ExportAuditCsv': {
            const found = await read(async (db, { audit }) => {
                const { modules } = gatesOf(db, c);
                if (modules['audit'] !== true) return null;
                // The English texts, as the other files have them in every language
                return { audit, made: await auditFile(db, audit, lang, room, { texts: pageTexts(deps.texts, 'en'), modules, zone, viewer: user(c)?.id ?? null, signal }) };
            });
            if (found === null) return empty(c, 404);
            const { audit, made } = found;
            // The page says why there is no file
            if (typeof made === 'string') {
                const refused: Record<string, string> = made === 'choose' ? {} : { refused: made };
                return new Response(null, { status: 302, headers: { Location: `/Reports?${queryString({ tab: 'audit', ...auditAsk(audit), ...refused })}`, 'Content-Length': '0' } });
            }
            const { from, to, by, kind, origin, batch } = audit, who: Record<string, string | number> = by === null ? {} : by === 'server' ? { user: by } : 'key' in by ? { apiKey: by.key } : { user: by.account };
            const { file, item, place } = made, done = (): void => place.keep(0);
            signal.addEventListener('abort', done, { once: true });
            return sendFile('audit', file.parts, file.rows, filtersOf(batch === null ? { from, to, ...who, kind, origin, item } : { batch }), done);
        }
        case 'ExportCsv': {
            const { items, tags, serials } = await read(async (db) => ({ items: (await reportItems(db)).items, tags: await itemTags(db), serials: await serialNumbers(db) }));
            return sendFile('inventory', await inventoryCsv(items, tags, serials, signal), items.length);
        }
        case 'ExportCheckoutsCsv': {
            const { rows, filter, column } = await read(async (db, { checkouts: filter }) => ({ filter, column: serviceColumn(db), rows: await checkoutList(db, filter, { zone, now, unknown, holder }) }));
            const { show, clientId, service = null, from, to, onlyOverdue, text } = filter;
            return sendFile('checkouts', await checkoutsCsv(rows, lang, signal, { service: column }), rows.length, filtersOf({ show, clientId, service, from, to, onlyOverdue }, { text }));
        }
        case 'ExportJobsCsv': {
            const found = await read(async (db, { jobs: filter }) => (isOn(db, 'jobs') ? { filter, jobs: await jobReport(db, filter, { lang, now, deleted: t('Deleted item') }) } : null));
            if (found === null) return empty(c, 404);
            const { jobs, filter: { show, jobNumber, item, client } } = found;
            const rows = jobs.reduce((sum, { consumables, reusables }) => sum + consumables.length + reusables.reduce((n, { checkouts }) => n + checkouts.length, 0), 0);
            return sendFile('jobs', await jobsCsv(jobs, lang, signal), rows, filtersOf({ show }, { jobNumber, item, client }));
        }
        case 'ExportLostCsv': {
            const { rows, columns, filter: { writtenOff, from, to } } = await read(async (db, query) => ({ rows: (await lost(db, query, zone, { unknown, holder })).rows, columns: columnsOf(db), filter: query.lost }));
            return sendFile(writtenOff ? 'written-off' : 'lost', await lostCsv(rows, lang, signal, columns), rows.length, filtersOf({ from, to }));
        }
        case 'ExportPiecesCsv': {
            const found = await read(async (db, { pieces: filter }) => {
                const columns = columnsOf(db);
                return columns.asset === null && !columns.conditions ? null : { columns, filter, rows: await pieceList(db, filter, lang, holder) };
            });
            if (found === null) return empty(c, 404);
            const { columns, rows, filter: { text, onlyNumbered, condition } } = found;
            return sendFile('serial-numbers', await piecesCsv(rows, lang, columns, signal), rows.length, filtersOf({ onlyNumbered, condition }, { text }));
        }
        case 'ExportSoftwareCsv': {
            const found = await read(async (db, { software: filter }) => (showsSoftware(db) ? { filter, asset: assetNumberName(db), rows: await softwareList(db, filter, day, pageTexts(deps.texts, lang)) } : null));
            if (found === null) return empty(c, 404);
            const { rows, asset, filter: { text, kind, show } } = found;
            return sendFile('software', await softwareCsv(rows, lang, deps.texts.translator('en'), asset, signal), rows.length, filtersOf({ kind: kind === 'all' ? null : kind, show }, { text }));
        }
    }
}

export function registerReportsRoutes(app: Hono, deps: PageDeps, now: () => number): void {
    const room = new AuditRoom();
    app.get('/Reports', (c: Context) => {
        const handler = pageHandler(c, HANDLERS);
        const no = refused(c, deps.db, readersOf(handler));
        if (no !== null) return no;
        return handler === null ? page(c, deps, deps.db!, now()) : download(c, deps, deps.db!, handler, now(), room);
    });
}
