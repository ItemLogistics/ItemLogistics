// GET /guide/index.html and GET /guide/* (#65 step 8f): the user guide's files from memory (files.ts), for any signed-in
// visitor. The .NET app signs in before it forwards (a plain [Authorize]) and rebuilds the path from the value it
// matched (NodeHostRules.CanonicalPath): each part between the slashes encoded once. Node decodes each part once and
// looks the joined text up in the list, exactly: no case folding, no trailing-slash trim, no normalizing, never a path
// of the file system. Answers as the .NET app's minimal API did: 404 with no type and no body for any other name, 400
// the same for no name at all, no caching or framing headers, Range and If-Modified-Since ignored.
import type { Context, Hono } from 'hono';
import { empty } from '../../lib/answers.ts';
import { roles } from '../../visitor.ts';
import { GUIDE_PAGE, guideType, type Guide } from './files.ts';

const PREFIX = '/guide/';

/**
 * The served path a raw request path names: its parts after /guide/ decoded once and joined by /. '' for no name,
 * null for a malformed escape.
 */
export function guidePath(rawPath: string): string | null {
    const rest = rawPath.startsWith(PREFIX) ? rawPath.slice(PREFIX.length) : '';
    try {
        return rest.split('/').map((part) => decodeURIComponent(part)).join('/');
    } catch {
        return null;
    }
}

function file(c: Context, guide: Guide, path: string, type: string): Response {
    const bytes = guide.files.get(path);
    return bytes === undefined ? empty(c, 404) : c.body(bytes as Uint8Array<ArrayBuffer>, 200, { 'Content-Type': type });
}

export function registerGuideRoutes(app: Hono, guide: Guide): void {
    // Registered first: the .NET app's literal route wins over its catch-all in the same way
    app.get('/guide/index.html', (c) => {
        if (roles(c) === null) return empty(c, 403);
        return file(c, guide, GUIDE_PAGE, 'text/html; charset=utf-8');
    });
    app.get('/guide/*', (c) => {
        if (roles(c) === null) return empty(c, 403);
        const path = guidePath(new URL(c.req.url).pathname);
        if (path === '') return empty(c, 400);
        // The page has its own route; under its own name the page's source is never served
        return path === null || path === GUIDE_PAGE ? empty(c, 404) : file(c, guide, path, guideType(path));
    });
}
