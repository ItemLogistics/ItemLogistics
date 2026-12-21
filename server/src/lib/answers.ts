// Answers as the .NET app's minimal API writes them, for every route Node answers (#65 steps 3 to 7), and the route
// values and dates they read and write.

import type { Context } from 'hono';
import type { ContentfulStatusCode, RedirectStatusCode } from 'hono/utils/http-status';
import { toJson, type Json } from './dotnet-json.ts';

/**
 * An answer without a body as ASP.NET Core sends it: Content-Length 0 and no content type. c.body(null) alone would be
 * sent chunked, and c.body('') would get a text/plain content type.
 */
export function empty(c: Context, status: ContentfulStatusCode | RedirectStatusCode, headers: Record<string, string> = {}): Response {
    return c.body(null, status, { ...headers, 'Content-Length': '0' });
}

/**
 * An answer as Results.Ok (or Results.BadRequest, Results.Json) writes it, application/json; charset=utf-8: with the
 * options of ASP.NET Core's minimal API, whose encoder is the relaxed one (JavaScriptEncoder.UnsafeRelaxedJsonEscaping),
 * so "süß" stays as it is. Seen in the container check of #65 step 7i, where Node had written "s\u00FC\u00DF".
 */
export const ok = (c: Context, value: Json, status: ContentfulStatusCode = 200): Response =>
    c.body(toJson(value, 'relaxed'), status, { 'Content-Type': 'application/json; charset=utf-8' });

/** { "error": text } with the status, as Results.BadRequest(new { error }) or Results.NotFound(new { error }) write it. */
export const jsonError = (c: Context, status: ContentfulStatusCode, text: string): Response => ok(c, { error: text }, status);

/** An {id:int} route value as ASP.NET reads it (int.TryParse with NumberStyles.Integer): null when it is no int. */
export function routeInt(text: string): number | null {
    if (!/^[\t-\r ]*[+-]?[0-9]+[\t-\r ]*$/.test(text)) return null;
    const value = Number(text.trim());
    return Number.isSafeInteger(value) && value >= -2_147_483_648 && value <= 2_147_483_647 ? value : null;
}

/** A DateTime column as the API writes it (UtcDateTimeConverter): yyyy-MM-ddTHH:mm:ss.fffZ, the fraction cut, not rounded. */
export function apiDate(value: unknown): string | null {
    if (value === null || value === undefined) return null;
    const m = String(value).match(/^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)(?:\.(\d{1,7}))?Z?$/);
    if (m !== null) return `${m[1]}T${m[2]}.${(m[3] ?? '').padEnd(3, '0').slice(0, 3)}Z`;
    const date = new Date(String(value));
    if (Number.isNaN(date.getTime())) throw new Error('a date column holds no date');
    return date.toISOString();
}
