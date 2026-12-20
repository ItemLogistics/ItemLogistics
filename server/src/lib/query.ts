// Query values bound as the .NET app's minimal API binds typed handler parameters (#65 step 7), read with
// aspnet-query.ts queryValue: names ignore case; a name that is there gives its values joined with commas, the empty
// ones left out ("?a=&a=b" is "b"; "?a=" and "?a" are ""). As .NET 11 answered (a probe of the minimal API):
// - string (required): a missing name is a binding error; an empty value reaches the handler as "".
// - string?: a missing name is null; else as string.
// - int: int.TryParse of the value (sign and white space allowed, nothing else); missing, empty or not an int: an error.
// - int?: a missing name is null; any value that is not an int, the empty one too, is an error.
// - bool?: a missing name is null; else bool.TryParse ("true" or "false" in any case, white space around), else an
//   error, also for an empty value.
// A binding error is answered by the route's onError, in the route's phase around the handler's check, as the body
// binder does (json-body.ts): phase 'binding' binds before the module check (barcode and itemId answer 400 also with
// the module off), 'handler' after it.
import type { Context } from 'hono';
import type { Translate } from '../modules/texts/catalog.ts';
import { queryValue } from './aspnet-query.ts';
import { NET_WHITE } from './dotnet-case.ts';
import { tryParseInt } from './dotnet-number.ts';
import { bindingError, inPhase, type Check, type OnError, type Phase } from './json-body.ts';

export type QueryType = 'string' | 'string?' | 'int' | 'int?' | 'bool?';
type Value<T extends QueryType> = T extends 'string' ? string : T extends 'string?' ? string | null : T extends 'int' ? number
    : T extends 'int?' ? number | null : boolean | null;
export type QueryFields = Readonly<Record<string, QueryType>>;
export type QueryBound<F extends QueryFields> = { -readonly [K in keyof F]: Value<F[K]> };

const EDGES = new RegExp(`^[${NET_WHITE}\\0]+|[${NET_WHITE}\\0]+$`, 'g');

/** bool.TryParse: true, false or null when it is neither. */
function tryParseBool(text: string): boolean | null {
    const word = text.replace(EDGES, '').toLowerCase();
    return word === 'true' ? true : word === 'false' ? false : null;
}

/** The typed values of the query of a URL; null for a binding error. */
export function bindQuery<F extends QueryFields>(url: string, fields: F): QueryBound<F> | null {
    const bound: Record<string, unknown> = {};
    for (const [name, type] of Object.entries(fields)) {
        const given = queryValue(url, name);
        if (given === undefined) {
            if (type === 'string' || type === 'int') return null;
            bound[name] = null;
            continue;
        }
        const value = type === 'string' || type === 'string?' ? given : type === 'bool?' ? tryParseBool(given) : tryParseInt(given);
        if (value === null) return null;
        bound[name] = value;
    }
    return bound as QueryBound<F>;
}

export interface QueryRoute<F extends QueryFields> {
    readonly fields: F;
    readonly phase: Phase;
    readonly onError: OnError;
}

/** The query of a route bound in its phase around the check (the module's), a binding error answered as 400. */
export function bindRouteQuery<F extends QueryFields>(c: Context, route: QueryRoute<F>, t: Translate, check: Check): Promise<QueryBound<F> | Response> {
    return inPhase(route.phase, () => bindQuery(c.req.url, route.fields) ?? bindingError(c, route.onError, 400, t), check);
}
