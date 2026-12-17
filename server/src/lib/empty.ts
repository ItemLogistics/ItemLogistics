// An answer without a body as ASP.NET Core sends it: Content-Length 0 and no content type. c.body(null) alone would be
// sent chunked, and c.body('') would get a text/plain content type.

import type { Context } from 'hono';
import type { ContentfulStatusCode, RedirectStatusCode } from 'hono/utils/http-status';

export function empty(c: Context, status: ContentfulStatusCode | RedirectStatusCode, headers: Record<string, string> = {}): Response {
    return c.body(null, status, { ...headers, 'Content-Length': '0' });
}
