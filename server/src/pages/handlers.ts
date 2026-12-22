// ?handler= on a page (#65 step 9), as Razor Pages reads it: the first value of the query, its name compared ignoring
// case. A page lists the handlers it answers in its entry of routes/forwarded.ts.
import type { Context } from 'hono';
import { queryValues } from '../lib/aspnet-query.ts';
import { equalsIgnoreCase } from '../lib/dotnet-case.ts';

/** The handler the request names, as the list writes it; null without one or with a name the page does not have. */
export function pageHandler<T extends string>(c: Context, names: readonly T[]): T | null {
    const wanted = queryValues(c.req.url, 'handler')[0];
    return wanted === undefined ? null : names.find((name) => equalsIgnoreCase(name, wanted)) ?? null;
}
