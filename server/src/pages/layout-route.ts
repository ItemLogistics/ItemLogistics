// POST /internal/layout (#65 step 8c, used by the .NET app since 8d, NodeShell.cs): the frame of a Razor page in three parts, so the
// .NET app writes head + its page's body + tail + its Scripts section + end (layout/index.ts). Behind the internal key
// like every route; the .NET app never forwards /internal* from a client. The body is exactly
//   { "shell": <the shell context, pages/context.ts>, "title": string | null, "active": "Dashboard" | ... | null }
// with the visitor's language and roles in the culture and roles headers, as on every forwarded request. The answer is
// { "head", "tail", "end" }. A body of another shape or above 256 KiB is 400; a shell context that cannot be read is
// 500 (a packaging mismatch); a signed-in frame without the database (its modules and currency) is 503. Each writes a
// log line, since only the app calls this route and it then answers its page with 503 (the error page with its own
// small frame and the status of the error, _Layout.cshtml).
import type { Hono } from 'hono';
import { empty } from '../lib/answers.ts';
import type { log as writeLog } from '../log.ts';
import { buildContext, parseShell, ShellError, type PageDeps } from './context.ts';
import { ACTIVE, layoutParts, type Active } from './layout/index.ts';

export const LAYOUT_PATH = '/internal/layout';

/**
 * The shell context is well below this. A larger Content-Length is refused before the body is read; a body sent
 * without one is read only up to this many bytes.
 */
const MAX_BODY_BYTES = 262_144;
const MAX_TITLE = 1_024;

interface LayoutRequest {
    readonly shell: unknown;
    readonly title: string | null;
    readonly active: Active | null;
}

/** The body as UTF-8 text, or null when it is larger than MAX_BODY_BYTES (the rest is not read). */
async function cappedText(request: Request): Promise<string | null> {
    const declared = request.headers.get('Content-Length');
    if (declared !== null && !(Number(declared) <= MAX_BODY_BYTES)) return null;
    if (request.body === null) return '';
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_BODY_BYTES) {
            await reader.cancel();
            return null;
        }
        chunks.push(value);
    }
    return new TextDecoder('utf-8').decode(Buffer.concat(chunks));
}

function parseBody(text: string | null): LayoutRequest | null {
    if (text === null) return null;
    let value: unknown;
    try {
        value = JSON.parse(text);
    } catch {
        return null;
    }
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const body = value as Record<string, unknown>;
    if (Object.keys(body).sort().join() !== 'active,shell,title') return null;
    const { shell, title, active } = body;
    if (title !== null && (typeof title !== 'string' || title.length > MAX_TITLE)) return null;
    if (active !== null && !ACTIVE.includes(active as Active)) return null;
    return { shell, title, active: active as Active | null };
}

export function registerLayoutRoute(app: Hono, deps: PageDeps, log: typeof writeLog): void {
    app.post(LAYOUT_PATH, async (c) => {
        const request = parseBody(await cappedText(c.req.raw));
        if (request === null) {
            log('warn', 'layout: the request cannot be read');
            return empty(c, 400);
        }
        let shell;
        try {
            shell = parseShell(request.shell);
        } catch (error) {
            if (!(error instanceof ShellError)) throw error;
            log('error', 'layout: the shell context cannot be read', { reason: error.message });
            return empty(c, 500);
        }
        if (shell.user !== null && deps.db === null) {
            log('warn', 'layout: a signed-in frame needs the database');
            return empty(c, 503);
        }
        const parts = layoutParts(buildContext(c, deps, shell), { title: request.title, active: request.active });
        return c.json({ head: parts.head.toString(), tail: parts.tail.toString(), end: parts.end.toString() });
    });
}
