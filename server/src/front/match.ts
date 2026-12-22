// From a method and a raw path to an entry of the route tables, routes/forwarded.ts and routes/hosting.ts (#65 step 12,
// PR 12b-2).
import type { Hosting } from '../routes/hosting.ts';

export type Match =
    /** path: the canonical path for the app, built from the entry's pattern */
    | { readonly kind: 'route'; readonly entry: Hosting; readonly path: string }
    /** A known path with another method: 405, allow is the Allow header */
    | { readonly kind: 'method'; readonly allow: string }
    | { readonly kind: 'none' };

/** Matches a method and the raw path of the request target, without its query. */
export type Matcher = (method: string, rawPath: string) => Match;

/** The matcher of both tables. It matches nothing yet, so every path is unknown. */
export function matcher(_table: readonly Hosting[]): Matcher {
    return () => ({ kind: 'none' });
}
