// The routes of the online product lookup (#65 step 7f), answered as the .NET handlers answered them (Program.cs before
// 7f; the answers are recorded in tests/contract/expected), with the changes of brief 9.2 and 9.5:
//   POST /api/barcode-lookup?barcode=          any signed-in visitor
//   GET /api/metadata                          any signed-in visitor
//   POST /api/metadata/{id:int}/refresh        Admin, Manager
//   POST /api/metadata/{id:int}/delete         Admin, Manager
// and the switches and the cache of switches.ts. The .NET app checks the sign-in, the role and the token, then forwards.
// Here: the barcode is bound first (missing: the empty 400 of Production, also with the module off), then the module
// lookup (on by default; off: 404 without a body), then the route's own checks.
import type { Context, Hono } from 'hono';
import { empty, jsonError, ok, routeInt } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { isBlank, trimNet } from '../../lib/dotnet-case.ts';
import { refused, SIGNED_IN } from '../../lib/guard.ts';
import type { Lookups } from '../../lib/outbound/get.ts';
import { bindRouteQuery } from '../../lib/query.ts';
import { moduleOn } from '../../lib/settings.ts';
import type { Texts } from '../texts/catalog.ts';
import { language } from '../../visitor.ts';
import { askAgain, barcodeJson, createBarcodeLookup, writeLeft } from './barcode.ts';
import type { CacheLog } from './cache.ts';
import { deleteMetadata, listMetadata, metadataById, saveRefreshMiss, updateMetadata } from './explorer.ts';
import { ANSWERED, serviceOf } from './sources.ts';
import { registerSwitchRoutes, serviceOn } from './switches.ts';

const WRITERS = ['Admin', 'Manager'];
const BARCODE = { fields: { barcode: 'string' }, phase: 'binding', onError: 'aspnet' } as const;

export interface LookupOptions {
    readonly db: DbAccess | null;
    readonly lookups: Lookups | null;
    readonly texts: Texts;
    readonly now: () => number;
    /** Shared with the safety data sheets (app.ts): one line for a broken cache. */
    readonly cacheLog: CacheLog;
}

export function registerLookupRoutes(app: Hono, o: LookupOptions): void {
    const { db, texts, now, cacheLog } = o;
    const lookUp = db === null || o.lookups === null ? null : createBarcodeLookup({ db, lookups: o.lookups, cacheLog, now });
    const moduleOff = (c: Context): Response | null => (db!.read((d) => moduleOn(d, 'lookup', true)) ? null : empty(c, 404));
    // Without the outbound lookups (a test app) the routes that go online answer 503, as without the database
    const stopped = (c: Context, roles: readonly string[] | typeof SIGNED_IN): Response | null =>
        refused(c, o.lookups === null ? null : db, roles);

    app.post('/api/barcode-lookup', async (c) => {
        const stop = stopped(c, SIGNED_IN);
        if (stop !== null) return stop;
        const query = await bindRouteQuery(c, BARCODE, texts.translator(language(c)), () => moduleOff(c));
        if (query instanceof Response) return query;
        const barcode = trimNet(query.barcode);
        if (isBlank(barcode)) return ok(c, 'barcode required', 400);
        const answer = await lookUp!(barcode);
        // Every source asked failed to connect: said as the refresh says it (#65 step 8e, owner decision O3)
        if (answer === 'offline') return ok(c, { success: false, error: texts.translator(language(c))('Lookup failed: no connection.') });
        return ok(c, answer.map(barcodeJson));
    });

    app.get('/api/metadata', (c) => refused(c, db, SIGNED_IN) ?? moduleOff(c) ?? ok(c, db!.read(listMetadata)));

    app.post('/api/metadata/:id/refresh', async (c) => {
        const started = o.lookups?.now() ?? 0; // without the lookups: 503 below
        // The write gets what is left of 12 s (brief 9.4), so the answer comes before the forwarder's 15 s
        const left = () => writeLeft(o.lookups!, started);
        const stop = stopped(c, WRITERS);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id'));
        if (id === null) return empty(c, 404);
        const t = texts.translator(language(c));
        const off = moduleOff(c);
        if (off !== null) return off;
        const row = db!.read((d) => metadataById(d, id));
        if (row === undefined) return jsonError(c, 404, t('Metadata not found.'));
        const service = serviceOf(String(row['Source']));
        const barcode = String(row['Barcode']);
        if (service !== undefined && !db!.read((d) => serviceOn(d, service)))
            return ok(c, { success: false, error: t('This source is switched off.') });
        const noData = ok(c, { success: false, error: t('No data returned from the source.') });
        if (service === undefined) return noData;
        const got = await askAgain(o.lookups!, service, barcode);
        if (got.kind === 'failed')
            return ANSWERED.has(got.failure) ? noData : ok(c, { success: false, error: t('Lookup failed: no connection.') });
        if (got.kind !== 'found') {
            const miss = { source: service, barcode };
            if (got.kind === 'miss') await db!.write((d) => saveRefreshMiss(d, miss, new Date(now()), cacheLog), left());
            return noData;
        }
        const item = await db!.write((d) => updateMetadata(d, id, got.product, new Date(now()), cacheLog), left());
        return item === undefined ? jsonError(c, 404, t('Metadata not found.')) : ok(c, { success: true, item });
    });

    app.post('/api/metadata/:id/delete', async (c) => {
        const stop = refused(c, db, WRITERS);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id'));
        if (id === null) return empty(c, 404);
        const off = moduleOff(c);
        if (off !== null) return off;
        const unlinked = await db!.write((d) => {
            const row = metadataById(d, id);
            return deleteMetadata(d, id, row === undefined ? undefined : serviceOf(String(row['Source'])), cacheLog);
        });
        if (unlinked === undefined) return jsonError(c, 404, texts.translator(language(c))('Metadata not found.'));
        return ok(c, { success: true, unlinked });
    });

    registerSwitchRoutes(app, db, texts, now);
}
