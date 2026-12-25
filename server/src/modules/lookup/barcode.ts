// The barcode lookup (#65 step 7f, brief 9.2 to 9.5): stored products first, else the sources that are on, asked at
// once within the request's budget of 10 s (lib/outbound/get.ts), the products found saved and answered in the fixed
// order of the sources.
//   - Stored ProductMetadata rows of the barcode: answered as they are, ordered by Source (binary), nothing asked.
//   - Per source, in this order: its switch (off: not asked, its saved answers not read), its saved miss (cache.ts),
//     then get.ts (the down state, then the network).
//   - Lookups of one barcode at the same time share one promise; the write re-reads ProductMetadata inside its
//     BEGIN IMMEDIATE and answers the rows it finds instead of saving the products twice (no unique index: it would
//     break the inserts of the release before).
//   - Nothing found: [], unless at least one source was asked and every source asked failed for a connection reason
//     (connectionFailed): then 'offline', which the route answers as {success: false, error: "Lookup failed: no
//     connection."} (#65 step 8e, owner decision O3). No source asked (all off, none fitting the code, or each with a
//     saved miss), a mix of a miss and a failure, and a saved miss of a source that is on and fits the code stay []: a
//     miss, fresh or saved, is a true "not found" of that source.
import type { Who } from '../../audit/who.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { WRITE_DEADLINE_MS } from '../../lib/db-access.ts';
import type { Json } from '../../lib/dotnet-json.ts';
import type { Lookups } from '../../lib/outbound/get.ts';
import { all, efDate, type Db, type Row } from '../../db/sqlite.ts';
import { CacheLog, MISS_DAYS, readCache, writeCache, type CacheEntry } from './cache.ts';
import { ask, asks, BARCODE_SERVICES, connectionFailed, type Asked, type BarcodeService, type Product } from './sources.ts';
import { serviceOn } from './switches.ts';

const COLUMNS = 'Id, Barcode, Source, Name, Description, ImageUrl, Brand, Category, Size, Weight, FetchedAt';

/** A row as the barcode lookup answers it. */
export const barcodeJson = (r: Row): Json => ({
    id: Number(r['Id']), source: r['Source'] as string, name: r['Name'] as string, description: r['Description'] as string | null,
    imageUrl: r['ImageUrl'] as string | null, brand: r['Brand'] as string | null, category: r['Category'] as string | null,
    size: r['Size'] as string | null, weight: r['Weight'] as string | null,
});

export const storedRows = (db: Db, barcode: string): Row[] =>
    all(db, `SELECT ${COLUMNS} FROM ProductMetadata WHERE Barcode = ? ORDER BY Source`, barcode);

/** Saves a product of a barcode; its row. */
function insertProduct(db: Db, barcode: string, p: Product, at: Date): Row {
    const fetchedAt = efDate(at);
    const id = Number(db.prepare('INSERT INTO ProductMetadata (Barcode, Source, Name, Description, ImageUrl, Brand, Category, Size, Weight, FetchedAt) '
        + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(barcode, p.source, p.name, p.description, p.imageUrl, p.brand, p.category, p.size, p.weight,
        fetchedAt).lastInsertRowid);
    return { Id: id, Barcode: barcode, Source: p.source, Name: p.name, Description: p.description, ImageUrl: p.imageUrl, Brand: p.brand,
        Category: p.category, Size: p.size, Weight: p.weight, FetchedAt: fetchedAt };
}

/**
 * The deadline of a lookup request's write: what is left of 12 s (WRITE_DEADLINE_MS, brief 9.4) since started, so the
 * visitor gets an answer in that time. It runs on the seconds and the clock of the lookups (started is their now()),
 * as their budget does.
 */
export const writeLeft = (lookups: Lookups, started: number): { readonly deadlineMs: number } =>
    ({ deadlineMs: Math.max(0, (WRITE_DEADLINE_MS / 1000) * lookups.second - (lookups.now() - started)) });

export interface BarcodeDeps {
    readonly db: DbAccess;
    readonly lookups: Lookups;
    readonly cacheLog: CacheLog;
    readonly now: () => number;
}

/** What a barcode lookup gives: the rows found (or none), or 'offline' when every source asked failed to connect. */
export type BarcodeAnswer = Row[] | 'offline';

/**
 * The lookup of a barcode (trimmed, not blank); never rejects for a source or the cache, only for the database.
 * Several who ask for the same one at the same time share one lookup, which saves in the name of the first.
 */
export function createBarcodeLookup(deps: BarcodeDeps): (barcode: string, who: Who) => Promise<BarcodeAnswer> {
    const inFlight = new Map<string, Promise<BarcodeAnswer>>();

    async function lookUp(barcode: string, who: Who): Promise<BarcodeAnswer> {
        const started = deps.lookups.now();
        const signal = deps.lookups.budget();
        const at = new Date(deps.now());
        // Switches and saved misses in one read: a source that is on, fits the code and has no saved miss is asked
        const { asked, missSaved } = deps.db.read((d) => {
            const on = BARCODE_SERVICES.filter((s) => asks(s, barcode) && serviceOn(d, s));
            const saved = on.filter((s) => readCache(d, s, barcode, at, deps.cacheLog)?.outcome === 'miss');
            return { asked: on.filter((s) => !saved.includes(s)), missSaved: saved.length > 0 };
        });
        const answers = await Promise.all(asked.map((s) => ask(deps.lookups, s, barcode, signal)));
        const found = answers.flatMap((a) => (a.kind === 'found' ? [a.product] : []));
        const misses: CacheEntry[] = asked.flatMap((service, i) => (answers[i]!.kind === 'miss'
            ? [{ service, query: barcode, outcome: 'miss' as const, result: null, days: MISS_DAYS }] : []));
        if (found.length === 0 && misses.length === 0)
            return !missSaved && answers.length > 0 && answers.every(connectionFailed) ? 'offline' : [];
        const written = new Date(deps.now());
        return deps.db.write(who, (d) => {
            writeCache(d, misses, written, deps.cacheLog);
            if (found.length === 0) return [];
            const stored = storedRows(d, barcode);
            return stored.length > 0 ? stored : found.map((p) => insertProduct(d, barcode, p, written));
        }, writeLeft(deps.lookups, started));
    }

    return async (barcode, who) => {
        const stored = deps.db.read((d) => storedRows(d, barcode));
        if (stored.length > 0) return stored;
        let shared = inFlight.get(barcode);
        if (shared === undefined) {
            shared = lookUp(barcode, who).finally(() => inFlight.delete(barcode));
            inFlight.set(barcode, shared);
        }
        return shared;
    };
}

/** What the refresh of a stored row gets from its source. */
export type Refreshed = Asked | { readonly kind: 'skipped' };

/** Asks one source again for a barcode, past the cache, as a probe of a service that is down. */
export async function askAgain(lookups: Lookups, service: BarcodeService, barcode: string): Promise<Refreshed> {
    if (!asks(service, barcode)) return { kind: 'skipped' };
    return ask(lookups, service, barcode, lookups.budget(), true);
}
