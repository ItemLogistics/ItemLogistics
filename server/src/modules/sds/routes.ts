// The routes of the safety data sheets (#65 step 7g), answered as the .NET handlers answered them (Program.cs before
// 7g; the answers are recorded in tests/contract/expected), with the changes of brief 10:
//   GET /api/sds/item/{itemId:int}     any signed-in visitor: the item's sheets, by Source
//   POST /api/sds/lookup?itemId=&name= Admin, Manager: PubChem's sheet for a name, attached to the item (itemId > 0)
//                                      or only shown (a preview, for an item not made yet)
//   GET /api/sds                       Admin, Manager: every sheet, the newest first, with its item's name
//   POST /api/sds/{id:int}/delete      Admin, Manager: always {success: true}; also deletes the saved answer of its name
//   POST /api/sds/cache/clear          Admin: every saved lookup deleted, as POST /api/lookup/cache/clear, which needs the
//                                      module lookup: {success: true, removed}
// The front checks the sign-in, the role and the token first. Every route needs the module sds (off by
// default; off: 404 without a body, before anything of the request is read, lib/module-guard.ts). The lookup checks, in this
// order: itemId bound (missing or no int: an empty 400), the name (blank: 400 "name required"), the item (itemId > 0
// that does not exist: 404 "Item not found." before going online), PubChem's switch ("This source is switched off."),
// the saved answer (../lookup/cache.ts: a sheet 30 days, a miss with its suggestions 1 day, also while PubChem is
// down), a name of exactly "." or ".." (a dot segment would move the path: answered as a miss without asking), then
// PubChem (pubchem.ts; no connection: "Lookup failed: no connection.").
// An attach replaces the item's sheets in one BEGIN IMMEDIATE after the fetch, the item checked again there (a restore
// may have come in between: 404, nothing written); .NET deleted and saved in two steps, so a failure between them lost
// the old sheet.
import type { Hono } from 'hono';
import { whoOf } from '../../audit/who.ts';
import { apiDate, empty, jsonError, ok, routeInt } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import { isBlank, toLowerNet, trimNet } from '../../lib/dotnet-case.ts';
import { refused, SIGNED_IN } from '../../lib/guard.ts';
import type { Lookups } from '../../lib/outbound/get.ts';
import { bindRouteQuery } from '../../lib/query.ts';
import { all, efDate, get, int, run, type Db, type Row } from '../../db/sqlite.ts';
import type { Texts } from '../texts/catalog.ts';
import { language } from '../../visitor.ts';
import { writeLeft } from '../lookup/barcode.ts';
import { clearCache, deleteCache, MISS_DAYS, readCache, SHEET_DAYS, writeCache, type CacheEntry, type CacheLog } from '../lookup/cache.ts';
import { serviceOn } from '../lookup/switches.ts';
import { fetchSheet, type Fetched, type Sheet } from './pubchem.ts';

const ADMIN = ['Admin'];
const WRITERS = ['Admin', 'Manager'];
const LOOKUP = { fields: { itemId: 'int', name: 'string?' }, onError: 'aspnet' } as const;
const SAVED = 'InventoryItemId, Source, ChemicalName, Cid, CasNumber, SignalWord, Pictograms, HazardStatements, PrecautionaryStatements, '
    + 'SdsUrl, FetchedAt';
const COLUMNS = `Id, ${SAVED}`;

/** A sheet as the routes answer it (Program.SdsJson); itemName after the item's id for the list of every sheet. */
const sheetJson = (r: Row, itemName?: string): Json => ({
    id: Number(r['Id']), inventoryItemId: Number(r['InventoryItemId']), ...(itemName === undefined ? {} : { itemName }),
    source: r['Source'] as string, chemicalName: r['ChemicalName'] as string, cid: r['Cid'] as string | null,
    casNumber: r['CasNumber'] as string | null, signalWord: r['SignalWord'] as string | null, pictograms: r['Pictograms'] as string | null,
    hazardStatements: r['HazardStatements'] as string | null, precautionaryStatements: r['PrecautionaryStatements'] as string | null,
    sdsUrl: r['SdsUrl'] as string | null, fetchedAt: apiDate(r['FetchedAt']),
});

const itemExists = (db: Db, id: number): boolean => get(db, 'SELECT 1 AS x FROM InventoryItems WHERE Id = ?', int(id)) !== undefined;

/** The row of a sheet as .NET built it: Id 0 until it is saved. */
const sheetRow = (itemId: number, name: string, s: Sheet, fetchedAt: string): Row => ({
    Id: 0, InventoryItemId: itemId, Source: 'pubchem', ChemicalName: name, Cid: s.cid, CasNumber: s.casNumber, SignalWord: s.signalWord,
    Pictograms: s.pictograms, HazardStatements: s.hazardStatements, PrecautionaryStatements: s.precautionaryStatements, SdsUrl: s.sdsUrl,
    FetchedAt: fetchedAt,
});

/** Replaces the item's sheets with this one; its row with the new id, or undefined when the item is gone. */
function attach(db: Db, row: Row, cache: readonly CacheEntry[], at: Date, cacheLog: CacheLog): Row | undefined {
    const itemId = Number(row['InventoryItemId']);
    if (!itemExists(db, itemId)) return undefined;
    run(db, 'DELETE FROM SafetyDataSheets WHERE InventoryItemId = ?', int(itemId));
    const id = Number(db.prepare(`INSERT INTO SafetyDataSheets (${SAVED}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        int(itemId), 'pubchem', row['ChemicalName'] as string, row['Cid'] as string, row['CasNumber'] as string | null,
        row['SignalWord'] as string | null, row['Pictograms'] as string | null, row['HazardStatements'] as string | null,
        row['PrecautionaryStatements'] as string | null, row['SdsUrl'] as string, row['FetchedAt'] as string).lastInsertRowid);
    writeCache(db, cache, at, cacheLog);
    return { ...row, Id: id };
}

/** A saved answer as a fetch result; undefined for a row whose fields are not a sheet or a list of names. */
function fromCache(outcome: 'found' | 'miss', result: unknown): Fetched | undefined {
    const r = result as Record<string, unknown> | null;
    if (outcome === 'miss')
        return Array.isArray(r?.['suggestions']) && r['suggestions'].every((s) => typeof s === 'string')
            ? { kind: 'miss', suggestions: r['suggestions'] as string[], complete: false } : undefined;
    const texts = ['casNumber', 'signalWord', 'pictograms', 'hazardStatements', 'precautionaryStatements'];
    if (r === null || typeof r['cid'] !== 'string' || typeof r['sdsUrl'] !== 'string'
        || !texts.every((k) => r[k] === null || typeof r[k] === 'string')) return undefined;
    return { kind: 'found', sheet: r as unknown as Sheet, complete: false };
}

export interface SdsOptions {
    readonly db: DbAccess | null;
    readonly lookups: Lookups | null;
    readonly texts: Texts;
    readonly now: () => number;
    /** The lookup routes' cache log (app.ts): one line for a broken cache. */
    readonly cacheLog: CacheLog;
}

export function registerSdsRoutes(app: Hono, o: SdsOptions): void {
    const { db, texts, now, cacheLog } = o;

    app.get('/api/sds/item/:itemId', (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        const itemId = routeInt(c.req.param('itemId'));
        if (itemId === null) return empty(c, 404);
        return ok(c, db!.read((d) => all(d, `SELECT ${COLUMNS} FROM SafetyDataSheets WHERE InventoryItemId = ? ORDER BY Source`,
            int(itemId))).map((r) => sheetJson(r)));
    });

    app.post('/api/sds/lookup', async (c) => {
        const started = o.lookups?.now() ?? 0; // without the lookups: 503 below
        // Without the outbound lookups (a test app) it answers 503, as without the database
        const stop = refused(c, o.lookups === null ? null : db, WRITERS);
        if (stop !== null) return stop;
        const t = texts.translator(language(c));
        const query = bindRouteQuery(c, LOOKUP, t);
        if (query instanceof Response) return query;
        const name = trimNet(query.name ?? '');
        if (isBlank(name)) return ok(c, { error: 'name required' }, 400);
        const { itemId } = query;
        if (itemId > 0 && !db!.read((d) => itemExists(d, itemId))) return jsonError(c, 404, t('Item not found.'));
        const unasked = (error: string): Response => ok(c, { success: false, error, suggestions: [] });
        const key = toLowerNet(name);
        const at = new Date(now());
        const saved = db!.read((d) => (serviceOn(d, 'pubchem') ? { on: true, cached: readCache(d, 'pubchem', key, at, cacheLog) } : { on: false }));
        if (!saved.on) return unasked(t('This source is switched off.'));
        const cached = saved.cached === undefined ? undefined : fromCache(saved.cached.outcome, saved.cached.result);
        let fetched: Fetched;
        if (cached !== undefined) fetched = cached;
        // A dot segment would change the path (9.3); a long name is sent, as .NET sent it
        else if (name === '.' || name === '..') fetched = { kind: 'miss', suggestions: [], complete: false };
        else fetched = await fetchSheet(o.lookups!, name, o.lookups!.budget());
        if (fetched.kind === 'failed') return unasked(t('Lookup failed: no connection.'));
        const written = new Date(now());
        const left = writeLeft(o.lookups!, started);
        // Saving a result the request does not need (a miss, a preview) never fails it
        const save = async (entry: CacheEntry): Promise<void> => {
            try {
                await db!.write(whoOf(c), (d) => writeCache(d, [entry], written, cacheLog), left);
            } catch (error) {
                cacheLog.failed('write', error);
            }
        };
        if (fetched.kind === 'miss') {
            if (fetched.complete) await save({ service: 'pubchem', query: key, outcome: 'miss', result: { suggestions: fetched.suggestions }, days: MISS_DAYS });
            return ok(c, { success: false, error: t('No exact chemical match for "{0}".', name), suggestions: fetched.suggestions });
        }
        const { sheet } = fetched;
        // When PubChem was asked: a saved sheet keeps its date, so the sheet shows how old its data is (D14)
        const fetchedAt = cached !== undefined ? saved.cached!.fetchedAt : efDate(written);
        const entries: CacheEntry[] = fetched.complete ? [{ service: 'pubchem', query: key, outcome: 'found', result: {
            cid: sheet.cid, casNumber: sheet.casNumber, signalWord: sheet.signalWord, pictograms: sheet.pictograms,
            hazardStatements: sheet.hazardStatements, precautionaryStatements: sheet.precautionaryStatements, sdsUrl: sheet.sdsUrl,
        }, days: SHEET_DAYS }] : [];
        let row = sheetRow(itemId, name, sheet, fetchedAt);
        // itemId <= 0 is a preview (the Add modal, before the item exists): nothing but the saved answer is written
        if (itemId > 0) {
            const attached = await db!.write(whoOf(c), (d) => attach(d, row, entries, written, cacheLog), left);
            if (attached === undefined) return jsonError(c, 404, t('Item not found.'));
            row = attached;
        } else if (entries.length > 0) await save(entries[0]!);
        return ok(c, { success: true, sheets: [sheetJson(row)] });
    });

    app.get('/api/sds', (c) => {
        const stop = refused(c, db, WRITERS);
        if (stop !== null) return stop;
        return ok(c, db!.read((d) => {
            const rows = all(d, `SELECT ${COLUMNS} FROM SafetyDataSheets ORDER BY FetchedAt DESC`);
            const names = new Map(all(d, 'SELECT Id, Name FROM InventoryItems WHERE Id IN (SELECT InventoryItemId FROM SafetyDataSheets)')
                .map((r) => [Number(r['Id']), r['Name'] as string]));
            const t = texts.translator(language(c));
            const deleted = t('(deleted item)');
            return rows.map((r) => sheetJson(r, names.has(Number(r['InventoryItemId'])) ? names.get(Number(r['InventoryItemId']))! : deleted));
        }));
    });

    app.post('/api/sds/:id/delete', async (c) => {
        const stop = refused(c, db, WRITERS);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id'));
        if (id === null) return empty(c, 404);
        // The saved PubChem answer for its name goes with it (D14), so the next lookup of the name asks PubChem again
        await db!.write(whoOf(c), (d) => {
            const sheet = get(d, 'SELECT ChemicalName FROM SafetyDataSheets WHERE Id = ?', int(id));
            run(d, 'DELETE FROM SafetyDataSheets WHERE Id = ?', int(id));
            if (sheet !== undefined) deleteCache(d, 'pubchem', toLowerNet(trimNet(String(sheet['ChemicalName']))), cacheLog);
        });
        return ok(c, { success: true });
    });

    app.post('/api/sds/cache/clear', async (c) => refused(c, db, ADMIN) ?? ok(c, { success: true, removed: await db!.write(whoOf(c), clearCache) }));
}
