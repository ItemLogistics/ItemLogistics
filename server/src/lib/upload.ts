// One file sent with a form (multipart/form-data, #65 step 10i), read by the platform's own parser. The file's name is only
// what the browser says: nothing but the audit history uses it.
import type { Context } from 'hono';
import type { Form } from '../signin/logout.ts';
import { bodyUpTo } from './json-body.ts';

const MULTIPART = /^multipart\/form-data[ \t]*(;|$)/i;
/** Room for the other parts of the form and the lines between them. */
const REST = 64 * 1024;

export interface Upload {
    /** The first file of the field; null without one, for a field left blank and for a file without a byte. */
    readonly file: Uint8Array | null;
    /** The name of that file, null without one. */
    readonly name: string | null;
    /** The text fields. */
    readonly form: Form;
    /** The last moment (performance.now) at which the body was not all sent yet; null when it came too fast to tell (bookingTime). */
    readonly waitedAt: number | null;
}

const LOOK_MS = 100;

/**
 * bodyUpTo, and the last moment at which the sender still had something to send. That is not the moment the last piece was
 * read: Node may have stood still since it came, for longer than a booking may wait. So only a turn of the event loop that
 * looked for data and found none counts, with the time from before the look: whatever came later was sent later.
 */
async function bodyAndWait(request: Request, limit: number): Promise<{ body: Uint8Array | null; waitedAt: number | null }> {
    let pieces = 0, waitedAt: number | null = null;
    // A timer runs before the event loop reads from the connections, setImmediate right after it
    const looks = setInterval(() => {
        const at = performance.now(), before = pieces;
        setImmediate(() => { if (pieces === before) waitedAt = at; });
    }, LOOK_MS);
    try {
        const body = await bodyUpTo(request, limit, () => { pieces++; });
        return { body, waitedAt };
    } finally {
        clearInterval(looks);
    }
}

/**
 * The file of a field (names ignore case) and the text fields. 400: another content type, or a body that cannot be read as
 * its form; 413: a file of more than maxBytes, or a body with much more. The body is read to its end either way (bodyUpTo).
 */
export async function readUpload(c: Context, field: string, maxBytes: number): Promise<Upload | 400 | 413> {
    const type = c.req.header('Content-Type') ?? '';
    const { body, waitedAt } = await bodyAndWait(c.req.raw, maxBytes + REST);
    if (!MULTIPART.test(type)) return 400;
    if (body === null) return 413;
    const texts: [string, string][] = [], files: [string, File][] = [];
    try {
        const form = await new Response(body as Uint8Array<ArrayBuffer>, { headers: { 'Content-Type': type } }).formData();
        for (const [name, value] of form.entries()) {
            if (typeof value === 'string') texts.push([name, value]);
            // A file field left blank is a part with an empty file name: a text field to ASP.NET Core, as in readForm
            else if (value.name === '') texts.push([name, await value.text()]);
            else files.push([name, value]);
        }
    } catch {
        return 400;
    }
    const named = (name: string) => ([key]: readonly [string, unknown]): boolean => key.toLowerCase() === name.toLowerCase();
    const form = Object.assign((name: string) => texts.filter(named(name)).map(([, value]) => value),
        { names: texts.map(([name]) => name), files: files.map(([name]) => name) });
    const file = files.find(named(field))?.[1];
    if (file === undefined || file.size === 0) return { file: null, name: null, form, waitedAt };
    return file.size > maxBytes ? 413 : { file: new Uint8Array(await file.arrayBuffer()), name: file.name, form, waitedAt };
}
