// The per-service switches of the online lookups and the Clear button of the cache (#65 step 7f, brief 9.6), in the
// card "Connections to the internet" (wwwroot/js/lookup-sources.js):
//   GET /api/lookup/sources        Admin: {openlibrary, upcitemdb, openfoodfacts, pubchem} as booleans
//   POST /api/lookup/sources       Admin: all four booleans required; {}, a partial body or a null switch answers 400
//                                  {"error": "The request is not valid."} and writes nothing, so a missing switch never
//                                  turns a service off; else the four rows in one transaction, {success: true}
//   POST /api/lookup/cache/clear   Admin: every LookupCache row deleted, {success: true, removed}
// No module check (decision 53): the card lists every connection whatever its module says, and an admin may switch a
// service off before switching its module on. The settings are in the manifests of lookup and sds: on unless "false",
// stored "true" or "false"; the module switches lookup and sds still gate the lookups.
import type { Hono } from 'hono';
import { ok } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { refused } from '../../lib/guard.ts';
import { bindBody } from '../../lib/json-body.ts';
import type { Service } from '../../lib/outbound/get.ts';
import { setValue } from '../../lib/settings.ts';
import type { Db } from '../../db/sqlite.ts';
import { read, switchText, type Switch } from '../manifest.ts';
import { sds } from '../sds/module.ts';
import type { Texts } from '../texts/catalog.ts';
import { language } from '../../visitor.ts';
import { clearCache } from './cache.ts';
import { lookup } from './module.ts';

export const SERVICES_IN_ORDER: readonly Service[] = ['openlibrary', 'upcitemdb', 'openfoodfacts', 'pubchem'];
const SETTINGS: Readonly<Record<Service, Switch>> = { ...lookup.own, ...sds.own };

/** Whether a service is on: its switch is not "false". */
export const serviceOn = (db: Db, service: Service): boolean => read(db, SETTINGS[service]);

export function readSwitches(db: Db): Record<Service, boolean> {
    return Object.fromEntries(SERVICES_IN_ORDER.map((s) => [s, serviceOn(db, s)])) as Record<Service, boolean>;
}

const REQUIRED = { type: 'bool', required: true } as const;
const SWITCHES = {
    fields: { openlibrary: REQUIRED, upcitemdb: REQUIRED, openfoodfacts: REQUIRED, pubchem: REQUIRED },
    phase: 'binding',
    onError: 'json',
} as const;
const ADMIN = ['Admin'];

export function registerSwitchRoutes(app: Hono, db: DbAccess | null, texts: Texts, now: () => number): void {
    app.get('/api/lookup/sources', (c) => refused(c, db, ADMIN) ?? ok(c, db!.read(readSwitches)));

    app.post('/api/lookup/sources', async (c) => {
        const stop = refused(c, db, ADMIN);
        if (stop !== null) return stop;
        const input = await bindBody(c, SWITCHES, texts.translator(language(c)), () => null);
        if (input instanceof Response) return input;
        const at = new Date(now());
        await db!.write((d) => {
            for (const s of SERVICES_IN_ORDER) setValue(d, SETTINGS[s].key, switchText(SETTINGS[s], input[s]), at);
        });
        return ok(c, { success: true });
    });

    app.post('/api/lookup/cache/clear', async (c) => {
        const stop = refused(c, db, ADMIN);
        if (stop !== null) return stop;
        const removed = await db!.write(clearCache);
        return ok(c, { success: true, removed });
    });
}
