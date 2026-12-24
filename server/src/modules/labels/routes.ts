// POST /api/label-sizes (#14): saves the shared label sizes of the Barcode Sheet (sizes.ts), Admin and Manager only. The
// sign-in, the role and the token are checked before a request gets here (routes/table.ts), the role once more here. The
// page carries the sizes and their revision, so there is no GET. The body:
//   {"rev": "...", "sizes": [...], "locations": ..., "uncategorized": ..., "categories": {...}}
// The answers:
//   200 {"success": true}
//   400 {"error": ...}   no JSON, no Content-Length or more than 64 KiB, or sizes that are refused, with the reason
//   409 {"error": ...}   the sizes were changed since the page was made; nothing is written
// While the Labels module is off (lib/module-guard.ts) or the Reports module, whose page has the sheet, an empty 404.
// The body is nested, so it is read here and not by bindBody, which binds flat fields.
import type { Context, Hono } from 'hono';
import { whoOf } from '../../audit/who.ts';
import { jsonError, ok } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { refused } from '../../lib/guard.ts';
import { isJsonType, mediaType, utf8Body } from '../../lib/json-body.ts';
import { moduleRefused } from '../../lib/module-guard.ts';
import { language } from '../../visitor.ts';
import type { Texts, Translate } from '../texts/catalog.ts';
import { MAX_MM, MAX_NAME, MAX_SIZES, MIN_MM, parseSizes, saveSizes, type Problem } from './sizes.ts';

const WRITERS = ['Admin', 'Manager'];
export const MAX_BODY = 65_536;

/** The JSON value of the body, undefined when there is none that can be read. */
async function readJson(c: Context): Promise<unknown> {
    const type = c.req.header('Content-Type'), length = c.req.header('Content-Length') ?? '';
    if (!isJsonType(type) || !/^\d+$/.test(length) || Number(length) > MAX_BODY) return undefined;
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.length > MAX_BODY) return undefined;
    try {
        return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(utf8Body(bytes, mediaType(type)!.charset)));
    } catch {
        return undefined;
    }
}

function problemText(problem: Problem, t: Translate): string {
    const name = problem.name ?? '';
    switch (problem.text) {
        case 'name': return t('Each size needs a name with at most {0} characters.', MAX_NAME);
        case 'twice': return t("The name '{0}' is used twice.", name);
        case 'size': return t("The width and height of '{0}' must be {1} to {2} mm.", name, MIN_MM, MAX_MM);
        case 'many': return t('At most {0} label sizes can be saved.', MAX_SIZES);
        default: return t('The request is not valid.');
    }
}

export function registerLabelRoutes(app: Hono, db: DbAccess | null, texts: Texts, now: () => number): void {
    app.post('/api/label-sizes', async (c) => {
        const stop = refused(c, db, WRITERS) ?? moduleRefused(c, db, 'reports');
        if (stop !== null) return stop;
        const t = texts.translator(language(c));
        const body = await readJson(c);
        const sizes = parseSizes(body);
        if ('text' in sizes) return jsonError(c, 400, problemText(sizes, t));
        const { rev } = body as { rev?: unknown };
        if (typeof rev !== 'string') return jsonError(c, 400, t('The request is not valid.'));
        const saved = await db!.write(whoOf(c), (d) => saveSizes(d, sizes, rev, new Date(now())));
        return saved ? ok(c, { success: true })
            : jsonError(c, 409, t('The label sizes were changed in the meantime. Reload the page and try again.'));
    });
}
