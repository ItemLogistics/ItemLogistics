// The vendors API of the maintenance module (#65 step 7e), answered as the .NET handlers answered it (Program.cs and
// VendorService before 7e; the answers are recorded in tests/contract/expected):
//   GET /api/vendors, GET /api/vendors/search?q=, GET /api/vendors/{id:int}   any signed-in visitor
//   POST /api/vendors, PUT /api/vendors/{id:int}, DELETE /api/vendors/{id:int}   Admin, Manager
//   POST /api/vendors/quick-create   Admin, Manager, Staff
// The .NET app checks the sign-in, the role and the token, then forwards. Here, in .NET's order: the module first (off:
// 404 without a body), then the body (read in the handler, as ReadFromJsonAsync did), then the checks. A body that
// cannot be read, or has a field of the wrong type, answers 400 {"error": "The request is not valid."} (#80, was a
// 500); the JSON null reads as no body, so it answers "Name is required.", as before.
//   - Create and update trim every field and keep '' as ''; a blank name: 400 "Name is required.".
//   - Update of a vendor that does not exist: 404 without a body; delete always 200 without a body.
//   - Quick create reuses a vendor of the same name in another letter case (store.ts), else creates one.
import type { Context, Hono } from 'hono';
import { empty, jsonError, ok, routeInt } from '../../lib/answers.ts';
import type { DbAccess } from '../../lib/db-access.ts';
import { isBlank, trimNet } from '../../lib/dotnet-case.ts';
import { refused, SIGNED_IN } from '../../lib/guard.ts';
import { bindBody, isJsonType, mediaType, utf8Body, type Fields } from '../../lib/json-body.ts';
import { queryValue } from '../../lib/aspnet-query.ts';
import { moduleOn } from '../../lib/settings.ts';
import type { Texts } from '../texts/catalog.ts';
import { language } from '../../visitor.ts';
import {
    deleteVendor, insertVendor, listVendors, searchVendors, updateVendor, vendorById, vendorByName, vendorJson, type VendorFields,
} from './store.ts';

/** CreateVendorDto and UpdateVendorDto: five strings, each null when missing. */
const VENDOR_INPUT = { name: 'string?', phone: 'string?', email: 'string?', address: 'string?', notes: 'string?' } as const;
/** QuickCreateVendorRequest(Name). */
const QUICK_INPUT = { name: 'string?' } as const;
const WRITERS = ['Admin', 'Manager'];

const trimmed = (value: string | null): string | null => (value === null ? null : trimNet(value));

/**
 * Whether the body is the JSON null, which ReadFromJsonAsync reads as no object (a null dto). Only JSON's whitespace
 * (space, tab, CR, LF) may stand around it, after at most one BOM (the decoder keeps it, so a second one is seen); any
 * other (a no-break space, a vertical tab, a second BOM) fails .NET's read, as the binder does.
 */
async function isJsonNull(c: Context): Promise<boolean> {
    const type = c.req.header('Content-Type');
    if (!isJsonType(type) || /^0+$/.test(c.req.header('Content-Length') ?? '')) return false;
    try {
        const body = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(utf8Body(new Uint8Array(await c.req.arrayBuffer()), mediaType(type)!.charset));
        return /^\uFEFF?[ \t\r\n]*null[ \t\r\n]*$/.test(body);
    } catch {
        return false;
    }
}

export function registerVendorRoutes(app: Hono, db: DbAccess | null, texts: Texts, now: () => number): void {
    const moduleOff = (c: Context): Response | null => (db!.read((d) => moduleOn(d, 'maintenance')) ? null : empty(c, 404));
    // The body of a write, after the module check; null for the JSON null
    const body = async <F extends Fields>(c: Context, fields: F) => {
        const t = texts.translator(language(c));
        const off = moduleOff(c);
        if (off !== null) return off;
        if (await isJsonNull(c)) return null;
        return bindBody(c, { fields, phase: 'handler', onError: 'json' }, t, () => null);
    };
    const nameRequired = (c: Context): Response => {
        const t = texts.translator(language(c));
        return jsonError(c, 400, t('Name is required.'));
    };
    const fields = (input: { name: string | null; phone: string | null; email: string | null; address: string | null; notes: string | null }): VendorFields =>
        ({ name: trimNet(input.name!), phone: trimmed(input.phone), email: trimmed(input.email), address: trimmed(input.address), notes: trimmed(input.notes) });

    app.get('/api/vendors/search', (c) => {
        const stop = refused(c, db, SIGNED_IN) ?? moduleOff(c);
        if (stop !== null) return stop;
        const q = queryValue(c.req.url, 'q');
        if (isBlank(q ?? null)) return ok(c, []);
        const rows = db!.read((d) => searchVendors(d, q!));
        return ok(c, rows.map((r) => ({ id: Number(r['Id']), name: String(r['Name']), phone: r['Phone'] as string | null, email: r['Email'] as string | null })));
    });

    app.get('/api/vendors', (c) => {
        const stop = refused(c, db, SIGNED_IN) ?? moduleOff(c);
        if (stop !== null) return stop;
        return ok(c, db!.read(listVendors).map(vendorJson));
    });

    app.get('/api/vendors/:id', (c) => {
        const stop = refused(c, db, SIGNED_IN);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id'));
        if (id === null) return empty(c, 404);
        const off = moduleOff(c);
        if (off !== null) return off;
        const row = db!.read((d) => vendorById(d, id));
        return row === undefined ? empty(c, 404) : ok(c, vendorJson(row));
    });

    app.post('/api/vendors', async (c) => {
        const stop = refused(c, db, WRITERS);
        if (stop !== null) return stop;
        const input = await body(c, VENDOR_INPUT);
        if (input instanceof Response) return input;
        if (input === null || isBlank(input.name)) return nameRequired(c);
        const row = await db!.write((d) => insertVendor(d, fields(input), new Date(now())));
        return ok(c, vendorJson(row));
    });

    app.put('/api/vendors/:id', async (c) => {
        const stop = refused(c, db, WRITERS);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id'));
        if (id === null) return empty(c, 404);
        const input = await body(c, VENDOR_INPUT);
        if (input instanceof Response) return input;
        if (input === null || isBlank(input.name)) return nameRequired(c);
        const found = await db!.write((d) => updateVendor(d, id, fields(input), new Date(now())));
        return empty(c, found ? 200 : 404);
    });

    app.delete('/api/vendors/:id', async (c) => {
        const stop = refused(c, db, WRITERS);
        if (stop !== null) return stop;
        const id = routeInt(c.req.param('id'));
        if (id === null) return empty(c, 404);
        const off = moduleOff(c);
        if (off !== null) return off;
        await db!.write((d) => deleteVendor(d, id));
        return empty(c, 200);
    });

    app.post('/api/vendors/quick-create', async (c) => {
        const stop = refused(c, db, [...WRITERS, 'Staff']);
        if (stop !== null) return stop;
        const input = await body(c, QUICK_INPUT);
        if (input instanceof Response) return input;
        if (input === null || isBlank(input.name)) return nameRequired(c);
        const name = trimNet(input.name!);
        // Read and written under one lock, so two quick creates of one name make one vendor
        const row = await db!.write((d) => vendorByName(d, name)
            ?? insertVendor(d, { name, phone: null, email: null, address: null, notes: null }, new Date(now())));
        return ok(c, vendorJson(row));
    });
}
